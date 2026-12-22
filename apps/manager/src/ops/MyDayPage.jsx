// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Plus, Trash2, Send, Upload, Paperclip, Pencil, History, Gauge, Save, MessageSquare } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, ResultBadge, StatusBadge, BandBadge, CheckList, claimText, fmtDay, fmtTime, fmtPart, openProof } from './opsUi';
import MyTicketsBoard from './MyTicketsBoard';

const blankTask = (type = 'dev') => ({ title: '', type, source: 'manual', jiraKey: '', estimateHours: '', target: {} });

const toPlanRow = (t) => ({
  id: t._id,
  title: t.title,
  type: t.type,
  source: t.source,
  jiraKey: t.jiraKey || '',
  estimateHours: t.estimateHours ?? '',
  target: t.target || {},
});

const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

/** Morning: 3-6 tasks. `incoming` is a ticket sent from the board's "Add to plan" button. */
const PlanEditor = ({ today, initial, onSaved, onCancel, incoming }) => {
  const { rules } = today;
  const [rows, setRows] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [issues, setIssues] = useState([]);
  const [issueNote, setIssueNote] = useState(null);
  const types = rules.taskTypes;
  const hint = (key) => (types.find((t) => t.key === key) || {}).hint;

  // A ticket from the board fills the first empty row, or a new row while there is room.
  useEffect(() => {
    if (!incoming) return;
    setError(null);
    setRows((rs) => {
      if (rs.some((r) => r.jiraKey === incoming.key)) return rs;
      const type = incoming.column === 'testing' && types.some((t) => t.key === 'test') ? 'test' : null;
      const fill = (r) => ({ ...r, title: r.title || incoming.summary.slice(0, 200), source: 'jira', jiraKey: incoming.key, ...(type ? { type } : {}) });
      const empty = rs.findIndex((r) => !r.title.trim() && !r.jiraKey);
      if (empty >= 0) return rs.map((r, j) => (j === empty ? fill(r) : r));
      if (rs.length < rules.maxTasks) return [...rs, fill(blankTask(rs[0]?.type || types[0]?.key))];
      setError(`Your plan already has ${rules.maxTasks} tasks. Remove one to add ${incoming.key}.`);
      return rs;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming]);

  useEffect(() => {
    api
      .get('/ops/me/jira-issues')
      .then((r) => {
        setIssues(r.data.data.issues || []);
        setIssueNote(r.data.data.note || null);
      })
      .catch(() => {});
  }, []);

  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const tasks = rows.map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        title: r.title,
        type: r.type,
        source: r.source,
        jiraKey: r.source === 'jira' ? r.jiraKey : r.jiraKey || null,
        estimateHours: numOrNull(r.estimateHours),
        ...(r.type === 'calls' ? { target: { calls: numOrNull(r.target.calls), followUps: numOrNull(r.target.followUps), demoBookings: numOrNull(r.target.demoBookings) } } : {}),
      }));
      await api.put('/ops/me/plan', { tasks });
      onSaved();
    } catch (err) {
      setError(errText(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">Today's plan</h2>
          <p className="text-xs text-slate-500">
            {rules.minTasks} to {rules.maxTasks} tasks, due by {rules.planDeadline}.
          </p>
        </div>
        <span className="badge-gray">
          {rows.length}/{rules.maxTasks}
        </span>
      </div>
      {issueNote && <p className="text-xs text-slate-500">{issueNote}</p>}
      <datalist id="ops-jira-issues">
        {issues.map((i) => (
          <option key={i.key} value={i.key}>
            {i.summary}
          </option>
        ))}
      </datalist>

      {rows.map((r, i) => (
        <div key={i} className="rounded-2xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="flex gap-2">
            <input className="input" placeholder={`Task ${i + 1}: what will you finish?`} value={r.title} onChange={(e) => set(i, { title: e.target.value })} maxLength={200} />
            <button type="button" className="btn-ghost px-3" onClick={() => setRows((rs) => rs.filter((_, j) => j !== i))} disabled={rows.length <= 1} aria-label="Remove task">
              <Trash2 size={16} />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <select className="input" value={r.type} onChange={(e) => set(i, { type: e.target.value })} aria-label="Type">
              {types.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
            <select className="input" value={r.source} onChange={(e) => set(i, { source: e.target.value })} aria-label="Source">
              <option value="manual">Manual</option>
              <option value="jira">Jira ticket</option>
            </select>
            <input
              className="input"
              placeholder={r.source === 'jira' ? 'Ticket, e.g. SPX-12' : 'Ticket (optional)'}
              list="ops-jira-issues"
              value={r.jiraKey}
              onChange={(e) => {
                const key = e.target.value.toUpperCase();
                const issue = issues.find((x) => x.key === key);
                set(i, { jiraKey: key, ...(issue && !r.title ? { title: issue.summary } : {}) });
              }}
            />
            <input className="input" type="number" min="0" max="24" step="0.5" placeholder="Hours" value={r.estimateHours} onChange={(e) => set(i, { estimateHours: e.target.value })} />
          </div>
          {r.type === 'calls' && (
            <div className="grid grid-cols-3 gap-2">
              {[
                ['calls', 'Calls target'],
                ['followUps', 'Follow-ups'],
                ['demoBookings', 'Demos'],
              ].map(([k, label]) => (
                <input key={k} className="input" type="number" min="0" placeholder={label} value={r.target[k] ?? ''} onChange={(e) => set(i, { target: { ...r.target, [k]: e.target.value } })} />
              ))}
            </div>
          )}
          {hint(r.type) && <p className="text-xs text-slate-500">Proof: {hint(r.type)}</p>}
        </div>
      ))}

      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={() => setRows((rs) => [...rs, blankTask(types[0]?.key)])} disabled={rows.length >= rules.maxTasks}>
          <Plus size={16} /> Add task
        </button>
        <div className="flex-1" />
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="btn-primary" onClick={save} disabled={saving}>
          <Send size={16} /> {saving ? 'Saving…' : 'Submit plan'}
        </button>
      </div>
    </div>
  );
};

/** Claim fields a Done task needs, by type. */
const ClaimFields = ({ type, claim, onChange }) => {
  if (type === 'calls') {
    return (
      <div className="grid grid-cols-3 gap-2">
        {[
          ['calls', 'Calls made'],
          ['followUps', 'Follow-ups'],
          ['demoBookings', 'Demos booked'],
        ].map(([k, label]) => (
          <label key={k} className="text-xs text-slate-600">
            {label}
            <input className="input mt-1" type="number" min="0" value={claim[k] ?? ''} onChange={(e) => onChange({ ...claim, [k]: e.target.value })} />
          </label>
        ))}
      </div>
    );
  }
  if (type === 'admission') {
    return (
      <div className="grid grid-cols-2 gap-2">
        <label className="text-xs text-slate-600">
          Razorpay payment ID
          <input className="input mt-1" placeholder="pay_..." value={claim.paymentId ?? ''} onChange={(e) => onChange({ ...claim, paymentId: e.target.value.trim() })} />
        </label>
        <label className="text-xs text-slate-600">
          Amount (₹)
          <input className="input mt-1" type="number" min="1" value={claim.amount ?? ''} onChange={(e) => onChange({ ...claim, amount: e.target.value })} />
        </label>
      </div>
    );
  }
  return null;
};

const cleanClaim = (type, c) => {
  if (type === 'calls') return { calls: numOrNull(c.calls), followUps: numOrNull(c.followUps), demoBookings: numOrNull(c.demoBookings) };
  if (type === 'admission') return { paymentId: c.paymentId || null, amount: numOrNull(c.amount) };
  return undefined;
};

/** During the day and at EOD: status, notes, claims, proof. */
const WorkLog = ({ today, onChanged, onEditPlan }) => {
  const types = today.rules.taskTypes;
  const [rows, setRows] = useState(() => today.tasks.map((t) => ({ ...t, claim: t.claim || {}, dirty: false })));
  const [extra, setExtra] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [saved, setSaved] = useState(null);

  const set = (i, patch) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch, dirty: true } : r)));
  const setX = (i, patch) => setExtra((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const saveProgress = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const r of rows.filter((x) => x.dirty)) {
        await api.patch(`/ops/me/tasks/${r._id}`, { status: r.status, blockerReason: r.blockerReason || null, note: r.note || null, claim: cleanClaim(r.type, r.claim) });
      }
      setSaved('Progress saved.');
      setRows((rs) => rs.map((r) => ({ ...r, dirty: false })));
      onChanged(false);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const upload = async (i, file) => {
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await api.post(`/ops/me/tasks/${rows[i]._id}/proof`, fd);
      setRows((rs) => rs.map((r, j) => (j === i ? { ...r, attachment: res.data.data.task.attachment } : r)));
    } catch (err) {
      setError(errText(err));
    }
  };

  const submitEod = async () => {
    setBusy(true);
    setError(null);
    try {
      const tasks = [
        ...rows.map((r) => ({ id: r._id, status: r.status === 'planned' ? undefined : r.status, blockerReason: r.blockerReason || null, note: r.note || null, claim: cleanClaim(r.type, r.claim), jiraKey: r.jiraKey || null })),
        ...extra.map((x) => ({ title: x.title, type: x.type, status: x.status, note: x.note || null, jiraKey: x.jiraKey || null, claim: cleanClaim(x.type, x.claim || {}) })),
      ];
      const missing = rows.filter((r) => r.status === 'planned');
      if (missing.length) throw new Error(`Mark every task Done, Partly or Blocked first (${missing.length} left).`);
      await api.post('/ops/me/eod', { tasks, note: note || null });
      onChanged(true);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-900">Work log</h2>
          <p className="text-xs text-slate-500">Update as you go. Submit the EOD report by {today.rules.eodDeadline}.</p>
        </div>
        <button type="button" className="btn-ghost text-xs" onClick={onEditPlan}>
          <Pencil size={14} /> Edit plan
        </button>
      </div>

      {rows.map((r, i) => (
        <div key={r._id} className="rounded-2xl border border-slate-200 bg-white/70 p-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-900 text-sm flex-1 min-w-[10rem]">{r.title}</span>
            {r.jiraKey && <span className="badge-info">{r.jiraKey}</span>}
            <span className="badge-gray">{(types.find((t) => t.key === r.type) || {}).label || r.type}</span>
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label={`Status of ${r.title}`}>
            {[
              ['done', 'Done', 'btn-success'],
              ['partly', 'Partly', 'btn-ghost'],
              ['blocked', 'Blocked', 'btn-danger'],
            ].map(([v, label, cls]) => (
              <button key={v} type="button" className={`${r.status === v ? cls : 'btn-ghost'} text-xs px-3 py-1.5`} aria-pressed={r.status === v} onClick={() => set(i, { status: v })}>
                {label}
              </button>
            ))}
          </div>
          {r.status === 'blocked' && <input className="input" placeholder="What is blocking you? (goes to your lead)" value={r.blockerReason || ''} onChange={(e) => set(i, { blockerReason: e.target.value })} />}
          {r.status === 'done' && <ClaimFields type={r.type} claim={r.claim} onChange={(claim) => set(i, { claim })} />}
          {r.status === 'done' && r.source !== 'jira' && ['dev', 'test', 'content'].includes(r.type) && (
            <input className="input" placeholder="Jira ticket for this work (e.g. SPX-12)" value={r.jiraKey || ''} onChange={(e) => set(i, { jiraKey: e.target.value.toUpperCase() })} />
          )}
          <input className="input" placeholder="Note (optional)" value={r.note || ''} onChange={(e) => set(i, { note: e.target.value })} />
          <div className="flex items-center gap-2 text-xs">
            <label className="btn-ghost text-xs px-3 py-1.5 cursor-pointer">
              <Upload size={14} /> {r.attachment?.key ? 'Replace proof' : 'Attach proof'}
              <input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" className="hidden" onChange={(e) => upload(i, e.target.files[0])} />
            </label>
            {r.attachment?.key && (
              <span className="text-slate-500 flex items-center gap-1">
                <Paperclip size={12} /> {r.attachment.name}
              </span>
            )}
          </div>
        </div>
      ))}

      {extra.map((x, i) => (
        <div key={`x${i}`} className="rounded-2xl border border-dashed border-violet-200 bg-violet-50/40 p-3 space-y-2">
          <div className="flex gap-2">
            <input className="input" placeholder="Extra work you did (not in the plan)" value={x.title} onChange={(e) => setX(i, { title: e.target.value })} />
            <button type="button" className="btn-ghost px-3" onClick={() => setExtra((xs) => xs.filter((_, j) => j !== i))} aria-label="Remove">
              <Trash2 size={16} />
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <select className="input" value={x.type} onChange={(e) => setX(i, { type: e.target.value })}>
              {types.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </select>
            <select className="input" value={x.status} onChange={(e) => setX(i, { status: e.target.value })}>
              <option value="done">Done</option>
              <option value="partly">Partly</option>
            </select>
            <input className="input" placeholder="Jira ticket (optional)" value={x.jiraKey || ''} onChange={(e) => setX(i, { jiraKey: e.target.value.toUpperCase() })} />
          </div>
          {x.status === 'done' && <ClaimFields type={x.type} claim={x.claim || {}} onChange={(claim) => setX(i, { claim })} />}
        </div>
      ))}

      <textarea className="input" rows={2} placeholder="Anything else for today's report? (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
      {error && <Notice kind="error">{error}</Notice>}
      {saved && !error && <Notice kind="success">{saved}</Notice>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-ghost" onClick={() => setExtra((xs) => [...xs, { title: '', type: types[0]?.key, status: 'done', claim: {} }])}>
          <Plus size={16} /> Extra task
        </button>
        <div className="flex-1" />
        <button type="button" className="btn-ghost" onClick={saveProgress} disabled={busy || !rows.some((r) => r.dirty)}>
          <Save size={16} /> Save progress
        </button>
        <button type="button" className="btn-primary" onClick={submitEod} disabled={busy}>
          <Send size={16} /> {busy ? 'Submitting…' : 'Submit EOD report'}
        </button>
      </div>
    </div>
  );
};

/** After EOD: what the system found. */
const Results = ({ today }) => (
  <div className="card space-y-3">
    <div>
      <h2 className="font-semibold text-slate-900">EOD submitted</h2>
      <p className="text-xs text-slate-500">
        At {fmtTime(today.plan.eodSubmittedAt)}
        {today.plan.eodLate ? ' (late)' : ''}. Results update automatically when proof arrives.
      </p>
    </div>
    {today.tasks.map((t) => (
      <div key={t._id} className="rounded-2xl border border-slate-200 bg-white/70 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-sm text-slate-900 flex-1 min-w-[10rem]">
            {t.title}
            {t.unplanned && <span className="text-xs text-violet-600 ml-2">extra</span>}
          </span>
          {t.jiraKey && <span className="badge-info">{t.jiraKey}</span>}
          <StatusBadge status={t.status} />
          <ResultBadge result={t.verification?.result} />
        </div>
        {claimText(t) && <p className="text-xs text-slate-500 mt-1">{claimText(t)}</p>}
        {t.leadApproval?.status === 'pending' && <p className="text-xs text-amber-700 mt-1">Waiting for your team lead to approve.</p>}
        {t.verification?.reviewNote && <p className="text-xs text-slate-700 mt-1">Reviewer: {t.verification.reviewNote}</p>}
        {t.verification?.final && t.verification?.result === 'verified' ? (
          <>
            {t.verification?.reason && <p className="text-xs text-emerald-700 mt-1">{t.verification.reason}</p>}
            {t.verification?.checks?.some((c) => c.outcome !== 'pass') && (
              <details className="mt-1">
                <summary className="text-xs text-slate-500 cursor-pointer">Automatic checks before approval</summary>
                <CheckList checks={t.verification?.checks} />
              </details>
            )}
          </>
        ) : (
          <CheckList checks={t.verification?.checks} />
        )}
        {t.attachment?.key && (
          <button type="button" className="text-xs text-sky-700 underline mt-1" onClick={() => openProof(t._id)}>
            View proof
          </button>
        )}
        {(t.comments || []).map((c, i) => (
          <p key={i} className="text-xs text-slate-600 mt-1 flex gap-1">
            <MessageSquare size={12} className="mt-0.5" /> <b>{c.byName}:</b> {c.text}
          </p>
        ))}
      </div>
    ))}
  </div>
);

const MyScore = () => {
  const { data, loading } = useLoad('/ops/me/score?period=week');
  if (loading || !data) return null;
  const parts = [
    ['Attendance', data.parts.attendance, data.weights.attendance],
    ['Output', data.parts.output, data.weights.output],
    ['Quality', data.parts.quality, data.weights.quality],
    ['Results', data.parts.results, data.weights.results],
  ];
  return (
    <div className="card">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold text-slate-900 flex items-center gap-2">
          <Gauge size={18} /> This week
        </h2>
        <BandBadge band={data.band} total={data.total} />
      </div>
      <div className="grid grid-cols-4 gap-2 mt-3 text-center">
        {parts.map(([label, v, w]) => (
          <div key={label} className="rounded-2xl bg-slate-50 py-2">
            <div className="text-lg font-semibold text-slate-900">{fmtPart(v)}</div>
            <div className="text-[11px] text-slate-500">
              {label} · {w}%
            </div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-slate-500 mt-2">
        {data.details.verified} verified · {data.details.review} in review · {data.details.flagged} flagged · {data.details.presentDays}/{data.details.workingDays} days present
      </p>
    </div>
  );
};

const RecentDays = () => {
  const { data } = useLoad('/ops/me/history');
  const [open, setOpen] = useState(false);
  const days = (data?.days || []).slice(1);
  if (!days.length) return null;
  return (
    <div className="card">
      <button type="button" className="w-full flex items-center justify-between" onClick={() => setOpen(!open)} aria-expanded={open}>
        <h2 className="font-semibold text-slate-900 flex items-center gap-2">
          <History size={18} /> Recent days
        </h2>
        <span className="text-xs text-slate-500">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-3">
          {days.map(({ plan, tasks }) => (
            <div key={plan._id}>
              <p className="text-xs font-semibold text-slate-700">
                {fmtDay(plan.day)} {plan.late && <span className="text-amber-700">· plan late</span>} {!plan.eodSubmittedAt && <span className="text-rose-700">· no EOD</span>}
              </p>
              {tasks.map((t) => (
                <div key={t._id} className="flex items-center gap-2 text-xs py-0.5">
                  <span className="flex-1 truncate text-slate-700">{t.title}</span>
                  <StatusBadge status={t.status} />
                  <ResultBadge result={t.verification?.result} />
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

/** My Day with only the My tickets board: no daily plan, EOD report or score. */
const TicketsOnly = () => (
  <div className="page-container space-y-4 max-w-none">
    <div className="flex items-center gap-3">
      <ClipboardCheck className="text-violet-600" />
      <div>
        <h1 className="page-title">My day</h1>
        <p className="page-subtitle">{new Date().toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</p>
      </div>
    </div>
    <MyTicketsBoard />
  </div>
);

/* ---------- Marketing: today's targets ---------- */

const METRICS = [
  { key: 'calls', label: 'Calls', hint: 'Calls made today' },
  { key: 'followUps', label: 'Follow-ups', hint: 'Leads followed up' },
  { key: 'demoBookings', label: 'Demos booked', hint: 'Demo sessions booked' },
];
const countOrNull = (x) => (x === '' || x === null || x === undefined || Number.isNaN(Number(x)) ? null : Math.max(0, Math.round(Number(x))));

const TargetCard = ({ label, hint, target, done, children }) => {
  const pct = target ? Math.min(100, Math.round(((done || 0) / target) * 100)) : null;
  const met = target && (done || 0) >= target;
  return (
    <div className="card p-4 space-y-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-semibold text-slate-900">{label}</h3>
        {met && <span className="badge-success">Target met</span>}
      </div>
      <p className="text-xs text-slate-500">{hint}</p>
      <div className="flex items-baseline gap-1">
        <span className="text-3xl font-bold text-slate-900">{done === null || done === undefined ? '–' : done}</span>
        <span className="text-sm text-slate-500">/ {target ?? 'no target'}</span>
      </div>
      {pct !== null && (
        <div className="h-2 rounded-full bg-slate-100 overflow-hidden" aria-label={`${pct}% of target`}>
          <div className={`h-full rounded-full ${met ? 'bg-emerald-500' : 'bg-violet-500'}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      {children}
    </div>
  );
};

/** Morning: confirm (or change) today's targets. Saves a one-task plan of type "calls". */
const ConfirmTargets = ({ today, task, onSaved, onCancel }) => {
  const start = task?.target || today.targets || {};
  const [t, setT] = useState({ calls: start.calls ?? '', followUps: start.followUps ?? '', demoBookings: start.demoBookings ?? '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    setBusy(true);
    setErr('');
    try {
      const target = { calls: countOrNull(t.calls), followUps: countOrNull(t.followUps), demoBookings: countOrNull(t.demoBookings) };
      await api.put('/ops/me/plan', { tasks: [{ ...(task ? { id: task._id } : {}), title: "Today's targets", type: 'calls', source: 'manual', expectedProof: 'Spheronix Calls daily summary', target }] });
      onSaved();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-semibold text-slate-900">{task ? 'Change today’s targets' : 'Confirm today’s targets'}</h2>
        <p className="text-xs text-slate-500">
          Filled in from your team’s daily targets. Change a number if today is different, then confirm before {today.rules.planDeadline}.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {METRICS.map((m) => (
          <label key={m.key} className="text-sm text-slate-700">
            {m.label}
            <input className="input mt-1" type="number" min="0" value={t[m.key]} onChange={(e) => setT({ ...t, [m.key]: e.target.value })} />
          </label>
        ))}
      </div>
      {err && <Notice kind="error">{err}</Notice>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>
          <Save size={16} /> {busy ? 'Saving…' : task ? 'Save targets' : 'Confirm my targets'}
        </button>
        {onCancel && (
          <button type="button" className="btn-ghost" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
};

/** Evening: actual numbers (pre-filled from Spheronix Calls) and admission payments. */
const FinishDay = ({ today, task, live, onDone }) => {
  const s = live?.summary;
  const [n, setN] = useState({ calls: s?.calls ?? '', followUps: s?.followUps ?? '', demoBookings: s?.demoBookings ?? '' });
  const [pays, setPays] = useState(() => (s?.payments || []).map((p) => ({ paymentId: p.paymentId, amount: p.amount })));
  // Fill in from Spheronix Calls once it answers, but never overwrite what the person typed.
  useEffect(() => {
    if (!s) return;
    setN((cur) => ({ calls: cur.calls === '' ? s.calls : cur.calls, followUps: cur.followUps === '' ? s.followUps : cur.followUps, demoBookings: cur.demoBookings === '' ? s.demoBookings : cur.demoBookings }));
    setPays((cur) => (cur.length ? cur : (s.payments || []).map((p) => ({ paymentId: p.paymentId, amount: p.amount }))));
  }, [s]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const target = task.target || {};
  const met = METRICS.every((m) => !target[m.key] || (countOrNull(n[m.key]) || 0) >= target[m.key]);
  const submit = async () => {
    if (countOrNull(n.calls) === null) return setErr('Enter how many calls you made (0 if none).');
    setBusy(true);
    setErr('');
    try {
      const claim = { calls: countOrNull(n.calls), followUps: countOrNull(n.followUps), demoBookings: countOrNull(n.demoBookings) };
      const admissions = pays
        .filter((p) => p.paymentId.trim())
        .map((p) => ({ title: `Admission ${p.paymentId.trim()}`, type: 'admission', status: 'done', claim: { paymentId: p.paymentId.trim(), amount: Number(p.amount) || null } }));
      // Always Done with the real numbers, so they are checked; the score compares them with the targets.
      await api.post('/ops/me/eod', { tasks: [{ id: task._id, status: 'done', claim }, ...admissions], note: note || null });
      onDone();
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-semibold text-slate-900">Finish my day</h2>
        <p className="text-xs text-slate-500">
          {live?.available ? 'Filled in from Spheronix Calls. Correct anything that is off.' : 'Type today’s numbers.'} Due by {today.rules.eodDeadline}. They are checked against Spheronix Calls and Razorpay.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {METRICS.map((m) => (
          <label key={m.key} className="text-sm text-slate-700">
            {m.label} {target[m.key] ? <span className="text-xs text-slate-400">(target {target[m.key]})</span> : null}
            <input className="input mt-1" type="number" min="0" value={n[m.key]} onChange={(e) => setN({ ...n, [m.key]: e.target.value })} />
          </label>
        ))}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium text-slate-700">Admissions or fees collected today</p>
        {pays.map((p, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <input className="input flex-1 min-w-[12rem]" placeholder="Razorpay payment ID (pay_…)" value={p.paymentId} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, paymentId: e.target.value } : x)))} />
            <input className="input w-36" type="number" min="1" placeholder="Amount ₹" value={p.amount ?? ''} onChange={(e) => setPays(pays.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
            <button type="button" className="btn-ghost px-3" aria-label="Remove payment" onClick={() => setPays(pays.filter((_, j) => j !== i))}>
              <Trash2 size={16} />
            </button>
          </div>
        ))}
        <button type="button" className="btn-ghost text-sm" onClick={() => setPays([...pays, { paymentId: '', amount: '' }])}>
          <Plus size={16} /> Add a payment
        </button>
      </div>
      <label className="block text-sm text-slate-700">
        Note for your lead (optional)
        <textarea className="input mt-1" rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything that helped or got in the way today" />
      </label>
      <p className="text-xs text-slate-500">{met ? 'All targets met.' : 'Some targets are not met yet. You can still submit: your score compares the numbers with the targets.'}</p>
      {err && <Notice kind="error">{err}</Notice>}
      <button type="button" className="btn-primary" disabled={busy} onClick={submit}>
        <Send size={16} /> {busy ? 'Sending…' : 'Submit my day'}
      </button>
    </div>
  );
};

const MarketingDay = ({ today, header, refresh }) => {
  const [editing, setEditing] = useState(false);
  const { data: live, reload: reloadLive } = useLoad('/ops/me/calls-today');
  useEffect(() => {
    const id = setInterval(reloadLive, 3 * 60 * 1000);
    return () => clearInterval(id);
  }, [reloadLive]);
  const task = today.tasks.find((t) => t.type === 'calls' && !t.unplanned) || null;
  const planned = !!today.plan && !!task;
  const eodDone = !!today.plan?.eodSubmittedAt;
  const target = task?.target || today.targets || {};
  // After the EOD the claimed numbers count; before it, the live numbers from Spheronix Calls.
  const done = (k) => (eodDone ? task?.claim?.[k] ?? null : live?.summary?.[k] ?? null);
  const admissions = eodDone ? today.tasks.filter((t) => t.type === 'admission' && t.status === 'done').length : live?.summary ? live.summary.payments.length : null;
  const saved = () => {
    setEditing(false);
    refresh();
  };

  return (
    <div className="page-container space-y-4 max-w-none">
      {header}
      {!today.isWorkingDay && <Notice kind="info">Today is not a working day. You can still log work if you are working.</Notice>}
      {live?.note && <Notice kind="info">{live.note}</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {METRICS.map((m) => (
          <TargetCard key={m.key} label={m.label} hint={m.hint} target={target[m.key]} done={done(m.key)} />
        ))}
        <TargetCard label="Admissions" hint="Paid admissions or fees today" target={null} done={admissions} />
      </div>
      {planned && today.plan.late && !eodDone && <Notice kind="warning">Your targets came in after {today.rules.planDeadline}, so they are marked late.</Notice>}
      {!eodDone && (!planned || editing) && <ConfirmTargets today={today} task={task} onSaved={saved} onCancel={planned ? () => setEditing(false) : null} />}
      {planned && !editing && !eodDone && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
            <span className="badge-success">Targets confirmed {fmtTime(today.plan.submittedAt)}</span>
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" onClick={() => setEditing(true)}>
              <Pencil size={14} /> Change targets
            </button>
          </div>
          <FinishDay today={today} task={task} live={live} onDone={refresh} />
        </>
      )}
      {eodDone && <Results today={today} />}
      <MyScore key={`s${today.plan?.eodSubmittedAt || ''}`} />
      <RecentDays />
    </div>
  );
};

/**
 * My Day picks its page from the person's team (the API's role and plan.boardOnlyRoles):
 * board-only roles see the ticket board, marketing sees today's targets, everyone else the full plan.
 */
export default function MyDayPage() {
  const { data: today, error, loading, reload } = useLoad('/ops/me/today');
  if (loading && !today) return <Spinner />;
  if (error) return <Notice kind="error">{error}</Notice>;
  if (today.boardOnly) return <TicketsOnly />;
  if (today.role === 'marketing' && today.enabled) {
    const header = (
      <div className="flex items-center gap-3">
        <ClipboardCheck className="text-violet-600" />
        <div>
          <h1 className="page-title">My day</h1>
          <p className="page-subtitle">
            {fmtDay(today.day)} · targets by {today.rules.planDeadline} · finish by {today.rules.eodDeadline}
          </p>
        </div>
      </div>
    );
    return <MarketingDay today={today} header={header} refresh={reload} />;
  }
  return <MyDayFull today={today} reload={reload} />;
}

function MyDayFull({ today, reload }) {
  const [editing, setEditing] = useState(false);
  const [version, setVersion] = useState(0);
  const [incoming, setIncoming] = useState(null);

  const initialRows = useMemo(() => {
    if (!today) return [];
    if (today.tasks.length) return today.tasks.filter((t) => !t.unplanned).map(toPlanRow);
    if (today.suggestedTasks?.length) {
      return [...today.suggestedTasks.map((t) => ({ ...blankTask(t.type), ...t, jiraKey: '' })), blankTask('other'), blankTask('other')].slice(0, Math.max(today.rules.minTasks, 1));
    }
    // Start with the person's usual kind of work: content for the content team, calls for marketing.
    const usual = { technical: 'dev', content: 'content', marketing: 'calls' }[today.role];
    const first = today.rules.taskTypes.some((t) => t.key === usual) ? usual : today.rules.taskTypes[0]?.key;
    return Array.from({ length: today.rules.minTasks }, () => blankTask(first));
  }, [today]);

  const header = (
    <div className="flex items-center gap-3">
      <ClipboardCheck className="text-violet-600" />
      <div>
        <h1 className="page-title">My day</h1>
        <p className="page-subtitle">
          {fmtDay(today.day)} · plan by {today.rules.planDeadline} · EOD by {today.rules.eodDeadline}
        </p>
      </div>
    </div>
  );

  if (!today.enabled) {
    return (
      <div className="page-container space-y-4 max-w-3xl">
        {header}
        <Notice>Daily plans are not switched on yet. Your admin will let you know when to start.</Notice>
      </div>
    );
  }

  const refresh = () => {
    setEditing(false);
    setVersion((v) => v + 1);
    reload();
  };
  const planned = !!today.plan;
  const eodDone = !!today.plan?.eodSubmittedAt;
  const planOpen = (!planned || editing) && !eodDone;
  const planTasks = today.tasks.filter((t) => t.jiraKey);

  return (
    <div className="page-container space-y-4 max-w-none">
      {header}
      {!today.isWorkingDay && <Notice kind="info">Today is not a working day. You can still log work if you are working.</Notice>}
      <MyTicketsBoard planTasks={planTasks} onAddToPlan={planOpen ? (issue) => setIncoming({ ...issue, n: Date.now() }) : null} onEditPlan={planned && !eodDone && !editing ? () => setEditing(true) : null} />
      {planned && today.plan.late && !eodDone && <Notice kind="warning">Your plan came in after {today.rules.planDeadline}, so it is marked late.</Notice>}
      {planOpen && (
        <PlanEditor
          key={`p${version}`}
          today={today}
          initial={initialRows}
          incoming={incoming}
          onSaved={() => {
            setIncoming(null);
            refresh();
          }}
          onCancel={
            planned
              ? () => {
                  setIncoming(null);
                  setEditing(false);
                }
              : null
          }
        />
      )}
      {planned && !editing && !eodDone && <WorkLog key={`w${version}`} today={today} onChanged={(done) => (done ? refresh() : reload())} onEditPlan={() => setEditing(true)} />}
      {eodDone && <Results today={today} />}
      <MyScore key={`s${version}`} />
      <RecentDays key={`h${version}`} />
    </div>
  );
}
