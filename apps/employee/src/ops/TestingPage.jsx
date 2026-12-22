// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useEffect, useState } from 'react';
import { FlaskConical, Plus, Check, X, Ban, Play, Pencil, ArrowLeft } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, fmtDay } from './opsUi';

const DEFAULT_PROJECTS = ['Ops Portal', 'LMS'];
/** Project names from the "releases.projects" Ops setting (falls back to Ops Portal + LMS). */
const useProjects = () => {
  const { data } = useLoad('/ops/testing/projects');
  return data?.projects?.length ? data.projects.map((p) => p.name) : DEFAULT_PROJECTS;
};
const RESULT_CLS = { pending: 'badge-gray', pass: 'badge-success', fail: 'badge-danger', blocked: 'badge-warning' };
const lines = (text) => text.split('\n').map((x) => x.trim()).filter(Boolean);

/** Runs `fn`, keeping the busy and error state the buttons need. */
const useAction = () => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const act = async (fn) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, act };
};

const CheckCard = ({ runId, check, open, onSaved }) => {
  const [note, setNote] = useState(check.note || '');
  const [bugKey, setBugKey] = useState(check.bugKey || '');
  const { busy, error, act } = useAction();
  const save = (status) => act(async () => onSaved((await api.post(`/ops/testing/runs/${runId}/results/${check._id}`, { status, note: note || null, bugKey: bugKey || null })).data.data.run));

  return (
    <div className="card space-y-2" role="group" aria-label={check.title}>
      <div className="flex items-start gap-2">
        <span className="font-medium text-slate-900 flex-1">
          {check.code && <span className="text-xs text-slate-500 mr-2">{check.code}</span>}
          {check.title}
        </span>
        <span className={RESULT_CLS[check.status]}>{check.status}</span>
      </div>
      {check.steps.length > 0 && (
        <ol className="list-decimal ml-5 text-sm text-slate-700">
          {check.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      )}
      {check.expected && <p className="text-sm text-slate-600">Expected: {check.expected}</p>}
      {open ? (
        <>
          <input className="input" placeholder="What happened? (needed for Fail and Blocked)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          {check.status === 'fail' && !check.bugKey && (
            <>
              <Notice kind="warning">Jira did not create a bug. Create it there, type its key here, then press Fail again.</Notice>
              <input className="input" placeholder="Jira bug, e.g. SPX-77" value={bugKey} onChange={(e) => setBugKey(e.target.value.toUpperCase())} />
            </>
          )}
          <div className="flex gap-2">
            <button type="button" className="btn-success text-xs px-3 py-1.5" disabled={busy} onClick={() => save('pass')}>
              <Check size={14} /> Pass
            </button>
            <button type="button" className="btn-danger text-xs px-3 py-1.5" disabled={busy} onClick={() => save('fail')}>
              <X size={14} /> Fail
            </button>
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={busy} onClick={() => save('blocked')}>
              <Ban size={14} /> Blocked
            </button>
          </div>
        </>
      ) : (
        check.note && <p className="text-sm text-slate-600 italic">{check.note}</p>
      )}
      {check.bugKey && <p className="text-sm text-rose-700">Bug: {check.bugKey}</p>}
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
};

const RunView = ({ id, onBack }) => {
  const { data, error } = useLoad(`/ops/testing/runs/${id}`);
  const [saved, setSaved] = useState(null);
  const finish = useAction();
  const run = saved || data?.run;
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!run) return <Spinner />;
  const left = run.results.filter((r) => r.status === 'pending').length;

  return (
    <div className="space-y-3">
      <button type="button" className="btn-ghost text-xs" onClick={onBack}>
        <ArrowLeft size={14} /> All runs
      </button>
      <div className="card flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <h2 className="font-semibold text-slate-900">{run.kind === 'ticket' ? run.jiraKey : `${run.project} regression`}</h2>
          <p className="text-xs text-slate-500">
            Started by {run.startedBy?.name}
            {run.status === 'finished' ? ` · finished by ${run.finishedBy?.name}` : ` · ${left} of ${run.results.length} left`}
          </p>
        </div>
        {run.status === 'finished' ? (
          <span className={run.passed ? 'badge-success' : 'badge-danger'}>{run.passed ? 'Passed' : 'Failed'}</span>
        ) : (
          <button type="button" className="btn-primary" disabled={finish.busy || left > 0} onClick={() => finish.act(async () => setSaved((await api.post(`/ops/testing/runs/${id}/finish`)).data.data.run))}>
            Finish run
          </button>
        )}
      </div>
      {finish.error && <Notice kind="error">{finish.error}</Notice>}
      {run.results.map((c) => (
        <CheckCard key={c._id} runId={id} check={c} open={run.status === 'open'} onSaved={setSaved} />
      ))}
    </div>
  );
};

