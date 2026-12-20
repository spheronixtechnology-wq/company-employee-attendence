// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { PlugZap, Play, CheckCircle2, XCircle, Save } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice } from './opsUi';

const NAMES = { jira: 'Jira', github: 'GitHub', calls: 'Spheronix Calls', razorpay: 'Razorpay', lms: 'LMS', slack: 'Slack' };
const MODE_CLS = { off: 'badge-gray', mock: 'badge-warning', live: 'badge-success' };
const JOBS = [
  ['plan-reminder', 'Send plan reminders'],
  ['eod-reminder', 'Send EOD reminders'],
  ['digest', 'Post digest'],
  ['sync', 'Re-check proof'],
  ['scores-week', 'Score last week'],
];

const when = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

const Integrations = () => {
  const { data, error, loading, reload } = useLoad('/admin/ops/integrations');
  const [results, setResults] = useState({});
  const [busy, setBusy] = useState(null);

  const setMode = async (name, mode) => {
    try {
      await api.patch('/admin/ops/settings', { changes: { [`integrations.${name}.mode`]: mode }, reason: `Connections page: ${name} -> ${mode}` });
      reload();
    } catch (err) {
      setResults((r) => ({ ...r, [name]: { ok: false, message: errText(err) } }));
    }
  };
  const test = async (name) => {
    setBusy(name);
    try {
      const r = await api.post(`/admin/ops/integrations/${name}/test`);
      setResults((x) => ({ ...x, [name]: r.data.data }));
      reload();
    } catch (err) {
      setResults((x) => ({ ...x, [name]: { ok: false, message: errText(err) } }));
    } finally {
      setBusy(null);
    }
  };

  if (loading && !data) return <Spinner />;
  if (error) return <Notice kind="error">{error}</Notice>;
  return (
    <div className="grid md:grid-cols-2 gap-3">
      {data.integrations.map((i) => {
        const last = i.logs.slice().sort((a, b) => new Date(b.lastSyncAt) - new Date(a.lastSyncAt))[0];
        const r = results[i.name];
        return (
          <div key={i.name} className="card space-y-2">
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-slate-900 flex-1">{NAMES[i.name]}</h3>
              <span className={MODE_CLS[i.mode]}>{i.mode}</span>
              <select className="input py-1 w-24 text-xs" value={i.mode} onChange={(e) => setMode(i.name, e.target.value)} aria-label={`${NAMES[i.name]} mode`}>
                {['off', 'mock', 'live'].map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap gap-1">
              {i.env.map((e) => (
                <span key={e.key} className={e.set ? 'badge-success' : 'badge-gray'} title={e.set ? 'Set in .env' : 'Not set in .env'}>
                  {e.set ? <CheckCircle2 size={11} /> : <XCircle size={11} />} {e.key}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-500">
              Last activity: {last ? `${when(last.lastSyncAt)} · ${last.job} · ${last.status}` : 'none'}
              {last?.error && <span className="text-rose-700"> · {last.error}</span>}
            </p>
            {r && <Notice kind={r.ok ? 'success' : 'error'}>{r.ok ? `Works (${r.ms} ms).` : r.message}</Notice>}
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={busy === i.name || i.mode === 'off'} onClick={() => test(i.name)}>
              <PlugZap size={14} /> {busy === i.name ? 'Testing…' : 'Test connection'}
            </button>
          </div>
        );
      })}
    </div>
  );
};

const People = () => {
  const { data, error, loading, reload } = useLoad('/admin/ops/people');
  const [drafts, setDrafts] = useState({});
  const [msg, setMsg] = useState(null);
  const set = (id, k, v) => setDrafts((d) => ({ ...d, [id]: { ...(d[id] || {}), [k]: v } }));

  const save = async (p) => {
    setMsg(null);
    try {
      await api.patch(`/admin/users/${p._id}`, drafts[p._id]);
      setDrafts((d) => {
        const n = { ...d };
        delete n[p._id];
        return n;
      });
      setMsg({ kind: 'success', text: `Saved ${p.name}.` });
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    }
  };

  if (loading && !data) return <Spinner />;
  if (error) return <Notice kind="error">{error}</Notice>;
  return (
    <div className="space-y-2">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <div className="card p-0 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
              <th className="p-3">Person</th>
              <th className="p-3">Score sheet</th>
              <th className="p-3">Jira account ID</th>
              <th className="p-3">GitHub username</th>
              <th className="p-3">Calls agent ID</th>
              <th className="p-3" />
            </tr>
          </thead>
          <tbody>
            {data.people.map((p) => {
              const d = drafts[p._id] || {};
              const val = (k) => (d[k] !== undefined ? d[k] : p[k] || '');
              return (
                <tr key={p._id} className={`border-b border-slate-100 ${p.isActive ? '' : 'opacity-50'}`}>
                  <td className="p-3">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-500">
                      {p.team || 'No team'} · {p.role}
                      {!p.isActive && ' · deactivated'}
                    </div>
                  </td>
                  <td className="p-3 text-xs">{p.scoreRole}</td>
                  {['jiraAccountId', 'githubUsername', 'callsAgentId'].map((k) => (
                    <td key={k} className="p-2">
                      <input className="input py-1.5 text-xs" value={val(k)} onChange={(e) => set(p._id, k, e.target.value)} aria-label={`${k} for ${p.name}`} />
                    </td>
                  ))}
                  <td className="p-2">
                    <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={!drafts[p._id]} onClick={() => save(p)}>
                      <Save size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">
        Score sheet comes from the team (or the scoring.teamRoles / scoring.userRoles settings). Leavers: deactivate them on the Employees page; their history stays.
      </p>
    </div>
  );
};

const Jobs = () => {
  const [out, setOut] = useState(null);
  const [busy, setBusy] = useState(null);
  const run = async (job) => {
    setBusy(job);
    setOut(null);
    try {
      const r = await api.post(`/admin/ops/jobs/${job}/run`);
      setOut({ kind: 'success', job, text: JSON.stringify(r.data.data.result, null, 2) });
    } catch (err) {
      setOut({ kind: 'error', job, text: errText(err) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="card space-y-3">
      <p className="text-xs text-slate-500">Jobs run on their own at the times in Ops Settings. Use these buttons to try them now.</p>
      <div className="flex flex-wrap gap-2">
        {JOBS.map(([k, label]) => (
          <button key={k} type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={!!busy} onClick={() => run(k)}>
            <Play size={14} /> {busy === k ? 'Running…' : label}
          </button>
        ))}
      </div>
      {out && <pre className={`text-xs rounded-2xl p-3 overflow-auto max-h-72 ${out.kind === 'error' ? 'bg-rose-50 text-rose-800' : 'bg-slate-900 text-slate-100'}`}>{out.text}</pre>}
    </div>
  );
};

export default function ConnectionsPage() {
  return (
    <div className="page-container space-y-6">
      <div className="flex items-center gap-3">
        <PlugZap className="text-violet-600" />
        <div>
          <h1 className="page-title">Ops connections</h1>
          <p className="page-subtitle">Outside tools, the IDs that link each person to them, and the scheduled jobs. Keys live in the server's .env; this page only shows whether each one is set.</p>
        </div>
      </div>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-700">Tools</h2>
        <Integrations />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-700">People and their IDs</h2>
        <People />
      </section>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-slate-700">Jobs</h2>
        <Jobs />
      </section>
    </div>
  );
}
