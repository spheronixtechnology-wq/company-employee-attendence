// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useEffect, useState } from 'react';
import { SquareKanban, RefreshCw, ExternalLink, Plus, Play, Send, CheckCircle2, XCircle, CalendarCheck } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, ResultBadge } from './opsUi';

const REFRESH_MS = 2 * 60 * 1000;
const TEAM = '__testing_team__';
const COLUMN_TONE = { todo: 'border-slate-200', inprogress: 'border-sky-200', testing: 'border-amber-200', done: 'border-emerald-200' };
const DOT = { todo: 'bg-slate-400', inprogress: 'bg-sky-500', testing: 'bg-amber-500', done: 'bg-emerald-500' };
const COLUMN_HINT = {
  todo: 'Assigned to you, not started. Press Start when you begin.',
  inprogress: 'You are working on it. Press Send to testing when it is ready.',
  testing: 'Being checked by a tester. Testers press Passed or Failed.',
  done: 'Finished in the last few days.',
};
const FLOW = [
  ['To Do', 'Start'],
  ['In Progress', 'Send to testing'],
  ['Testing', 'Passed / Failed'],
  ['Done', null],
];

const ago = (iso) => {
  if (!iso) return '';
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
};

const ACTIONS = {
  start: { label: 'Start', Icon: Play, path: 'start', needsNote: false, needsPerson: false, title: 'Move to In Progress?' },
  toTesting: { label: 'Send to testing', Icon: Send, path: 'send-to-testing', needsNote: true, needsPerson: true, title: 'Who tests it, and what should they check?' },
  pass: { label: 'Passed', Icon: CheckCircle2, path: 'pass', needsNote: false, needsPerson: false, title: 'Testing passed: move to Done?' },
  fail: { label: 'Failed', Icon: XCircle, path: 'fail', needsNote: true, needsPerson: false, title: 'What is wrong? It goes back to the developer.' },
};