const StartRun = ({ cases, onStarted }) => {
  const [kind, setKind] = useState('ticket');
  const PROJECTS = useProjects();
  const [project, setProject] = useState(PROJECTS[0]);
  useEffect(() => {
    if (!PROJECTS.includes(project)) setProject(PROJECTS[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [PROJECTS.join('|')]);
  const [jiraKey, setJiraKey] = useState('');
  const [extra, setExtra] = useState('');
  const [picked, setPicked] = useState([]);
  const { busy, error, act } = useAction();
  const mine = cases.filter((c) => c.project === project && c.isActive);

  const start = () =>
    act(async () => {
      const body = kind === 'regression' ? { kind, project } : { kind, project, jiraKey, extra: lines(extra), caseIds: picked.filter((id) => mine.some((c) => c._id === id)) };
      onStarted((await api.post('/ops/testing/runs', body)).data.data.run._id);
    });

  return (
    <div className="card space-y-3">
      <h2 className="font-semibold text-slate-900">Start a test run</h2>
      <div className="grid sm:grid-cols-3 gap-2">
        <select className="input" aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="ticket">One ticket</option>
          <option value="regression">Full regression (before a release)</option>
        </select>
        <select className="input" aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)}>
          {PROJECTS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        {kind === 'ticket' && <input className="input" placeholder="Ticket, e.g. SPX-12" value={jiraKey} onChange={(e) => setJiraKey(e.target.value.toUpperCase())} />}
      </div>
      {kind === 'ticket' && (
        <>
          <textarea className="input" rows={3} placeholder="What to check, one per line. Copy the ticket's acceptance criteria." value={extra} onChange={(e) => setExtra(e.target.value)} />
          {mine.length > 0 && (
            <details>
              <summary className="text-sm text-slate-700 cursor-pointer">Also run existing test cases ({picked.length} picked)</summary>
              <div className="mt-2 max-h-60 overflow-y-auto space-y-1">
                {mine.map((c) => (
                  <label key={c._id} className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={picked.includes(c._id)} onChange={() => setPicked((p) => (p.includes(c._id) ? p.filter((x) => x !== c._id) : [...p, c._id]))} />
                    {c.code} {c.title}
                  </label>
                ))}
              </div>
            </details>
          )}
        </>
      )}
      {error && <Notice kind="error">{error}</Notice>}
      <button type="button" className="btn-primary" disabled={busy} onClick={start}>
        <Play size={16} /> Start run
      </button>
    </div>
  );
};

const BLANK = { code: '', project: DEFAULT_PROJECTS[0], module: '', title: '', preconditions: '', steps: '', expected: '', priority: 'P2', isActive: true };

const CaseForm = ({ initial, onDone }) => {
  const PROJECTS = useProjects();
  const [form, setForm] = useState(initial._id ? { ...initial, steps: initial.steps.join('\n') } : BLANK);
  useEffect(() => {
    if (!PROJECTS.includes(form.project)) setForm((f) => ({ ...f, project: PROJECTS[0] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [PROJECTS.join('|')]);
  const { busy, error, act } = useAction();
  const field = (key) => ({ value: form[key], onChange: (e) => setForm({ ...form, [key]: e.target.value }) });
  const save = () =>
    act(async () => {
      const { code, project, module, title, preconditions, expected, priority, isActive } = form;
      const body = { code, project, module, title, preconditions, expected, priority, isActive, steps: lines(form.steps) };
      await (initial._id ? api.patch(`/ops/testing/cases/${initial._id}`, body) : api.post('/ops/testing/cases', body));
      onDone(true);
    });

  return (
    <div className="card space-y-2">
      <h2 className="font-semibold text-slate-900">{initial._id ? `Edit ${initial.code}` : 'New test case'}</h2>
      <div className="grid sm:grid-cols-4 gap-2">
        <input className="input" placeholder="Code, e.g. OPS-29" {...field('code')} />
        <select className="input" aria-label="Project" {...field('project')}>
          {PROJECTS.map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <input className="input" placeholder="Module, e.g. Leave" {...field('module')} />
        <select className="input" aria-label="Priority" {...field('priority')}>
          <option value="P1">P1 (every release)</option>
          <option value="P2">P2</option>
          <option value="P3">P3</option>
        </select>
      </div>
      <input className="input" placeholder="Title" {...field('title')} />
      <input className="input" placeholder="Before you start (optional)" {...field('preconditions')} />
      <textarea className="input" rows={4} placeholder="Steps, one per line" {...field('steps')} />
      <input className="input" placeholder="What should happen" {...field('expected')} />
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} /> In use
      </label>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex gap-2">
        <button type="button" className="btn-primary" disabled={busy} onClick={save}>
          Save
        </button>
        <button type="button" className="btn-ghost" onClick={() => onDone(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
};

const Cases = ({ cases, reload }) => {
  const [editing, setEditing] = useState(null);
  const { busy, error, act } = useAction();
  if (editing)
    return (
      <CaseForm
        initial={editing}
        onDone={(changed) => {
          setEditing(null);
          if (changed) reload();
        }}
      />
    );
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <button type="button" className="btn-primary" onClick={() => setEditing({})}>
          <Plus size={16} /> New test case
        </button>
        {cases.length === 0 && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => act(async () => { await api.post('/ops/testing/cases/starter'); await reload(); })}>
            Add the 40 starter cases
          </button>
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="card p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <tbody>
            {cases.map((c) => (
              <tr key={c._id} className={`border-b border-slate-100 ${c.isActive ? '' : 'opacity-50'}`}>
                <td className="p-3 text-xs text-slate-500 whitespace-nowrap">{c.code}</td>
                <td className="p-3 text-slate-900">
                  {c.title} <span className="text-xs text-slate-500">{c.module}</span>
                </td>
                <td className="p-3">
                  <span className={c.priority === 'P1' ? 'badge-info' : 'badge-gray'}>{c.priority}</span>
                </td>
                <td className="p-3 text-right">
                  <button type="button" className="btn-ghost px-2 py-1" aria-label={`Edit ${c.code}`} onClick={() => setEditing(c)}>
                    <Pencil size={14} />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {cases.length === 0 && (
          <p className="p-6 text-center text-sm text-slate-500">No test cases yet. Press "Add the 40 starter cases" above to load the standard set, or add your own with "New test case".</p>
        )}
      </div>
    </div>
  );
};

const Runs = ({ cases, onOpen }) => {
  const { data, error } = useLoad('/ops/testing/runs');
  return (
    <div className="space-y-3">
      <StartRun cases={cases} onStarted={onOpen} />
      {cases.length === 0 && <Notice kind="info">There are no test cases yet. Open the Test cases tab to add the starter set before starting a run.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {(data?.runs || []).map((r) => (
        <button key={r._id} type="button" className="card w-full text-left flex flex-wrap items-center gap-2 text-sm" onClick={() => onOpen(r._id)}>
          <b className="text-slate-900">{r.kind === 'ticket' ? r.jiraKey : `${r.project} regression`}</b>
          <span className="text-slate-500 flex-1">
            {fmtDay(r.createdAt.slice(0, 10))} · {r.startedBy?.name} · {r.total} checks{r.counts.fail ? `, ${r.counts.fail} failed` : ''}
          </span>
          <span className={r.status === 'open' ? 'badge-info' : r.passed ? 'badge-success' : 'badge-danger'}>{r.status === 'open' ? `${r.counts.pending || 0} left` : r.passed ? 'Passed' : 'Failed'}</span>
        </button>
      ))}
    </div>
  );
};

export default function TestingPage() {
  const { data, error, loading, reload } = useLoad('/ops/testing/cases');
  const [tab, setTab] = useState('runs');
  const [runId, setRunId] = useState(null);

  return (
    <div className="page-container space-y-4 max-w-4xl">
      <div className="flex items-center gap-3">
        <FlaskConical className="text-violet-600" />
        <div>
          <h1 className="page-title">Testing</h1>
          <p className="page-subtitle">Check each ticket on staging, and everything before a release.</p>
        </div>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind={/switched off|technical team/.test(error) ? 'info' : 'error'}>{error}</Notice>}
      {data && runId && <RunView id={runId} onBack={() => setRunId(null)} />}
      {data && !runId && (
        <>
          <div className="flex gap-2" role="tablist">
            {[
              ['runs', 'Test runs'],
              ['cases', `Test cases (${data.cases.length})`],
            ].map(([k, label]) => (
              <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'btn-primary text-xs px-3 py-1.5' : 'btn-ghost text-xs px-3 py-1.5'} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'runs' ? <Runs cases={data.cases} onOpen={setRunId} /> : <Cases cases={data.cases} reload={reload} />}
        </>
      )}
    </div>
  );
}
