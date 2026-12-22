// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useEffect, useMemo, useState } from 'react';
import { SlidersHorizontal, RotateCcw, Save, Plus, Trash2, X } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice } from './opsUi';

const GROUPS = [
  ['modules', 'Modules', 'Switch each part of the Ops Portal on when the team is ready.'],
  ['schedule', 'Schedule', 'Deadlines and reminder times (24-hour, office timezone). Working days: 0 = Sunday … 6 = Saturday.'],
  ['attendance', 'Attendance rules', 'Late marking and what counts as a full day.'],
  ['plan', 'Daily plan', 'How many tasks, and which task types exist.'],
  ['eod', 'EOD report', ''],
  ['verification', 'Verification rules', 'Which proof each task type needs. Checks: jira.done, github.linked, lead.approved, lms.uploaded, calls.countAtLeastClaim, razorpay.captured, razorpay.amountMatches, manual.upload.'],
  ['scoring', 'Scoring', 'Weights per role must add up to 100.'],
  ['targets', 'Marketing targets', ''],
  ['handover', 'Ticket hand-over', 'Which Jira stages the My Day board and its buttons use. The first stage a ticket can reach is used, so one list works for KAN (Testing) and SC (Review).'],
  ['integrations', 'Connections', 'off = not used, mock = fake data for testing, live = real tool (needs keys in .env).'],
  ['portal', 'Portal', ''],
];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Plain-English title for each setting. The technical key is still shown small underneath. */
const TITLES = {
  'modules.dailyPlan': 'Daily plan and end-of-day report',
  'modules.verification': 'Automatic proof checks',
  'modules.scoring': 'Performance scores',
  'modules.pipelineChecks': 'Check developer work against pull requests and CI',
  'modules.testing': 'Test cases and release board',
  'modules.handover': 'Ticket buttons on My Day',
  'modules.slackReminders': 'Slack reminders to employees',
  'modules.digest': 'Daily summary to managers',
  'schedule.timezone': 'Time zone',
  'schedule.workingDays': 'Working days',
  'schedule.planDeadline': 'Plan due by',
  'schedule.planReminder': 'Plan reminder time',
  'schedule.eodDeadline': 'End-of-day report due by',
  'schedule.eodReminder': 'End-of-day reminder time',
  'schedule.digestTime': 'Daily summary time',
  'attendance.officeStart': 'Office start time',
  'attendance.lateGraceMinutes': 'Late after (minutes)',
  'attendance.fullDayMinutes': 'Full day (minutes worked)',
  'plan.minTasks': 'Fewest tasks in a plan',
  'plan.maxTasks': 'Most tasks in a plan',
  'plan.boardOnlyRoles': 'Teams that use only the ticket board',
  'plan.taskTypes': 'Kinds of task',
  'eod.markDailyLogSubmitted': 'End-of-day report also counts as the daily log',
  'verification.rules': 'Proof needed for each kind of task',
  'verification.pipelineRules': 'Proof needed when pull request checks are on',
  'verification.retryDays': 'Keep re-checking for (days)',
  'scoring.weights.technical': 'Score weights: Technical',
  'scoring.weights.content': 'Score weights: Content',
  'scoring.weights.marketing': 'Score weights: Marketing',
  'scoring.bands': 'Score colours (green and yellow from)',
  'scoring.redWeeksBeforeReminder': 'Red weeks before a 1-on-1 reminder',
  'scoring.reviewCredit': 'Credit for tasks waiting for review',
  'scoring.teamRoles': 'Score sheet for each team',
  'scoring.userRoles': 'Score sheet for one person',
  'scoring.weeklyChecks': 'Weekly yes/no checks',
  'targets.marketing.monthlyAdmissions': 'Admissions goal per month',
  'targets.marketing.daily': 'Daily targets per marketer',
  'targets.marketing.funnelRates': 'Expected conversion rates',
  'handover.inProgressStatuses': 'Jira stages for "in progress"',
  'handover.testingStatuses': 'Jira stages for "testing"',
  'handover.doneStatuses': 'Jira stages for "done"',
  'handover.testingTeam': 'Testing team',
  'handover.doneDays': 'Days finished tickets stay on My Day',
  'integrations.jira.mode': 'Jira',
  'integrations.github.mode': 'GitHub',
  'integrations.calls.mode': 'Spheronix Calls',
  'integrations.razorpay.mode': 'Razorpay',
  'integrations.lms.mode': 'LMS',
  'integrations.slack.mode': 'Slack',
  'integrations.syncIntervalMinutes': 'Check outside tools every (minutes)',
  'integrations.slack.digestChannel': 'Slack channel for the daily summary',
  'portal.url': 'Portal address (for links in Slack)',
  'testing.bugProject': 'Jira project for bugs',
  'releases.opsPortalRepo': 'Ops Portal GitHub repo',
  'releases.lmsRepo': 'LMS GitHub repo',
};
const MODE_TEXT = { off: 'Off', mock: 'Test data', live: 'Live' };

