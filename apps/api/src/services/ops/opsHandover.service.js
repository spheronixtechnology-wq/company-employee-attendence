'use strict';

/**
 * Ticket hand-over from the My Day board: Start, Send to testing, Passed, Failed.
 *
 * The portal acts in Jira with the admin's token, so Jira's own history shows that account for
 * every change. The Jira comment and the OpsHandover record say who really pressed the button.
 *
 * Order, so a refusal changes as little as possible:
 *  1. Check: switch on, key in our projects, caller may act, stage matches, note and person given,
 *     no self-testing, Jira offers the target stage, Jira accepts the new assignee.
 *  2. Write: move, then reassign, then comment. If the move fails nothing changed. If a later
 *     step fails the record is kept as 'partial' and the reply says exactly what is left to do.
 */
const registry = require('../../integrations/registry');
const settingsService = require('../opsSettings.service');
const User = require('../../models/User');
const Team = require('../../models/Team');
const OpsHandover = require('../../models/OpsHandover');
const { OpsError } = require('./opsErrors');
const { assertCanSee, visibleUsers, idStr } = require('./opsPeople.service');
const { columnOf, clearBoardCache } = require('./opsMyJira.service');
const { clearJiraWorkCache } = require('./opsTeamJira.service');
const opsLog = require('./opsLog.service');
const notify = require('./opsNotify.service');

const KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const TESTER_TEAM = /test|qa|quality/i;

const ACTIONS = {
  start: { from: 'todo', stages: 'handover.inProgressStatuses', label: 'In Progress' },
  toTesting: { from: 'inprogress', stages: 'handover.testingStatuses', label: 'Testing', note: true },
  pass: { from: 'testing', stages: 'handover.doneStatuses', label: 'Done' },
  fail: { from: 'testing', stages: 'handover.inProgressStatuses', label: 'In Progress', note: true },
};
const COLUMN_LABEL = { todo: 'To Do', inprogress: 'In Progress', testing: 'Testing', done: 'Done' };