/** The small form under a card for one button press. */
const ActionForm = ({ issue, action, onDone, onCancel }) => {
  const a = ACTIONS[action];
  const [note, setNote] = useState('');
  const [personId, setPersonId] = useState('');
  const [people, setPeople] = useState(null);
  const [testingTeam, setTestingTeam] = useState(null);
  const [developer, setDeveloper] = useState(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Sending to testing needs a tester; Failed needs the developer, picked by hand only when the portal does not know them.
  useEffect(() => {
    if (!a.needsPerson && action !== 'fail') return;
    api
      .get(`/ops/me/handover/people?key=${encodeURIComponent(issue.key)}`)
      .then((r) => {
        setPeople(r.data.data.people);
        setDeveloper(r.data.data.developer);
        setTestingTeam(r.data.data.testingTeam || null);
      })
      .catch((err) => setError(errText(err)));
  }, [a.needsPerson, action, issue.key]);

  const pickPerson = a.needsPerson || (action === 'fail' && developer === null);
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const toTeam = action === 'toTesting' && personId === TEAM;
      const body = { note: note.trim() || null, ...(toTeam ? { toTeam: true } : pickPerson ? { [action === 'fail' ? 'developerUserId' : 'toUserId']: personId } : {}) };
      const r = await api.post(`/ops/me/jira/${encodeURIComponent(issue.key)}/${a.path}`, body);
      onDone(r.data.data);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };
  const ready = (!a.needsNote || note.trim().length >= 3) && (!pickPerson || personId);

  return (
    <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-2">
      <p className="text-xs font-medium text-slate-700">{a.title}</p>
      {action === 'fail' && developer && <p className="text-xs text-slate-500">It goes back to {developer.name}.</p>}
      {pickPerson &&
        (people ? (
          <select className="input py-1.5 text-xs" value={personId} onChange={(e) => setPersonId(e.target.value)} aria-label={action === 'fail' ? 'Developer' : 'Tester'}>
            <option value="">{action === 'fail' ? 'Who built it?' : 'Choose the tester'}</option>
            {action === 'toTesting' && testingTeam && <option value={TEAM}>{testingTeam.name} team (a lead assigns the tester)</option>}
            {people.map((p) => (
              <option key={p._id} value={p._id}>
                {p.name}
                {p.team ? ` · ${p.team}` : ''}
                {p.tester ? ' (testing team)' : ''}
              </option>
            ))}
          </select>
        ) : (
          !error && <p className="text-xs text-slate-500">Loading people…</p>
        ))}
      {personId === TEAM && testingTeam && (
        <p className="text-xs text-slate-500">
          It waits in Testing with nobody assigned, until the admin or a manager picks a tester.
          {!testingTeam.members && ' The team has no members yet, so they can pick anyone.'}
        </p>
      )}
      {(a.needsNote || action === 'pass') && (
        <textarea
          className="input text-xs"
          rows={2}
          maxLength={1000}
          placeholder={action === 'toTesting' ? 'What should the tester check?' : action === 'fail' ? 'What failed, and how to see it?' : 'Note (optional)'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-2 justify-end">
        <button type="button" className="btn-ghost text-xs px-3 py-1.5" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
        <button type="button" className="btn-primary text-xs px-3 py-1.5" onClick={send} disabled={busy || !ready}>
          <a.Icon size={14} /> {busy ? 'Updating Jira…' : a.label}
        </button>
      </div>
    </div>
  );
};

const buttonsFor = (issue, column) => {
  if (!issue.mine) return [];
  if (column === 'todo') return ['start'];
  if (column === 'inprogress') return ['toTesting'];
  if (column === 'testing') return ['pass', 'fail'];
  return [];
};

const Card = ({ issue, column, planTask, canHandover, onAddToPlan, open, setOpen, onActed }) => (
  <li className="rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
    <div className="flex items-center gap-1 text-xs">
      {issue.url ? (
        <a href={issue.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-sky-700 hover:underline inline-flex items-center gap-0.5">
          {issue.key} <ExternalLink size={11} />
        </a>
      ) : (
        <span className="font-semibold text-sky-700">{issue.key}</span>
      )}
      <span className="flex-1" />
      <span className="text-slate-400">{ago(issue.updatedAt)}</span>
    </div>
    <p className="text-sm text-slate-800 mt-1 leading-snug">{issue.summary}</p>
    <div className="flex flex-wrap items-center gap-1 mt-1">
      {issue.status !== { todo: 'To Do', inprogress: 'In Progress', testing: 'Testing', done: 'Done' }[column] && <span className="badge-gray">{issue.status}</span>}
      {!issue.mine && (issue.waitingForTester ? <span className="badge-warning">waiting for a tester</span> : <span className="badge-info">with {issue.assigneeName}</span>)}
      {planTask && (
        <span className="badge-success">
          <CalendarCheck size={11} /> In today's plan
        </span>
      )}
      {planTask && <ResultBadge result={planTask.verification?.result} />}
    </div>
    {(onAddToPlan || canHandover) && open?.key !== issue.key && (
      <div className="flex flex-wrap gap-1 mt-2">
        {onAddToPlan && !planTask && column !== 'done' && issue.mine && (
          <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={() => onAddToPlan({ key: issue.key, summary: issue.summary, column })}>
            <Plus size={12} /> Add to plan
          </button>
        )}
        {canHandover &&
          buttonsFor(issue, column).map((action) => {
            const A = ACTIONS[action];
            return (
              <button key={action} type="button" className="btn-ghost text-xs px-2 py-1" onClick={() => setOpen({ key: issue.key, action })}>
                <A.Icon size={12} /> {A.label}
              </button>
            );
          })}
      </div>
    )}
    {open?.key === issue.key && <ActionForm issue={issue} action={open.action} onCancel={() => setOpen(null)} onDone={onActed} />}
  </li>
);

/**
 * My tickets: the person's Jira tickets by stage, read live from Jira (refreshes every 2 minutes).
 * Cards link to Jira, can be added to today's plan, and carry the hand-over buttons.
 */
export default function MyTicketsBoard({ planTasks = [], onAddToPlan, onEditPlan }) {
  const { data, error, loading, reload } = useLoad('/ops/me/jira-board');
  const [open, setOpen] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    const tick = () => document.visibilityState === 'visible' && !open && reload();
    const id = setInterval(tick, REFRESH_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [reload, open]);

  const acted = (out) => {
    setOpen(null);
    setMsg({ kind: out.outcome === 'partial' ? 'warning' : 'success', text: out.message });
    reload();
  };

  const planBy = Object.fromEntries(planTasks.map((t) => [t.jiraKey, t]));
  const total = data ? data.columns.reduce((n, c) => n + c.issues.length, 0) : 0;

  return (
    <section className="card space-y-3" aria-label="My tickets">
      <div className="flex flex-wrap items-center gap-2">
        <SquareKanban size={18} className="text-sky-600" />
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">My tickets</h2>
          <p className="text-xs text-slate-500">
            Your Jira tickets by stage. Updates every 2 minutes.
            {!onAddToPlan && onEditPlan && (
              <>
                {' '}
                To add one to today's plan,{' '}
                <button type="button" className="text-sky-700 hover:underline" onClick={onEditPlan}>
                  edit your plan
                </button>
                .
              </>
            )}
          </p>
        </div>
        <button type="button" className="btn-ghost px-3" onClick={reload} disabled={loading} aria-label="Refresh my tickets">
          <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      {loading && !data && <Spinner label="Asking Jira…" />}
      {error && <Notice kind="error">{error}</Notice>}
      {data?.note && <Notice kind={data.linked ? 'warning' : 'info'}>{data.note}</Notice>}
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}

      {data?.available && (
        <>
          {data.handover && (
            <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600" aria-label="How a ticket moves">
              {FLOW.map(([stage, button], i) => (
                <li key={stage} className="flex items-center gap-2">
                  <span className="font-semibold text-slate-800">{stage}</span>
                  {button && (
                    <span className="text-slate-400">
                      → <span className="text-sky-700">{button}</span> →
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
          {total === 0 && <p className="text-sm text-slate-500">No tickets assigned to you in Jira right now.</p>}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
            {data.columns.map((c) => (
              <div key={c.key} className={`rounded-2xl border ${COLUMN_TONE[c.key]} bg-slate-50/60 p-3 min-w-0`}>
                <div className="px-1 pb-3">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-800">
                    <span className={`h-2.5 w-2.5 rounded-full ${DOT[c.key]}`} /> {c.name}
                    <span className="ml-auto rounded-full bg-white px-2 text-xs font-semibold text-slate-500 ring-1 ring-slate-200">{c.issues.length}</span>
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">{COLUMN_HINT[c.key]}</p>
                </div>
                <ul className="space-y-2 max-h-[65vh] overflow-y-auto pr-1">
                  {c.issues.map((i) => (
                    <Card key={i.key} issue={i} column={c.key} planTask={planBy[i.key]} canHandover={!!data.handover} onAddToPlan={onAddToPlan} open={open} setOpen={setOpen} onActed={acted} />
                  ))}
                  {!c.issues.length && <li className="text-xs text-slate-400 px-1">Nothing here.</li>}
                </ul>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
