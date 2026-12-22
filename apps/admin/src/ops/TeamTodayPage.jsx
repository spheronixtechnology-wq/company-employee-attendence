// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useEffect, useState } from 'react';
import { Users, BellRing, ChevronDown, ChevronRight, CalendarDays, RefreshCw, HeartHandshake, SquareKanban, ExternalLink, Send, UserPlus } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, ResultBadge, StatusBadge, claimText, fmtDay, fmtTime, addDays, todayIst } from './opsUi';

const ATT = {
  present: ['badge-success', 'Present'],
  late: ['badge-warning', 'Late'],
  leave: ['badge-info', 'Leave'],
  absent: ['badge-danger', 'Absent'],
  not_checked_in: ['badge-gray', 'Not in'],
};

const TONE = { slate: 'text-slate-700', emerald: 'text-emerald-700', amber: 'text-amber-700', sky: 'text-sky-700', rose: 'text-rose-700' };
const Tile = ({ label, value, tone = 'slate' }) => (
  <div className="card py-3 px-4">
    <div className={`text-2xl font-bold ${TONE[tone]}`}>{value}</div>
    <div className="text-xs text-slate-500">{label}</div>
  </div>
);

/** Marketing row: actual against target for calls, follow-ups and demos, plus admissions. */
const MarketingCell = ({ m }) => {
  const part = (label, k) => {
    const t = m.target[k];
    const a = m.actual[k];
    if (t === null && a === null) return null;
    const behind = t !== null && a !== null && a < t;
    return (
      <span key={k} className={behind ? 'text-amber-700' : a !== null && t !== null ? 'text-emerald-700' : ''}>
        {label} <b>{a ?? '–'}</b>/{t ?? '–'}
      </span>
    );
  };
  const bits = [part('Calls', 'calls'), part('Follow-ups', 'followUps'), part('Demos', 'demoBookings')].filter(Boolean);
  return (
    <span className="inline-flex flex-wrap gap-x-2">
      {bits.map((b, i) => (
        <span key={i}>
          {i > 0 && '· '}
          {b}
        </span>
      ))}
      {m.admissions > 0 && <span>· <b>{m.admissions}</b> admission{m.admissions === 1 ? '' : 's'}</span>}
    </span>
  );
};

const PersonDay = ({ userId, day }) => {
  const { data, loading, error } = useLoad(`/ops/team/people/${userId}/days?day=${day}`);
  if (loading) return <Spinner />;
  if (error) return <Notice kind="error">{error}</Notice>;
  const d = (data.days || [])[0];
  if (!d) return <p className="text-xs text-slate-500 py-2">No plan for this day.</p>;
  return (
    <div className="space-y-1 py-2">
      {d.tasks.map((t) => (
        <div key={t._id} className="flex flex-wrap items-center gap-2 text-xs">
          <span className="flex-1 min-w-[12rem] text-slate-800">
            {t.title} {t.jiraKey && <span className="text-sky-700">({t.jiraKey})</span>}
          </span>
          {claimText(t) && <span className="text-slate-500">{claimText(t)}</span>}
          <StatusBadge status={t.status} />
          <ResultBadge result={t.verification?.result} />
        </div>
      ))}
      {d.plan.eodNote && <p className="text-xs text-slate-600 italic">EOD note: {d.plan.eodNote}</p>}
    </div>
  );
};

// ── Jira work: everyone's open Jira tickets, live, planned or not ──
const JIRA_REFRESH_MS = 2 * 60 * 1000;
const JIRA_CLS = { todo: 'badge-gray', inprogress: 'badge-info' };
const jiraCls = (i) => (/test|review|qa/i.test(i.status) ? 'badge-warning' : JIRA_CLS[i.statusCategory] || 'badge-gray');

const HANDOVER_TEXT = {
  start: (h) => `${h.byName} started it`,
  toTesting: (h) => `${h.byName} sent it to ${h.toName} for testing`,
  pass: (h) => `${h.byName} passed it`,
  fail: (h) => `${h.byName} failed it, back to ${h.toName}`,
  assignTester: (h) => `${h.byName} assigned it to ${h.toName} for testing`,
};
const HANDOVER_BADGE = { start: 'badge-info', toTesting: 'badge-warning', pass: 'badge-success', fail: 'badge-danger', assignTester: 'badge-info' };

