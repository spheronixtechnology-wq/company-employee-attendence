// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, CheckCheck, ClipboardCheck, Clock, Hand, Home, RotateCcw, Smartphone, Users, X } from 'lucide-react';
import api from '../lib/api';
import { Notice, Spinner, errText, fmtDay } from '../ops/opsUi';
import { notify } from './notify';
import { useApprovalNotices } from './useApprovalCount';

const isAdmin = (api.defaults.headers?.['x-portal-role'] || '') === 'admin';

/** What each kind is called, and the existing route that decides it. The API checks permission and team there. */
const KINDS = {
  leave: {
    label: 'Leave', Icon: CalendarDays,
    url: (id) => (isAdmin ? `/admin/leave/${id}/decision` : `/manager/team/leave/${id}/decision`),
    body: (ok, note) => ({ decision: ok ? 'approved' : 'rejected', decisionNote: note }),
  },
  remote: {
    label: 'Work elsewhere', Icon: Home,
    url: (id) => `/remote-work/${id}/decision`,
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', note }),
  },
  manual: {
    label: 'Manual attendance', Icon: Hand,
    url: (id) => (isAdmin ? `/admin/manual-attendance/${id}/decision` : `/manager/team/manual-attendance/${id}/decision`),
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', decisionNote: note }),
  },
  overtime: {
    label: 'Overtime request', Icon: Clock,
    url: (id) => `/manager/team/overtime/${id}/permission-decision`,
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', note }),
  },
  overtime_work: {
    label: 'Overtime worked', Icon: ClipboardCheck,
    url: (id) => `/manager/team/overtime/${id}/work-decision`,
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', note }),
  },
  reactivation: {
    label: 'Reopen day', Icon: RotateCcw,
    url: (id) => (isAdmin ? `/admin/session-reactivations/${id}/decision` : `/manager/session-reactivations/${id}/decision`),
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', notes: note }),
  },
  device: {
    label: 'Phone', Icon: Smartphone, method: 'patch',
    url: (id) => (isAdmin ? `/admin/device-requests/${id}/decision` : `/manager/device-requests/${id}/decision`),
    body: (ok, note) => ({ action: ok ? 'approve' : 'reject', decisionNote: note }),
  },
};