const projectsAllowed = () => (process.env.JIRA_PROJECT_KEYS || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

const getJira = async () => {
  try {
    return await registry.getAdapter('jira');
  } catch (err) {
    if (err.name === 'AdapterOffError') throw new OpsError('Jira is not connected. The admin can switch it on in Ops Connections.', 503);
    throw err;
  }
};

const activeLinked = (id) => User.findOne({ _id: id, isActive: true, deletedAt: null }).populate('teamId', 'name');

const lastSentToTesting = (key) => OpsHandover.findOne({ jiraKey: key, action: 'toTesting' }).sort({ createdAt: -1 }).lean();

/** May `viewer` press a button on a ticket assigned to `assigneeAccountId`? Returns the assignee's portal user, if any. */
const assertMayAct = async (viewer, assigneeAccountId) => {
  const owner = assigneeAccountId ? await User.findOne({ jiraAccountId: assigneeAccountId, deletedAt: null }) : null;
  if (viewer.jiraAccountId && viewer.jiraAccountId === assigneeAccountId) return owner;
  if (viewer.role === 'admin') return owner;
  if (viewer.role === 'manager' && owner && idStr(owner._id) !== idStr(viewer._id)) {
    await assertCanSee(viewer, owner._id); // throws 403 when not their team
    return owner;
  }
  throw new OpsError('Only the person this ticket is assigned to, their team lead or the admin can do this.', 403);
};

const act = async (viewer, rawKey, action, body = {}) => {
  const spec = ACTIONS[action];
  if (!spec) throw new OpsError('Unknown action.', 404);
  const s = await settingsService.getAll();
  if (!s['modules.handover']) throw new OpsError('Ticket buttons are switched off in Ops Settings.', 403);

  const key = String(rawKey || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new OpsError('That is not a Jira ticket key, e.g. KAN-12.', 400);
  const allowed = projectsAllowed();
  if (allowed.length && !allowed.includes(key.split('-')[0])) throw new OpsError(`${key} is not in a project the portal works with (${allowed.join(', ')}).`, 403);

  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 1000) : '';
  if (spec.note && note.length < 3) {
    throw new OpsError(action === 'fail' ? 'Write what failed, so the developer can fix it.' : 'Write a short note for the tester: what to check.', 400);
  }

  const jira = await getJira();
  const issue = await jira.getIssue(key);
  if (!issue) throw new OpsError(`${key} was not found in Jira.`, 404);

  const owner = await assertMayAct(viewer, issue.assigneeAccountId);
  const column = columnOf(issue, s['handover.testingStatuses']);
  if (column !== spec.from) {
    throw new OpsError(`${key} is in ${issue.status} now, so this button does not apply. Refresh the board.`, 409);
  }

  // Who the ticket goes to, and who built it.
  let to = null;
  let developer = null;
  let toTeam = null;
  if (action === 'toTesting' && body.toTeam) {
    // Send to the Testing team: unassigned in Jira until the admin or a manager picks a tester.
    toTeam = await findTestingTeam(s);
    if (!toTeam) throw new OpsError('There is no Testing team yet. The admin can create one on the Teams page, then send it again.', 400);
    developer = owner || viewer;
  } else if (action === 'toTesting') {
    if (!body.toUserId) throw new OpsError('Choose who tests it.', 400);
    to = await activeLinked(body.toUserId);
    if (!to) throw new OpsError('That person was not found or is no longer active.', 400);
    if (!to.jiraAccountId) throw new OpsError(`${to.name} has no Jira account linked, so the ticket cannot be assigned to them.`, 400);
    developer = owner || viewer;
    if (idStr(to._id) === idStr(developer._id)) throw new OpsError('Nobody can test their own work. Choose someone else.', 400);
  } else if (action === 'fail' || action === 'pass') {
    const sent = await lastSentToTesting(key);
    if (sent && sent.developerUserId) developer = await activeLinked(sent.developerUserId);
    if (!developer && action === 'fail') {
      if (!body.developerUserId) throw new OpsError(`The portal does not know who built ${key}. Choose who built it, so it goes back to them.`, 400);
      developer = await activeLinked(body.developerUserId);
      if (!developer || !developer.jiraAccountId) throw new OpsError('That developer was not found or has no Jira account linked.', 400);
    }
    const tester = owner || viewer;
    if (developer && (idStr(developer._id) === idStr(viewer._id) || idStr(developer._id) === idStr(tester._id))) {
      throw new OpsError('Nobody can pass or fail their own work. The tester has to do this.', 400);
    }
    if (action === 'fail') to = developer;
  } else {
    developer = owner || viewer;
  }

  // Can Jira do it? Check before writing anything.
  const wanted = s[spec.stages] || [];
  const moves = await jira.listMoves(key);
  const lowerWanted = wanted.map((w) => String(w).trim().toLowerCase());
  const move = lowerWanted.map((w) => moves.find((m) => String(m.to || '').trim().toLowerCase() === w)).find(Boolean);
  if (!move) {
    throw new OpsError(`${key} cannot move to ${spec.label} from ${issue.status} in Jira. Its workflow has no ${wanted.join(' / ')} stage; the admin can change the stage names in Ops Settings → Ticket hand-over.`, 409);
  }
  const unassign = !!toTeam && !!issue.assigneeAccountId;
  const reassign = !toTeam && to && to.jiraAccountId !== issue.assigneeAccountId;
  if (reassign && !(await jira.canAssign(key, to.jiraAccountId))) {
    throw new OpsError(`Jira will not let ${to.name} be assigned ${key}. Check they can use the ${key.split('-')[0]} project in Jira.`, 400);
  }

  // Write: move, reassign, comment.
  try {
    await jira.moveIssue(key, move.id);
  } catch (err) {
    await opsLog.record('jira', 'handover', { status: 'error', error: err.message, ref: key });
    throw new OpsError(`Jira refused to move ${key} (${err.message}). Nothing was changed.`, 502);
  }
  const problems = [];
  if (reassign) {
    try {
      await jira.assignIssue(key, to.jiraAccountId);
    } catch (err) {
      problems.push(`the portal could not assign it to ${to.name} in Jira. Please assign it to ${to.name} in Jira`);
    }
  }
  if (unassign) {
    try {
      await jira.assignIssue(key, null);
    } catch (err) {
      problems.push('the portal could not clear the assignee in Jira. Please set Assignee to Unassigned in Jira');
    }
  }
  const by = viewer.name;
  const tail = note ? `: ${note}` : '.';
  const comment = {
    start: `Started by ${by} (Spheronix portal)${tail}`,
    toTesting: toTeam ? `Sent to the ${toTeam.name} team by ${by} (Spheronix portal), waiting for a tester${tail}` : `Handed to ${to && to.name} for testing by ${by} (Spheronix portal)${tail}`,
    pass: `Passed testing by ${by} (Spheronix portal)${tail}`,
    fail: `Failed testing by ${by} (Spheronix portal), back to ${to && to.name}${tail}`,
  }[action];
  try {
    await jira.addComment(key, comment);
  } catch (err) {
    problems.push('the note could not be added as a Jira comment');
  }

  const outcome = problems.length ? 'partial' : 'ok';
  const record = await OpsHandover.create({
    jiraKey: key,
    action,
    byUserId: viewer._id,
    byName: viewer.name,
    toUserId: to ? to._id : null,
    toName: to ? to.name : toTeam ? `${toTeam.name} team` : null,
    toTeamId: toTeam ? toTeam._id : null,
    waiting: !!toTeam,
    developerUserId: developer ? developer._id : null,
    note: note || null,
    fromStatus: issue.status,
    toStatus: move.to,
    outcome,
    problem: problems.length ? problems.join('; ') : null,
    teamId: (developer && (developer.teamId?._id || developer.teamId)) || null,
  });

  clearBoardCache();
  clearJiraWorkCache();

  const done = {
    start: `${key} is now In Progress.`,
    toTesting: toTeam ? `${key} is now in Testing, waiting for the ${toTeam.name} team to get a tester.` : `${key} is now in Testing with ${to && to.name}.`,
    pass: `${key} passed testing and is now Done.`,
    fail: `${key} failed testing and went back to ${to && to.name}.`,
  }[action];
  const message = problems.length ? `${key} moved to ${move.to}, but ${problems.join(', and ')}.` : done;

  if (to && idStr(to._id) !== idStr(viewer._id)) {
    const text = action === 'fail' ? `${key} failed testing (${by}): ${note}` : `${by} sent you ${key} to test: ${note}`;
    notify.dm(to, `${text}${notify.link(s, '/my-day')}`).catch(() => {});
  }
  if (toTeam) notify.channel(`${by} sent ${key} to the ${toTeam.name} team. A tester needs to be assigned.${notify.link(s, '/ops/today')}`).catch(() => {});
  return { outcome, message, handover: record.toObject() };
};

/** The Testing team: named in handover.testingTeam, else the active team whose name says test or QA. */
const findTestingTeam = async (s) => {
  const named = s['handover.testingTeam'];
  const teams = await Team.find({ isActive: { $ne: false } }).select('name leadUserId').lean();
  if (named) return teams.find((t) => t.name.trim().toLowerCase() === String(named).trim().toLowerCase()) || null;
  return teams.find((t) => TESTER_TEAM.test(t.name)) || null;
};

/** Before listing testers: link anyone whose Jira account just appeared (at most every 20 s). */
const linkFresh = () => require('./opsJiraLink.service').linkIfJiraChanged({ minGapMs: 20000, source: 'tester-list' });

const linkedPeople = () =>
  User.find({ isActive: true, deletedAt: null, role: { $in: ['employee', 'manager'] }, jiraAccountId: { $nin: [null, ''] } })
    .populate('teamId', 'name')
    .select('name teamId')
    .lean();

/** People a ticket can be handed to: active, linked to Jira, not me; testing team first. */
const peopleFor = async (viewer, rawKey) => {
  const key = String(rawKey || '').trim().toUpperCase();
  await linkFresh();
  const s = await settingsService.getAll();
  const team = await findTestingTeam(s);
  const all = await linkedPeople();
  const inTeam = (u) => !!team && !!u.teamId && idStr(u.teamId._id || u.teamId) === idStr(team._id);
  const people = all
    .filter((u) => idStr(u._id) !== idStr(viewer._id))
    .map((u) => ({ _id: u._id, name: u.name, team: (u.teamId && u.teamId.name) || null, tester: inTeam(u) }))
    .sort((a, b) => Number(b.tester) - Number(a.tester) || a.name.localeCompare(b.name));
  const testingTeam = team ? { _id: team._id, name: team.name, members: all.filter(inTeam).length } : null;
  let developer = null;
  if (KEY_RE.test(key)) {
    const sent = await lastSentToTesting(key);
    if (sent && sent.developerUserId) {
      const d = await User.findById(sent.developerUserId).select('name').lean();
      if (d) developer = { _id: d._id, name: d.name };
    }
  }
  return { people, developer, testingTeam };
};

/** Latest send-to-team record per ticket that still waits for a tester (last 30 days). */
const waitingRecords = async () => {
  const rows = await OpsHandover.find({ action: 'toTesting', waiting: true, createdAt: { $gte: new Date(Date.now() - 30 * 86400000) } })
    .sort({ createdAt: -1 })
    .lean();
  const seen = new Set();
  return rows.filter((r) => (seen.has(r.jiraKey) ? false : seen.add(r.jiraKey)));
};

const mayManage = async (viewer, developerUserId) => {
  if (viewer.role === 'admin') return true;
  if (!developerUserId) return false;
  const ids = (await visibleUsers(viewer, { includeInactive: true })).map((u) => idStr(u._id));
  return ids.includes(idStr(developerUserId));
};

/**
 * Ops Today: tickets sent to the Testing team that nobody tests yet. Checked against Jira each
 * time: a ticket someone assigned (or moved) by hand in Jira leaves the queue for good.
 */
const testingQueue = async (viewer) => {
  await linkFresh();
  const s = await settingsService.getAll();
  const team = await findTestingTeam(s);
  const all = await linkedPeople();
  const inTeam = (u) => !!team && !!u.teamId && idStr(u.teamId._id || u.teamId) === idStr(team._id);
  const members = all.filter(inTeam);
  const pool = members.length ? members : all; // empty team: anyone linked, so work never gets stuck
  const base = String(process.env.JIRA_BASE_URL || '').replace(/\/+$/, '');

  const records = [];
  for (const r of await waitingRecords()) if (await mayManage(viewer, r.developerUserId)) records.push(r);

  let available = true;
  let note = null;
  const items = [];
  if (records.length) {
    let jira = null;
    try {
      jira = await registry.getAdapter('jira');
    } catch (err) {
      available = false;
      note = 'Jira is not connected, so the queue cannot be checked.';
    }
    for (const r of jira ? records : []) {
      let issue;
      try {
        issue = await jira.getIssue(r.jiraKey);
      } catch (err) {
        available = false;
        note = 'Jira did not respond. Try again in a minute.';
        break;
      }
      const stillWaiting = issue && !issue.assigneeAccountId && columnOf(issue, s['handover.testingStatuses']) === 'testing';
      if (!stillWaiting) {
        await OpsHandover.updateOne({ _id: r._id }, { waiting: false });
        continue;
      }
      const developer = r.developerUserId ? all.find((u) => idStr(u._id) === idStr(r.developerUserId)) : null;
      items.push({
        key: r.jiraKey,
        summary: issue.summary,
        status: issue.status,
        sentBy: r.byName,
        developerUserId: r.developerUserId,
        developerName: developer ? developer.name : null,
        note: r.note,
        sentAt: r.createdAt,
        url: base ? `${base}/browse/${r.jiraKey}` : null,
        candidates: pool
          .filter((u) => idStr(u._id) !== idStr(r.developerUserId))
          .map((u) => ({ _id: u._id, name: u.name, team: (u.teamId && u.teamId.name) || null }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      });
    }
  }
  return {
    available,
    note,
    team: team ? { name: team.name, members: members.length } : null,
    items: items.sort((a, b) => new Date(a.sentAt) - new Date(b.sentAt)),
  };
};

/** Admin or manager picks the tester for a ticket waiting in the queue. */
const assignTester = async (viewer, rawKey, body = {}) => {
  const s = await settingsService.getAll();
  if (!s['modules.handover']) throw new OpsError('Ticket buttons are switched off in Ops Settings.', 403);
  const key = String(rawKey || '').trim().toUpperCase();
  if (!KEY_RE.test(key)) throw new OpsError('That is not a Jira ticket key, e.g. KAN-12.', 400);
  const record = await OpsHandover.findOne({ jiraKey: key, action: 'toTesting', waiting: true }).sort({ createdAt: -1 });
  if (!record) throw new OpsError(`${key} is not waiting for a tester. Refresh the list.`, 409);
  if (!(await mayManage(viewer, record.developerUserId))) throw new OpsError('This ticket was built by someone outside your team.', 403);

  if (!body.toUserId) throw new OpsError('Choose the tester.', 400);
  const to = await activeLinked(body.toUserId);
  if (!to) throw new OpsError('That person was not found or is no longer active.', 400);
  if (!to.jiraAccountId) throw new OpsError(`${to.name} has no Jira account linked, so the ticket cannot be assigned to them.`, 400);
  if (record.developerUserId && idStr(to._id) === idStr(record.developerUserId)) throw new OpsError('Nobody can test their own work. Choose someone else.', 400);

  const jira = await getJira();
  const issue = await jira.getIssue(key);
  if (!issue || issue.assigneeAccountId || columnOf(issue, s['handover.testingStatuses']) !== 'testing') {
    await OpsHandover.updateOne({ _id: record._id }, { waiting: false });
    const where = !issue ? 'was not found in Jira' : issue.assigneeAccountId ? `is already assigned to ${issue.assigneeName || 'someone'} in Jira` : `is in ${issue.status} now`;
    throw new OpsError(`${key} ${where}, so it left the queue.`, 409);
  }
  if (!(await jira.canAssign(key, to.jiraAccountId))) {
    throw new OpsError(`Jira will not let ${to.name} be assigned ${key}. Check they can use the ${key.split('-')[0]} project in Jira.`, 400);
  }
  try {
    await jira.assignIssue(key, to.jiraAccountId);
  } catch (err) {
    await opsLog.record('jira', 'handover', { status: 'error', error: err.message, ref: key });
    throw new OpsError(`Jira refused to assign ${key} (${err.message}). Nothing was changed.`, 502);
  }
  let problem = null;
  try {
    await jira.addComment(key, `Assigned to ${to.name} for testing by ${viewer.name} (Spheronix portal).`);
  } catch (err) {
    problem = 'the note could not be added as a Jira comment';
  }
  await OpsHandover.updateOne({ _id: record._id }, { waiting: false });
  const row = await OpsHandover.create({
    jiraKey: key,
    action: 'assignTester',
    byUserId: viewer._id,
    byName: viewer.name,
    toUserId: to._id,
    toName: to.name,
    developerUserId: record.developerUserId,
    fromStatus: issue.status,
    toStatus: issue.status,
    outcome: problem ? 'partial' : 'ok',
    problem,
    teamId: record.teamId,
  });
  clearBoardCache();
  clearJiraWorkCache();
  notify.dm(to, `${viewer.name} assigned you ${key} to test${record.note ? `: ${record.note}` : '.'}${notify.link(s, '/my-day')}`).catch(() => {});
  const message = problem ? `${key} is assigned to ${to.name}, but ${problem}.` : `${key} is assigned to ${to.name} for testing.`;
  return { outcome: row.outcome, message, handover: row.toObject() };
};

/** Ops Today: the last 7 days of hand-overs involving people the viewer can see. */
const teamHandovers = async (viewer) => {
  const since = new Date(Date.now() - 7 * 86400000);
  const q = { createdAt: { $gte: since } };
  if (viewer.role !== 'admin') {
    const ids = (await visibleUsers(viewer)).map((u) => u._id);
    q.$or = [{ byUserId: { $in: ids } }, { toUserId: { $in: ids } }, { developerUserId: { $in: ids } }];
  }
  const base = String(process.env.JIRA_BASE_URL || '').replace(/\/+$/, '');
  const rows = await OpsHandover.find(q).sort({ createdAt: -1 }).limit(50).lean();
  return {
    handovers: rows.map((h) => ({
      _id: h._id,
      jiraKey: h.jiraKey,
      action: h.action,
      byName: h.byName,
      toName: h.toName,
      note: h.note,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      outcome: h.outcome,
      problem: h.problem,
      createdAt: h.createdAt,
      url: base ? `${base}/browse/${h.jiraKey}` : null,
    })),
  };
};

/**
 * For verification: did this person hand the ticket on? `developer` = they sent it to testing
 * (or a tester passed it after they built it); `tester` = they passed or failed it.
 */
const handoverProof = async (key, userId, { since = null } = {}) => {
  if (!key || !userId) return { developer: null, tester: null };
  // Only hand-overs on or after the task's day: a send-to-testing last week does not prove today's fix.
  const rows = await OpsHandover.find({ jiraKey: String(key).toUpperCase(), $or: [{ byUserId: userId }, { developerUserId: userId }], ...(since ? { createdAt: { $gte: since } } : {}) })
    .sort({ createdAt: -1 })
    .lean();
  const mine = (h) => idStr(h.byUserId) === idStr(userId);
  const developer = rows.find((h) => h.action === 'toTesting' && (mine(h) || idStr(h.developerUserId) === idStr(userId))) || null;
  const tester = rows.find((h) => (h.action === 'pass' || h.action === 'fail') && mine(h)) || null;
  return { developer, tester };
};

/** How many times a developer's ticket failed testing (counts against Quality, like a reopen). */
const failedTestsFor = async (key, developerUserId) =>
  OpsHandover.countDocuments({ jiraKey: String(key).toUpperCase(), action: 'fail', developerUserId });

module.exports = { act, peopleFor, testingQueue, assignTester, findTestingTeam, teamHandovers, handoverProof, failedTestsFor, ACTIONS, COLUMN_LABEL };