const waited = (iso) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} d`;
};

/** One waiting ticket with its Assign dropdown. */
const QueueRow = ({ item, onAssigned }) => {
  const [personId, setPersonId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const assign = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/ops/team/jira/${encodeURIComponent(item.key)}/assign-tester`, { toUserId: personId });
      onAssigned(r.data.data);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };
  return (
    <li className="py-3 space-y-2">
      <div className="flex flex-wrap items-start gap-2 text-sm">
        {item.url ? (
          <a href={item.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 hover:underline inline-flex items-center gap-0.5">
            {item.key} <ExternalLink size={11} />
          </a>
        ) : (
          <span className="font-semibold text-sky-700">{item.key}</span>
        )}
        <span className="text-slate-800 flex-1 min-w-[12rem]">{item.summary}</span>
        <span className="badge-warning">waiting {waited(item.sentAt)}</span>
      </div>
      <p className="text-xs text-slate-500">
        Sent by {item.sentBy}
        {item.developerName && item.developerName !== item.sentBy ? ` (built by ${item.developerName})` : ''}
        {item.note && <>: “{item.note}”</>}
      </p>
      <div className="flex flex-wrap gap-2">
        <select className="input py-1.5 text-sm max-w-xs" value={personId} onChange={(e) => setPersonId(e.target.value)} aria-label={`Tester for ${item.key}`}>
          <option value="">Choose the tester</option>
          {item.candidates.map((p) => (
            <option key={p._id} value={p._id}>
              {p.name}
              {p.team ? ` · ${p.team}` : ''}
            </option>
          ))}
        </select>
        <button type="button" className="btn-primary text-sm px-3 py-1.5" onClick={assign} disabled={!personId || busy}>
          {busy ? 'Assigning in Jira…' : 'Assign'}
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </li>
  );
};

/** Ops Today: tickets sent to the Testing team, waiting for the admin or a manager to pick a tester. */
const TestingQueue = () => {
  const { data, error, loading, reload } = useLoad('/ops/team/testing-queue');
  const [msg, setMsg] = useState(null);
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && reload();
    const id = setInterval(tick, 2 * 60 * 1000);
    return () => clearInterval(id);
  }, [reload]);
  const items = data?.items || [];
  return (
    <section className="card space-y-3" aria-label="Waiting for a tester">
      <div className="flex items-center gap-2">
        <UserPlus size={18} className="text-amber-600" />
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">
            Waiting for a tester {!!items.length && <span className="badge-warning ml-1">{items.length}</span>}
          </h2>
          <p className="text-xs text-slate-500">Tickets sent to the {data?.team?.name || 'Testing'} team. Pick a tester: Jira gets them as the assignee.</p>
        </div>
        <button type="button" className="btn-ghost px-3" onClick={reload} disabled={loading} aria-label="Refresh the testing queue">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data?.note && <Notice kind="warning">{data.note}</Notice>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {data && !data.team && <Notice kind="info">There is no Testing team yet. Create one on the Teams page, so developers can send tickets to it.</Notice>}
      {data?.team && data.team.members === 0 && (
        <Notice kind="info">The {data.team.name} team has no members yet. Add people on the Teams page; until then you can pick anyone linked to Jira.</Notice>
      )}
      {data && !items.length && <p className="text-sm text-slate-500">Nothing is waiting.</p>}
      {!!items.length && (
        <ul className="divide-y divide-slate-100">
          {items.map((it) => (
            <QueueRow
              key={it.key}
              item={it}
              onAssigned={(out) => {
                setMsg({ kind: out.outcome === 'partial' ? 'warning' : 'success', text: out.message });
                reload();
              }}
            />
          ))}
        </ul>
      )}
    </section>
  );
};