const hours = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);
const when = (item) => (!item.from ? null : item.from === item.to ? fmtDay(item.from) : `${fmtDay(item.from)} to ${fmtDay(item.to)}`);
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' });
const waited = (iso) => {
  if (!iso) return '';
  const h = Math.floor((Date.now() - new Date(iso)) / 3600000);
  return h < 1 ? 'just now' : h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} day${h < 48 ? '' : 's'} ago`;
};
const keyOf = (item) => `${item.kind}:${item.id}`;

/** One list of everything that waits for a decision. Admin: all teams. Manager: own teams. */
export default function ApprovalsPage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [rejecting, setRejecting] = useState(null); // the items a reason is being written for
  const [reason, setReason] = useState('');
  const [progress, setProgress] = useState(null);
  const [failed, setFailed] = useState([]);

  const load = useCallback(async () => {
    try {
      const res = await api.get('/approvals');
      setData(res.data.data);
      setError('');
    } catch (err) {
      setError(errText(err));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useApprovalNotices(load);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (data?.items || []).filter((i) => (!kind || i.kind === kind) && (!words || `${i.person.name} ${i.person.team || ''} ${i.title}`.toLowerCase().includes(words)));
  }, [data, kind, search]);
  // Only what is on screen can be decided, so a filter never hides something that gets approved.
  const chosen = shown.filter((i) => i.canDecide && picked.has(keyOf(i)));
  const selectable = shown.filter((i) => i.canDecide);

  const toggle = (item) =>
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(keyOf(item))) next.add(keyOf(item));
      return next;
    });

  const decide = async (items, ok, note = '') => {
    setFailed([]);
    const problems = [];
    // One after the other: each is checked and recorded by itself, and one problem doesn't stop the rest.
    for (const [n, item] of items.entries()) {
      setProgress(`${ok ? 'Approving' : 'Rejecting'} ${n + 1} of ${items.length}…`);
      const k = KINDS[item.kind];
      try {
        await api[k.method || 'post'](k.url(item.id), k.body(ok, note || undefined));
      } catch (err) {
        problems.push({ key: keyOf(item), text: `${item.person.name}, ${k.label.toLowerCase()}: ${errText(err)}` });
      }
    }
    const done = items.length - problems.length;
    if (done) notify.success(`${done} request${done === 1 ? '' : 's'} ${ok ? 'approved' : 'rejected'}.`);
    setFailed(problems);
    setPicked(new Set());
    setRejecting(null);
    setReason('');
    setProgress(null);
    window.dispatchEvent(new Event('approvals:changed')); // the number in the menu
    await load();
  };

  const busy = progress !== null;
  if (!data && !error) return <Spinner />;

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Approvals</h1>
          <p className="mt-1 text-sm text-slate-600">Everything that waits for a decision, oldest first.</p>
        </div>
        <div className="w-full sm:w-64">
          <label className="label" htmlFor="ap-search">Find a person or team</label>
          <input id="ap-search" type="search" className="input" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
      </div>

      {error && <Notice kind="error">{error} <button type="button" className="underline" onClick={load}>Try again</button></Notice>}
      {failed.length > 0 && (
        <Notice kind="error">
          <p className="font-semibold">{failed.length === 1 ? 'One request was not changed:' : `${failed.length} requests were not changed:`}</p>
          <ul className="mt-1 list-disc pl-5">{failed.map((f) => <li key={f.key}>{f.text}</li>)}</ul>
        </Notice>
      )}

      {data && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Show">
            {['', ...data.kinds].map((k) => (
              <button
                key={k || 'all'}
                type="button"
                aria-pressed={kind === k}
                onClick={() => setKind(k)}
                className={`rounded-full border px-3.5 py-2 text-sm font-medium ${kind === k ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
              >
                {k ? KINDS[k].label : 'All'} <span className="tabular-nums">{k ? data.counts[k] : data.total}</span>
              </button>
            ))}
          </div>

          {selectable.length > 0 && (
            <div className="sticky top-[84px] z-20 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input
                  type="checkbox"
                  className="h-5 w-5"
                  disabled={busy}
                  checked={chosen.length === selectable.length}
                  onChange={(e) => setPicked(new Set(e.target.checked ? selectable.map(keyOf) : []))}
                />
                Select all {selectable.length}
              </label>
              <span className="flex-1 text-sm text-slate-600" aria-live="polite">{progress || (chosen.length ? `${chosen.length} selected` : '')}</span>
              <div className="ml-auto flex gap-2">
                <button type="button" className="btn-ghost" disabled={busy || !chosen.length} onClick={() => setRejecting(chosen)}><X size={16} /> Reject</button>
                <button type="button" className="btn-success" disabled={busy || !chosen.length} onClick={() => decide(chosen, true)}><CheckCheck size={16} /> Approve</button>
              </div>
            </div>
          )}

          {rejecting && (
            <form
              className="card space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                decide(rejecting, false, reason.trim());
              }}
            >
              <label className="label" htmlFor="ap-reason">
                Why do you reject {rejecting.length === 1 ? `the request of ${rejecting[0].person.name}` : `these ${rejecting.length} requests`}? The reason is saved with the decision.
              </label>
              <textarea id="ap-reason" className="input" rows={2} maxLength={300} required autoFocus value={reason} onChange={(e) => setReason(e.target.value)} />
              <div className="flex justify-end gap-3">
                <button type="button" className="btn-ghost" disabled={busy} onClick={() => setRejecting(null)}>Cancel</button>
                <button type="submit" className="btn-danger" disabled={busy || !reason.trim()}>Reject {rejecting.length}</button>
              </div>
            </form>
          )}

          {shown.length === 0 ? (
            <div className="card py-12 text-center">
              <CheckCheck size={32} className="mx-auto text-emerald-600" aria-hidden="true" />
              <p className="mt-3 font-semibold text-slate-900">{data.total ? 'Nothing matches' : 'Nothing is waiting'}</p>
              <p className="text-sm text-slate-600">{data.total ? 'Choose “All” or clear the search to see the rest.' : 'New requests appear here by themselves.'}</p>
            </div>
          ) : (
            <ul className="space-y-3">
              {shown.map((item) => {
                const { label, Icon } = KINDS[item.kind];
                return (
                  <li key={keyOf(item)} className="card flex flex-wrap items-start gap-x-4 gap-y-3 !p-4">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5"
                      disabled={busy || !item.canDecide}
                      checked={item.canDecide && picked.has(keyOf(item))}
                      onChange={() => toggle(item)}
                      aria-label={`Select ${item.person.name}, ${item.title}`}
                    />
                    <div className="min-w-[14rem] flex-1">
                      <p className="font-semibold text-slate-900">{item.person.name} <span className="font-normal text-slate-600">{item.person.team || 'No team'}</span></p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-slate-700">
                        <Icon size={15} aria-hidden="true" /> <span className="sr-only">{label}:</span> {item.title}
                        {when(item) && <span>· {when(item)}</span>}
                        {item.days != null && <span>· {item.days} day{item.days === 1 ? '' : 's'}</span>}
                        {item.startAt && item.endAt && <span>· {clock(item.startAt)} to {clock(item.endAt)}</span>}
                        {item.minutes != null && <span>· {hours(item.minutes)}</span>}
                      </p>
                      {item.reason && <p className="mt-1 text-sm text-slate-600 break-words">“{item.reason}”</p>}
                      {item.alsoAway.length > 0 && (
                        <p className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2 py-1 text-sm text-amber-900">
                          <Users size={14} aria-hidden="true" /> Also on leave then: {item.alsoAway.join(', ')}
                        </p>
                      )}
                    </div>
                    <div className="ml-auto flex items-center gap-2">
                      <span className="mr-1 text-xs text-slate-600">{waited(item.askedAt)}</span>
                      {item.canDecide ? (
                        <>
                          <button type="button" className="btn-ghost" disabled={busy} onClick={() => setRejecting([item])} aria-label={`Reject ${item.person.name}, ${item.title}`}><X size={16} /> Reject</button>
                          <button type="button" className="btn-success" disabled={busy} onClick={() => decide([item], true)} aria-label={`Approve ${item.person.name}, ${item.title}`}><Check size={16} /> Approve</button>
                        </>
                      ) : (
                        <span className="text-sm text-slate-600">Decided by the team&apos;s manager</span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