const ROLES = ['technical', 'content', 'marketing'];
// Every proof check the verification engine knows, for the rule editors.
const CHECKS = [
  'jira.done',
  'github.linked',
  'github.prMerged',
  'github.reviewApproved',
  'github.ciPassed',
  'tests.runRecorded',
  'lead.approved',
  'lms.uploaded',
  'calls.countAtLeastClaim',
  'razorpay.captured',
  'razorpay.amountMatches',
  'manual.upload',
];
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const pretty = (k) => String(k).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (c) => c.toUpperCase());

/** The shape of a list or object setting, so each gets a normal form instead of JSON. */
const shapeOf = (s) => {
  const d = s.default;
  const v = s.value ?? d;
  if (s.key === 'plan.boardOnlyRoles') return 'roles';
  if (/Roles$/.test(s.key) && !Array.isArray(d)) return 'map';
  if (Array.isArray(d)) {
    const sample = d.length ? d : Array.isArray(v) ? v : [];
    if (sample.every((x) => typeof x === 'string')) return 'tags';
    if (sample.every(isObj)) return 'rows';
    return 'json';
  }
  if (isObj(d)) {
    const vals = Object.values({ ...d, ...(isObj(v) ? v : {}) });
    if (vals.every((x) => x === null || typeof x === 'number')) return 'numbers';
    if (vals.every((x) => Array.isArray(x))) return 'listmap';
    if (vals.every((x) => isObj(x) && Array.isArray(x.requires))) return 'rules';
    if (vals.every((x) => typeof x === 'string')) return 'map';
  }
  return 'json';
};

/** Picks an input for the value's shape. */
const kindOf = (s) => {
  const v = s.value ?? s.default;
  if (typeof s.default === 'boolean') return 'bool';
  if (s.key === 'schedule.workingDays') return 'days';
  if (s.key.endsWith('.mode')) return 'mode';
  if (typeof v === 'string' && TIME_RE.test(v)) return 'time';
  if (typeof s.default === 'number') return 'number';
  if ((v !== null && typeof v === 'object') || (s.default !== null && typeof s.default === 'object')) return shapeOf(s);
  return 'text';
};