/** Ops Today: ticket hand-overs from the My Day buttons in the last 7 days. */
const RecentHandovers = () => {
  const { data, error, loading, reload } = useLoad('/ops/team/handovers');
  const rows = data?.handovers || [];
  return (
    <section className="card space-y-3" aria-label="Recent hand-overs">
      <div className="flex items-center gap-2">
        <Send size={18} className="text-sky-600" />
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">Recent hand-overs</h2>
          <p className="text-xs text-slate-500">Who started, sent to testing, passed or failed a ticket from My Day, in the last 7 days.</p>
        </div>
        <button type="button" className="btn-ghost px-3" onClick={reload} disabled={loading} aria-label="Refresh hand-overs">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data && !rows.length && <p className="text-sm text-slate-500">No hand-overs yet.</p>}
      {!!rows.length && (
        <ul className="divide-y divide-slate-100">
          {rows.map((h) => (
            <li key={h._id} className="py-2 flex flex-wrap items-start gap-2 text-sm">
              {h.url ? (
                <a href={h.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 hover:underline inline-flex items-center gap-0.5">
                  {h.jiraKey} <ExternalLink size={11} />
                </a>
              ) : (
                <span className="font-semibold text-sky-700">{h.jiraKey}</span>
              )}
              <span className={HANDOVER_BADGE[h.action]}>{h.toStatus}</span>
              <span className="text-slate-700 flex-1 min-w-[12rem]">
                {HANDOVER_TEXT[h.action](h)}
                {h.note && <span className="text-slate-500">: “{h.note}”</span>}
                {h.outcome === 'partial' && <span className="block text-xs text-amber-700">Not finished in Jira: {h.problem}.</span>}
              </span>
              <span className="text-xs text-slate-400">
                {fmtDay(String(h.createdAt).slice(0, 10))} {fmtTime(h.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const JiraWork = () => {
  const { data, error, loading, reload } = useLoad('/ops/team/jira');
  const [openAll, setOpenAll] = useState(false);

  // Refresh by itself every 2 minutes while the tab is visible, and when the tab comes back.
  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && reload();
    const id = setInterval(tick, JIRA_REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [reload]);

  const people = data?.people || [];
  const shown = openAll ? people : people.filter((p) => p.issues.length);

  return (
    <section className="card space-y-3" aria-label="Jira work">
      <div className="flex flex-wrap items-center gap-2">
        <SquareKanban size={18} className="text-sky-600" />
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">Jira work now</h2>
          <p className="text-xs text-slate-500">
            Open tickets assigned in Jira, planned or not. Refreshes every 2 minutes
            {data?.checkedAt && <> · checked {fmtTime(data.checkedAt)}</>}.
          </p>
        </div>
        {data?.available && (
          <div className="flex gap-2 text-xs">
            <span className="badge-gray">{data.totals.todo} to do</span>
            <span className="badge-info">{data.totals.inprogress} in progress</span>
          </div>
        )}
        <button type="button" className="btn-ghost px-3" onClick={reload} disabled={loading} aria-label="Refresh Jira work">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {loading && !data && <Spinner label="Asking Jira…" />}
      {error && <Notice kind="error">{error}</Notice>}
      {data?.note && <Notice kind={data.available ? 'info' : 'warning'}>{data.note}</Notice>}

      {data && shown.length > 0 && (
        <div className="divide-y divide-slate-100">
          {shown.map((p) => (
            <div key={p._id} className="py-2 flex flex-wrap gap-x-4 gap-y-1">
              <div className="w-44 shrink-0">
                <div className="font-medium text-slate-900 text-sm">{p.name}</div>
                <div className="text-xs text-slate-500">
                  {p.team || 'No team'} · {p.issues.length} open
                </div>
              </div>
              <ul className="flex-1 min-w-[16rem] space-y-1">
                {p.issues.map((i) => (
                  <li key={i.key} className="flex flex-wrap items-center gap-2 text-xs">
                    {i.url ? (
                      <a href={i.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 hover:underline inline-flex items-center gap-0.5">
                        {i.key} <ExternalLink size={11} />
                      </a>
                    ) : (
                      <span className="font-semibold text-sky-700">{i.key}</span>
                    )}
                    <span className="flex-1 min-w-[8rem] text-slate-700">{i.summary}</span>
                    <span className={jiraCls(i)}>{i.status}</span>
                  </li>
                ))}
                {!p.issues.length && <li className="text-xs text-slate-400">No open tickets.</li>}
              </ul>
            </div>
          ))}
        </div>
      )}
      {data?.available && people.length > 0 && !shown.length && <p className="text-sm text-slate-500">Nobody has open Jira tickets.</p>}

      {data && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
          {people.some((p) => !p.issues.length) && (
            <button type="button" className="text-sky-700 hover:underline" onClick={() => setOpenAll(!openAll)}>
              {openAll ? 'Hide people with no tickets' : 'Show people with no tickets too'}
            </button>
          )}
          {data.unlinked?.length > 0 && (
            <span>
              Not linked to Jira ({data.unlinked.length}): {data.unlinked.join(', ')}. They link by themselves when their portal email matches their Jira email.
            </span>
          )}
        </div>
      )}
    </section>
  );
};

export default function TeamTodayPage() {
  const [day, setDay] = useState(todayIst());
  const { data, error, loading, reload } = useLoad(`/ops/team/today?day=${day}`);
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState(null);

  const remind = async (userId, kind) => {
    setMsg(null);
    try {
      const r = await api.post('/ops/team/remind', { userId, kind });
      const sent = r.data.data.sent || [];
      setMsg({ kind: sent[0]?.ok ? 'success' : 'warning', text: sent[0]?.ok ? `Reminder sent to ${sent[0].name}.` : `Not sent: ${sent[0]?.reason || 'nothing missing'}` });
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    }
  };

  const closeReminder = async (id) => {
    const note = window.prompt('Note for the record (optional)') ?? null;
    await api.post(`/admin/ops/reminders/${id}/done`, { note });
    reload();
  };

  return (
    <div className="page-container space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Users className="text-violet-600" />
        <div className="flex-1">
          <h1 className="page-title">Ops today</h1>
          <p className="page-subtitle">Who is in, who planned, who reported, and what was verified.</p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" className="btn-ghost px-3" onClick={() => setDay(addDays(day, -1))} aria-label="Previous day">
            ‹
          </button>
          <label className="flex items-center gap-1 text-sm text-slate-600">
            <CalendarDays size={16} />
            <input aria-label="Date" type="date" className="input py-2" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
          </label>
          <button type="button" className="btn-ghost px-3" onClick={() => setDay(addDays(day, 1))} aria-label="Next day">
            ›
          </button>
          <button type="button" className="btn-ghost px-3" onClick={reload} aria-label="Refresh">
            <RefreshCw size={16} />
          </button>
        </div>
      </div>

      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      {data && (
        <>
          {!data.isWorkingDay && <Notice>{fmtDay(data.day)} is not a working day.</Notice>}
          {!data.officeStartSet && <Notice kind="warning">Office start time is not set in Ops Settings, so nobody is marked late yet.</Notice>}

          {data.reminders?.length > 0 && (
            <div className="card border-rose-200">
              <h2 className="font-semibold text-slate-900 flex items-center gap-2">
                <HeartHandshake size={18} className="text-rose-600" /> 1-on-1s to schedule
              </h2>
              {data.reminders.map((r) => (
                <div key={r._id} className="flex items-center gap-2 text-sm mt-2">
                  <span className="flex-1">
                    <b>{r.userId?.name}</b>: {r.reason}
                  </span>
                  <button type="button" className="btn-ghost text-xs" onClick={() => closeReminder(r._id)}>
                    Mark done
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
            <Tile label="Present" value={`${data.summary.present}/${data.summary.people}`} tone="emerald" />
            <Tile label="Late check-in" value={data.summary.late} tone="amber" />
            <Tile label="On leave" value={data.summary.leave} tone="sky" />
            <Tile label="Not in" value={data.summary.notCheckedIn} />
            <Tile label="No plan" value={data.summary.planMissing} tone="rose" />
            <Tile label="No EOD" value={data.summary.eodMissing} tone="rose" />
            <Tile label="Verified" value={data.summary.tasks.verified} tone="emerald" />
            <Tile label="Review / flagged" value={`${data.summary.tasks.review} / ${data.summary.tasks.flagged}`} tone="amber" />
          </div>

          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="p-3">Person</th>
                  <th className="p-3">Attendance</th>
                  <th className="p-3">Plan ({data.deadlines.plan})</th>
                  <th className="p-3">EOD ({data.deadlines.eod})</th>
                  <th className="p-3">Tasks</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => {
                  const [cls, label] = ATT[r.attendance.state] || ATT.not_checked_in;
                  const isOpen = open === r.user._id;
                  return (
                    <FragmentRow key={r.user._id}>
                      <tr className="border-b border-slate-100 hover:bg-slate-50/60 cursor-pointer" onClick={() => setOpen(isOpen ? null : r.user._id)}>
                        <td className="p-3">
                          <div className="flex items-center gap-2">
                            {isOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                            <div>
                              <div className="font-medium text-slate-900">{r.user.name}</div>
                              <div className="text-xs text-slate-500">
                                {r.user.team || 'No team'} · {r.user.role}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="p-3">
                          <span className={cls}>{label}</span>
                          {r.attendance.checkInTime && <span className="text-xs text-slate-500 ml-2">{r.attendance.checkInTime}</span>}
                        </td>
                        <td className="p-3">
                          {r.plan.submitted ? (
                            <span className={r.plan.late ? 'badge-warning' : 'badge-success'}>
                              {r.plan.late ? 'Submitted late' : 'On time'} {fmtTime(r.plan.submittedAt)}
                            </span>
                          ) : r.plan.notUsed ? (
                            <span className="badge-gray" title="This team works from the ticket board">Not used</span>
                          ) : r.plan.missing ? (
                            <span className="badge-danger">Missing</span>
                          ) : (
                            <span className="badge-gray">Not yet</span>
                          )}
                        </td>
                        <td className="p-3">
                          {r.eod.submitted ? (
                            <span className={r.eod.late ? 'badge-warning' : 'badge-success'}>
                              {r.eod.late ? 'Submitted late' : 'On time'} {fmtTime(r.eod.submittedAt)}
                            </span>
                          ) : r.eod.notUsed ? (
                            <span className="badge-gray" title="This team works from the ticket board">Not used</span>
                          ) : r.eod.missing ? (
                            <span className="badge-danger">Missing</span>
                          ) : (
                            <span className="badge-gray">Not yet</span>
                          )}
                        </td>
                        <td className="p-3 text-xs text-slate-600 whitespace-nowrap">
                          {r.marketing && r.plan.submitted ? (
                            <MarketingCell m={r.marketing} />
                          ) : r.tasks.total ? (
                            <>
                              <span className="text-emerald-700 font-semibold">{r.tasks.verified}</span> ✓ · <span className="text-amber-700 font-semibold">{r.tasks.review}</span> review ·{' '}
                              <span className="text-rose-700 font-semibold">{r.tasks.flagged}</span> flagged
                              {r.tasks.blocked > 0 && <span className="text-rose-700"> · {r.tasks.blocked} blocked</span>}
                            </>
                          ) : (
                            '–'
                          )}
                        </td>
                        <td className="p-3 text-right" onClick={(e) => e.stopPropagation()}>
                          {data.isToday && (!r.plan.submitted || !r.eod.submitted) && r.attendance.state !== 'leave' && (
                            <button type="button" className="btn-ghost text-xs px-3 py-1.5" onClick={() => remind(r.user._id, r.plan.submitted ? 'eod' : 'plan')}>
                              <BellRing size={14} /> Remind
                            </button>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-50/50">
                          <td colSpan={6} className="px-8">
                            <PersonDay userId={r.user._id} day={data.day} />
                          </td>
                        </tr>
                      )}
                    </FragmentRow>
                  );
                })}
                {!data.rows.length && (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-slate-500">
                      Nobody to show. Team leads see the teams they lead.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <TestingQueue />
      <JiraWork />
      <RecentHandovers />
    </div>
  );
}

const FragmentRow = ({ children }) => <>{children}</>;
