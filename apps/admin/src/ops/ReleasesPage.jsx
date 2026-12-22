// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { PackageCheck, CheckCircle2, XCircle, RotateCw, Rocket } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice } from './opsUi';

const STATUS = {
  preparing: ['badge-info', 'Preparing'],
  started: ['badge-warning', 'Waiting for GitHub'],
  released: ['badge-success', 'Released'],
  rolled_back: ['badge-danger', 'Rolled back'],
  cancelled: ['badge-gray', 'Cancelled'],
};
const when = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const EscapedBug = ({ onAdd, busy }) => {
  const [bugKey, setBugKey] = useState('');
  const [ticketKey, setTicketKey] = useState('');
  return (
    <div className="flex flex-wrap gap-2 items-center">
      <input className="input py-1.5 text-xs w-40" placeholder="Bug, e.g. SPX-99" value={bugKey} onChange={(e) => setBugKey(e.target.value.toUpperCase())} />
      <input className="input py-1.5 text-xs w-40" placeholder="Caused by ticket" value={ticketKey} onChange={(e) => setTicketKey(e.target.value.toUpperCase())} />
      <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={busy || !bugKey || !ticketKey} onClick={() => onAdd({ bugKey, ticketKey })}>
        Add a bug found in production
      </button>
    </div>
  );
};

const ReleaseCard = ({ r, onChanged }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [asking, setAsking] = useState(null);
  const act = async (action, body) => {
    setBusy(true);
    setError(null);
    setAsking(null);
    try {
      await api.post(`/admin/ops/releases/${r._id}/${action}`, body);
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
      onChanged();
    }
  };
  const ready = r.checklist?.every((c) => c.ok);
  const [cls, label] = STATUS[r.status];
  const lms = r.deploy === 'manual' || (r.deploy === undefined && r.project === 'LMS'); // released by hand on its own server

  return (
    <div className="card space-y-3" role="group" aria-label={`${r.project} release`}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-slate-900 flex-1">
          {r.project} <span className="text-xs font-normal text-slate-500">version {r.commit.slice(0, 7)}</span>
        </h2>
        <span className={cls}>{label}</span>
      </div>
      <p className="text-sm text-slate-700">{r.tickets.join(', ') || 'No tickets'}</p>
      {r.releasedAt && <p className="text-xs text-slate-500">Released {when(r.releasedAt)}</p>}
      {r.checklist && (
        <ul className="space-y-1">
          {r.checklist.map((c) => (
            <li key={c.key} className="flex items-start gap-2 text-sm">
              {c.ok ? <CheckCircle2 size={16} className="text-emerald-600 mt-0.5 shrink-0" aria-label="Done" /> : <XCircle size={16} className="text-rose-600 mt-0.5 shrink-0" aria-label="Missing" />}
              <span>
                <span className="text-slate-900">{c.label}</span>
                {!c.ok && <span className="text-slate-500"> {c.detail}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {r.lastError && <Notice kind="error">{r.lastError}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {r.status === 'started' && <Notice>Open GitHub → Actions → Release to production and approve it there. This page updates when it finishes.</Notice>}

      {asking && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-3 space-y-2 text-sm text-amber-900">
          <p>{asking.text}</p>
          <div className="flex gap-2">
            <button type="button" className={asking.danger ? 'btn-danger text-xs px-3 py-1.5' : 'btn-primary text-xs px-3 py-1.5'} disabled={busy} onClick={() => act(asking.action)}>
              {asking.yes}
            </button>
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" onClick={() => setAsking(null)}>
              Not now
            </button>
          </div>
        </div>
      )}

      {r.status === 'preparing' && !asking && (
        <>
          {lms && ready && (
            <p className="text-sm text-slate-700">
              Tag version {r.commit.slice(0, 7)}, then run on the {r.project} server: <code className="bg-slate-100 px-1 rounded">deploy.sh production &lt;tag&gt;</code>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {lms ? (
              <button type="button" className="btn-primary" disabled={busy || !ready} onClick={() => setAsking({ action: 'released', yes: 'Yes, it is live', text: 'Has the script on the LMS server finished with "Done"?' })}>
                Mark as released
              </button>
            ) : (
              <button type="button" className="btn-primary" disabled={busy || !ready} onClick={() => setAsking({ action: 'deploy', yes: 'Start the release', text: `This asks GitHub to release ${r.tickets.length} ticket(s) to production. GitHub asks you to approve once more before anything changes.` })}>
                <Rocket size={16} /> Deploy
              </button>
            )}
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => act('refresh')}>
              <RotateCw size={16} /> Include newer changes
            </button>
            <button type="button" className="btn-ghost" disabled={busy} onClick={() => setAsking({ action: 'cancel', yes: 'Cancel this release', danger: true, text: 'The test runs stay. You can prepare a new release at any time.' })}>
              Cancel
            </button>
          </div>
        </>
      )}
      {r.status === 'started' && !asking && (
        <button type="button" className="btn-ghost text-xs" disabled={busy} onClick={() => setAsking({ action: 'cancel', yes: 'Close it here', danger: true, text: 'Use this only if this page is stuck. It does not stop a release that is already running on GitHub.' })}>
          This page is stuck
        </button>
      )}
      {['released', 'rolled_back'].includes(r.status) && (
        <>
          {r.escapedBugs.length > 0 && <p className="text-sm text-rose-700">Found in production: {r.escapedBugs.map((b) => `${b.bugKey} (from ${b.ticketKey})`).join(', ')}</p>}
          <EscapedBug busy={busy} onAdd={(b) => act('bugs', b)} />
        </>
      )}
    </div>
  );
};

export default function ReleasesPage() {
  const { data, error, loading, reload } = useLoad('/admin/ops/releases');
  const { data: projects } = useLoad('/ops/testing/projects');
  const [createError, setCreateError] = useState(null);
  const create = async (project) => {
    setCreateError(null);
    try {
      await api.post('/admin/ops/releases', { project });
    } catch (err) {
      setCreateError(errText(err));
    }
    reload();
  };

  return (
    <div className="page-container space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center gap-3">
        <PackageCheck className="text-violet-600" />
        <div className="flex-1">
          <h1 className="page-title">Releases</h1>
          <p className="page-subtitle">The checklist fills itself in from GitHub and the test runs.</p>
        </div>
        {(projects?.projects || [{ name: 'Ops Portal' }, { name: 'LMS' }]).map((p) => (
          <button key={p.name} type="button" className="btn-ghost" onClick={() => create(p.name)}>
            Prepare {p.name} release
          </button>
        ))}
      </div>
      {createError && <Notice kind="error">{createError}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data?.releases.length === 0 && <Notice>No releases yet. Prepare one when tickets are merged and on staging.</Notice>}
      {data?.releases.map((r) => (
        <ReleaseCard key={r._id} r={{ ...r, deploy: projects?.projects?.find((p) => p.name === r.project)?.deploy }} onChanged={reload} />
      ))}
    </div>
  );
}