const STRUCTURED = ['roles', 'tags', 'rows', 'numbers', 'listmap', 'rules', 'map'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const compactJson = (v) => (Array.isArray(v) && v.every((x) => typeof x !== 'object') ? JSON.stringify(v) : JSON.stringify(v, null, 2));
const clone = (v) => (v === null || v === undefined ? v : JSON.parse(JSON.stringify(v)));
const display = (kind, v) =>
  kind === 'days' ? v : STRUCTURED.includes(kind) ? clone(v) : kind === 'json' ? compactJson(v) : v === null || v === undefined ? '' : String(v);

/** One line describing a default value, in words instead of JSON. */
const summary = (kind, v) => {
  if (v === null || v === undefined) return 'not set';
  if (kind === 'tags' || kind === 'roles') return v.length ? v.join(', ') : 'none';
  if (kind === 'numbers') return Object.entries(v).map(([k, x]) => `${pretty(k)} ${x ?? '–'}`).join(' · ');
  if (kind === 'map') return Object.keys(v).length ? Object.entries(v).map(([k, x]) => `${k} → ${x}`).join(' · ') : 'none';
  if (kind === 'listmap') return Object.entries(v).map(([k, x]) => `${pretty(k)}: ${x.join(', ') || 'none'}`).join(' · ');
  if (kind === 'rules') return Object.entries(v).map(([k, x]) => `${k}: ${x.requires.join(' + ')}`).join(' · ');
  if (kind === 'rows') return v.map((r) => r.label || r.key || Object.values(r)[0]).join(', ');
  return JSON.stringify(v);
};

/* ---------- Editors for list and object settings ---------- */

const Chip = ({ on, onClick, children }) => (
  <button type="button" aria-pressed={on} className={on ? 'badge-success px-3 py-1' : 'badge-gray px-3 py-1'} onClick={onClick}>
    {children}
  </button>
);

/** A list of words, such as Jira stage names. */
const TagsEditor = ({ value, onChange, placeholder = 'Add…' }) => {
  const [text, setText] = useState('');
  const list = value || [];
  const add = () => {
    const t = text.trim();
    if (t && !list.includes(t)) onChange([...list, t]);
    setText('');
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {list.map((t) => (
        <span key={t} className="badge-info inline-flex items-center gap-1 px-3 py-1">
          {t}
          <button type="button" className="text-slate-500 hover:text-rose-600" aria-label={`Remove ${t}`} onClick={() => onChange(list.filter((x) => x !== t))}>
            <X size={12} />
          </button>
        </span>
      ))}
      <input
        className="input py-1.5 w-40"
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            add();
          }
        }}
      />
      <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={add} disabled={!text.trim()}>
        <Plus size={14} /> Add
      </button>
    </div>
  );
};

/** Named numbers, such as score weights or daily targets. Blank means "not set". */
const NumbersEditor = ({ value, onChange, keys, isWeights }) => {
  const v = value || {};
  const total = Object.values(v).reduce((a, x) => a + (Number(x) || 0), 0);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {keys.map((k) => (
          <label key={k} className="text-xs text-slate-600">
            {pretty(k)}
            <input className="input py-1.5 mt-1" type="number" step="any" value={v[k] ?? ''} placeholder="not set" onChange={(e) => onChange({ ...v, [k]: e.target.value })} />
          </label>
        ))}
      </div>
      {isWeights && <p className={`text-xs ${total === 100 ? 'text-emerald-700' : 'text-rose-700'}`}>Total {total} {total === 100 ? '✓' : '(must be 100)'}</p>}
    </div>
  );
};

/** Name → role pairs, such as "Marketing → marketing". */
const MapEditor = ({ value, onChange, keyLabel }) => {
  const rows = Object.entries(value || {});
  const write = (next) => onChange(Object.fromEntries(next));
  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-xs text-slate-500">None yet.</p>}
      {rows.map(([k, r], i) => (
        <div key={i} className="flex flex-wrap gap-2">
          <input className="input py-1.5 flex-1 min-w-[10rem]" placeholder={keyLabel} value={k} onChange={(e) => write(rows.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <select className="input py-1.5 w-36" value={r} onChange={(e) => write(rows.map((x, j) => (j === i ? [x[0], e.target.value] : x)))}>
            {ROLES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
          <button type="button" className="btn-ghost px-2" aria-label="Remove" onClick={() => write(rows.filter((_, j) => j !== i))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={() => write([...rows, ['', ROLES[0]]])}>
        <Plus size={14} /> Add {keyLabel.toLowerCase()}
      </button>
    </div>
  );
};

/** A table of items with the same fields, such as task types (key, label, hint). */
const RowsEditor = ({ value, onChange, columns }) => {
  const rows = value || [];
  const set = (i, k, x) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: x } : r)));
  return (
    <div className="space-y-2 overflow-x-auto">
      <div className="grid gap-2 text-xs font-medium text-slate-500" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(8rem, 1fr)) 2.5rem` }}>
        {columns.map((c) => (
          <span key={c}>{pretty(c)}</span>
        ))}
        <span />
      </div>
      {rows.map((r, i) => (
        <div key={i} className="grid gap-2" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(8rem, 1fr)) 2.5rem` }}>
          {columns.map((c) => (
            <input key={c} className="input py-1.5" value={r[c] ?? ''} onChange={(e) => set(i, c, e.target.value)} />
          ))}
          <button type="button" className="btn-ghost px-2" aria-label="Remove row" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
            <Trash2 size={14} />
          </button>
        </div>
      ))}
      <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={() => onChange([...rows, Object.fromEntries(columns.map((c) => [c, '']))])}>
        <Plus size={14} /> Add row
      </button>
    </div>
  );
};

/** For each name, a list of words (for example the weekly checks per role). */
const ListMapEditor = ({ value, onChange }) => (
  <div className="space-y-2">
    {Object.entries(value || {}).map(([k, list]) => (
      <div key={k} className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium text-slate-700 w-28">{pretty(k)}</span>
        <div className="flex-1">
          <TagsEditor value={list} onChange={(next) => onChange({ ...value, [k]: next })} />
        </div>
      </div>
    ))}
  </div>
);

/** What each check proves, in plain words. */
const CHECK_TEXT = {
  'jira.done': 'Jira ticket is Done',
  'github.linked': 'A commit or pull request mentions the ticket',
  'github.prMerged': 'Pull request is merged',
  'github.reviewApproved': 'Pull request approved by another developer',
  'github.ciPassed': 'Automatic build and tests (CI) passed',
  'tests.runRecorded': 'Tested: Passed/Failed on My Day or a test run',
  'lead.approved': 'Team lead approves it',
  'lms.uploaded': 'Uploaded to the LMS that day',
  'calls.countAtLeastClaim': 'Spheronix Calls shows the calls claimed',
  'razorpay.captured': 'Razorpay shows the payment received',
  'razorpay.amountMatches': 'Payment amount matches',
  'manual.upload': 'Screenshot or file uploaded (a manager looks)',
};
/** Checks that make sense for each kind of task. The rest stay behind "Show all checks". */
const FITS = {
  dev: ['jira.done', 'github.linked', 'github.prMerged', 'github.reviewApproved', 'github.ciPassed', 'lead.approved'],
  test: ['tests.runRecorded', 'jira.done', 'lead.approved', 'manual.upload'],
  content: ['jira.done', 'lead.approved', 'lms.uploaded', 'manual.upload'],
  calls: ['calls.countAtLeastClaim', 'lead.approved', 'manual.upload'],
  admission: ['razorpay.captured', 'razorpay.amountMatches', 'lead.approved'],
};
const FITS_OTHER = ['manual.upload', 'lead.approved', 'jira.done'];

const RuleRow = ({ type, label, rule, onRule, onRemove, note }) => {
  const [all, setAll] = useState(false);
  const fits = FITS[type] || FITS_OTHER;
  const shown = all ? [...new Set([...fits, ...CHECKS, ...rule.requires])] : [...new Set([...fits, ...rule.requires])];
  const hidden = CHECKS.filter((c) => !shown.includes(c)).length;
  return (
    <div className="rounded-xl border border-slate-200 p-3">
      <div className="flex flex-wrap items-center gap-2 mb-1">
        <span className="text-sm font-semibold text-slate-800">{label}</span>
        <span className="font-mono text-[10px] text-slate-400">{type}</span>
        <button type="button" className="btn-ghost text-xs px-2 py-1 ml-auto" aria-label={`Remove ${label}`} onClick={onRemove}>
          <Trash2 size={14} />
        </button>
      </div>
      <p className="text-xs text-slate-600 mb-2">
        Verified when: <b>{rule.requires.length ? rule.requires.map((c) => CHECK_TEXT[c] || c).join(' + ') : 'nothing is checked (always needs review)'}</b>
      </p>
      {note && <p className="text-xs text-amber-700 mb-2">{note}</p>}
      <div className="flex flex-wrap gap-1.5">
        {shown.map((c) => {
          const on = rule.requires.includes(c);
          return (
            <Chip key={c} on={on} onClick={() => onRule({ ...rule, requires: on ? rule.requires.filter((x) => x !== c) : [...rule.requires, c] })}>
              {on ? '✓ ' : '+ '}
              {CHECK_TEXT[c] || c}
            </Chip>
          );
        })}
        {(hidden > 0 || all) && (
          <button type="button" className="text-xs text-sky-700 underline px-1" onClick={() => setAll(!all)}>
            {all ? 'Show only fitting checks' : `Show all checks (${hidden} more)`}
          </button>
        )}
      </div>
    </div>
  );
};

/** For each task type, which proof checks it needs: only the checks that fit that kind of work are offered. */
const RulesEditor = ({ value, onChange, taskTypes = [], noteFor }) => {
  const v = value || {};
  const labelOf = (k) => (taskTypes.find((t) => t.key === k) || {}).label || pretty(k);
  const missing = taskTypes.filter((t) => !v[t.key]);
  const [newType, setNewType] = useState('');
  return (
    <div className="space-y-3">
      {Object.entries(v).map(([type, rule]) => (
        <RuleRow
          key={type}
          type={type}
          label={labelOf(type)}
          rule={rule}
          note={noteFor && noteFor(type)}
          onRule={(r) => onChange({ ...v, [type]: r })}
          onRemove={() => {
            const next = { ...v };
            delete next[type];
            onChange(next);
          }}
        />
      ))}
      {missing.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <select className="input py-1.5 w-56" value={newType} onChange={(e) => setNewType(e.target.value)}>
            <option value="">Add a kind of task…</option>
            {missing.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-ghost text-xs px-2 py-1"
            disabled={!newType}
            onClick={() => {
              onChange({ ...v, [newType]: { requires: (FITS[newType] || FITS_OTHER).slice(0, 1) } });
              setNewType('');
            }}
          >
            <Plus size={14} /> Add
          </button>
        </div>
      )}
    </div>
  );
};

/** Says when a rule is not the one in use, because the other rule set replaces it. */
const ruleNote = (key, type, ctx) => {
  if (key === 'verification.rules' && ctx.pipelineOn && ctx.pipelineRules[type]) return 'Not used right now: pull request checks are on, so the rule under "Proof needed when pull request checks are on" applies to this kind of task.';
  if (key === 'verification.pipelineRules' && !ctx.pipelineOn) return 'Not used right now: switch on "Check developer work against pull requests and CI" under Modules to use it.';
  return null;
};

const parse = (kind, raw, s) => {
  if (kind === 'bool' || kind === 'days') return raw;
  if (kind === 'numbers') {
    const out = {};
    for (const [k, x] of Object.entries(raw || {})) {
      if (x === '' || x === null || x === undefined) out[k] = null;
      else if (Number.isNaN(Number(x))) throw new Error(`${s.key}: ${pretty(k)} must be a number.`);
      else out[k] = Number(x);
    }
    return out;
  }
  if (kind === 'map') return Object.fromEntries(Object.entries(raw || {}).filter(([k]) => k.trim()).map(([k, x]) => [k.trim(), x]));
  if (kind === 'rows') return (raw || []).filter((r) => Object.values(r).some((x) => String(x ?? '').trim()));
  if (STRUCTURED.includes(kind)) return raw;
  if (kind === 'number') {
    if (raw === '' && s.default === null) return null;
    const n = Number(raw);
    if (Number.isNaN(n)) throw new Error(`${s.key}: enter a number.`);
    return n;
  }
  if (kind === 'json') {
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`${s.key}: not valid JSON (${e.message}).`);
    }
  }
  if (raw === '') return null;
  return raw;
};

const Field = ({ s, draft, onChange, onReset, ctx = {} }) => {
  const kind = kindOf(s);
  const value = draft !== undefined ? draft : display(kind, s.value);
  const changed = draft !== undefined;
  // Tables and rule lists get the full row so they stay readable.
  const wide = ['rows', 'rules', 'listmap'].includes(kind) || (kind === 'json' && String(value).length > 120);
  const objKeys = (o) => [...new Set([...Object.keys(isObj(s.default) ? s.default : {}), ...Object.keys(isObj(o) ? o : {})])];
  const rowColumns = () => [...new Set([...(s.default || []), ...(Array.isArray(value) ? value : [])].flatMap((r) => (isObj(r) ? Object.keys(r) : [])))];
  return (
    <div className={`rounded-2xl border p-3 ${wide ? 'md:col-span-2 2xl:col-span-3' : ''} ${changed ? 'border-violet-300 bg-violet-50/40' : 'border-slate-200 bg-white/70'}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex-1 min-w-[14rem]">
          <div id={`set-${s.key}`} className="text-sm font-semibold text-slate-900">{TITLES[s.key] || pretty(s.key.split('.').pop())}</div>
          <div className="text-xs text-slate-600">{s.description}</div>
          <div className="font-mono text-[10px] text-slate-500 mt-0.5" title="Setting name">
            {s.key}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!s.isDefault && <span className="badge-info">changed · v{s.version}</span>}
          {!s.isDefault && (
            <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={onReset} title="Reset to default" aria-label={`Reset to default: ${s.description}`}>
              <RotateCcw size={12} />
            </button>
          )}
        </div>
      </div>
      <div className="mt-2">
        {kind === 'bool' && (
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" aria-labelledby={`set-${s.key}`} className="h-4 w-4" checked={draft !== undefined ? draft : !!s.value} onChange={(e) => onChange(e.target.checked)} />
            {(draft !== undefined ? draft : s.value) ? 'On' : 'Off'}
          </label>
        )}
        {kind === 'days' && (
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`set-${s.key}`}>
            {DAYS.map((label, d) => {
              const on = value.includes(d);
              return (
                <button key={d} type="button" aria-pressed={on} className={on ? 'badge-success px-3 py-1' : 'badge-gray px-3 py-1'} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}>
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {kind === 'mode' && (
          <select aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} onChange={(e) => onChange(e.target.value)}>
            {['off', 'mock', 'live'].map((m) => (
              <option key={m} value={m}>
                {MODE_TEXT[m]}
              </option>
            ))}
          </select>
        )}
        {kind === 'time' && <input type="time" aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} onChange={(e) => onChange(e.target.value)} />}
        {kind === 'number' && <input type="number" aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} step="any" onChange={(e) => onChange(e.target.value)} />}
        {kind === 'text' && <input aria-labelledby={`set-${s.key}`} className="input py-2" value={value} placeholder="empty" onChange={(e) => onChange(e.target.value)} />}
        {kind === 'roles' && (
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`set-${s.key}`}>
            {ROLES.map((r) => {
              const on = (value || []).includes(r);
              return (
                <Chip key={r} on={on} onClick={() => onChange(on ? value.filter((x) => x !== r) : [...(value || []), r])}>
                  {pretty(r)}
                </Chip>
              );
            })}
          </div>
        )}
        {kind === 'tags' && <TagsEditor value={value} onChange={onChange} />}
        {kind === 'numbers' && <NumbersEditor value={value} onChange={onChange} keys={objKeys(value)} isWeights={s.key.startsWith('scoring.weights.')} />}
        {kind === 'map' && <MapEditor value={value} onChange={onChange} keyLabel={s.key === 'scoring.userRoles' ? 'Email' : 'Team name'} />}
        {kind === 'rows' && <RowsEditor value={value} onChange={onChange} columns={rowColumns()} />}
        {kind === 'listmap' && <ListMapEditor value={value} onChange={onChange} />}
        {kind === 'rules' && <RulesEditor value={value} onChange={onChange} taskTypes={ctx.taskTypes} noteFor={(type) => ruleNote(s.key, type, ctx)} />}
        {kind === 'json' && <textarea aria-labelledby={`set-${s.key}`} className="input font-mono text-xs" rows={Math.min(14, String(value).split('\n').length + 1)} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />}
      </div>
      <div className="mt-1 break-words text-xs text-slate-600">Default: {kind === 'days' ? s.default.map((d) => DAYS[d]).join(', ') : STRUCTURED.includes(kind) ? summary(kind, s.default) : kind === 'json' ? JSON.stringify(s.default) : String(s.default)}</div>
    </div>
  );
};

export default function OpsSettingsPage() {
  const { data, error, loading, reload } = useLoad('/admin/ops/settings');
  const [drafts, setDrafts] = useState({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const byGroup = useMemo(() => {
    const m = {};
    for (const s of data?.settings || []) (m[s.group] = m[s.group] || []).push(s);
    return m;
  }, [data]);
  const dirty = Object.keys(drafts);
  // Other settings the rule editors need: task type names and which rule set is in use.
  const ctx = useMemo(() => {
    const cur = (k) => (k in drafts ? drafts[k] : (data?.settings || []).find((x) => x.key === k)?.value);
    return { taskTypes: cur('plan.taskTypes') || [], pipelineOn: !!cur('modules.pipelineChecks'), pipelineRules: cur('verification.pipelineRules') || {} };
  }, [data, drafts]);
  // The message pops up at the top right and hides itself after 2 seconds.
  useEffect(() => {
    if (!msg) return undefined;
    const id = setTimeout(() => setMsg(null), 2000);
    return () => clearTimeout(id);
  }, [msg]);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const changes = {};
      for (const k of dirty) {
        const s = data.settings.find((x) => x.key === k);
        changes[k] = parse(kindOf(s), drafts[k], s);
      }
      const r = await api.patch('/admin/ops/settings', { changes, reason: reason || null });
      setMsg({ kind: 'success', text: r.data.data.changed.length ? `Saved: ${r.data.data.changed.join(', ')}` : 'Nothing changed.' });
      setDrafts({});
      setReason('');
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  const reset = async (key) => {
    setMsg(null);
    try {
      await api.post(`/admin/ops/settings/${encodeURIComponent(key)}/reset`, { reason: 'Reset from settings page' });
      setDrafts((d) => {
        const n = { ...d };
        delete n[key];
        return n;
      });
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    }
  };

  return (
    <div className="page-container space-y-4 max-w-none pb-28">
      <div className="flex items-center gap-3">
        <SlidersHorizontal className="shrink-0 text-violet-600" />
        <div>
          <h1 className="page-title">Ops settings</h1>
          <p className="page-subtitle">Every rule of the Ops Portal. Changes apply within 30 seconds, are versioned, and are written to the audit log.</p>
        </div>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data &&
        GROUPS.filter(([g]) => byGroup[g]).map(([g, title, help]) => (
          <section key={g} className="card space-y-3">
            <div>
              <h2 className="font-semibold text-slate-900">{title}</h2>
              {help && <p className="text-xs text-slate-500">{help}</p>}
            </div>
            <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3 items-stretch">
              {byGroup[g].map((s) => (
                <Field key={s.key} s={s} ctx={ctx} draft={drafts[s.key]} onChange={(v) => setDrafts((d) => ({ ...d, [s.key]: v }))} onReset={() => reset(s.key)} />
              ))}
            </div>
          </section>
        ))}

      {msg && (
        <div className="fixed top-24 right-4 z-[60] w-[min(24rem,calc(100%-2rem))] shadow-lg rounded-2xl" role="status">
          <Notice kind={msg.kind}>{msg.text}</Notice>
        </div>
      )}
      {dirty.length > 0 && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 w-[min(56rem,calc(100%-2rem))] card flex flex-wrap items-center gap-2 z-50 border-violet-200">
          {(
            <>
              <span className="text-sm text-slate-700">{dirty.length} unsaved change{dirty.length === 1 ? '' : 's'}</span>
              <input className="input py-2 flex-1 min-w-[12rem]" placeholder="Why? (kept in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              <button type="button" className="btn-ghost" onClick={() => setDrafts({})}>
                Discard
              </button>
              <button type="button" className="btn-primary" onClick={save} disabled={busy}>
                <Save size={16} /> {busy ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
