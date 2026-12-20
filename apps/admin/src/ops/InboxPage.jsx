// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, Check, X, RotateCw, MessageSquare, Paperclip, Wrench } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, ResultBadge, CheckList, claimText, fmtDay, openProof } from './opsUi';

const TABS = [
  ['all', 'All'],
  ['flagged', 'Flagged'],
  ['review', 'Needs review'],
  ['approvals', 'Approvals'],
  ['blockers', 'Blockers'],
  ['leave', 'Leave'],
];

const TaskCard = ({ t, kind, onDone }) => {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [comment, setComment] = useState('');

  const act = async (url, body) => {
    setBusy(true);
    setError(null);
    try {
      await api.post(url, body);
      onDone();
    } catch (err) {
      setError(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-900">{t.person?.name}</span>
        <span className="text-xs text-slate-500">
          {fmtDay(t.day)} · {t.person?.team || 'No team'}
        </span>
        <div className="flex-1" />
        {kind === 'blockers' ? <span className="badge-danger">Blocked</span> : kind === 'approvals' ? <span className="badge-warning">Needs your approval</span> : <ResultBadge result={t.verification?.result} />}
      </div>
      <div className="text-sm text-slate-800">
        {t.title} <span className="badge-gray ml-1">{t.type}</span> {t.jiraKey && <span className="badge-info ml-1">{t.jiraKey}</span>}
        {t.unplanned && <span className="text-xs text-violet-600 ml-2">extra</span>}
      </div>
      {claimText(t) && <p className="text-xs text-slate-600">Claimed: {claimText(t)}</p>}
      {kind === 'blockers' && <p className="text-sm text-rose-700">Blocker: {t.blockerReason}</p>}
      {kind !== 'blockers' && kind !== 'approvals' && <CheckList checks={t.verification?.checks} />}
      {t.note && <p className="text-xs text-slate-600 italic">Note: {t.note}</p>}
      {(t.comments || []).map((c, i) => (
        <p key={i} className="text-xs text-slate-600">
          <b>{c.byName}:</b> {c.text}
        </p>
      ))}
      {t.attachment?.key && (
        <button type="button" className="text-xs text-sky-700 underline flex items-center gap-1" onClick={() => openProof(t._id).catch((e) => setError(errText(e)))}>
          <Paperclip size={12} /> {t.attachment.name}
        </button>
      )}

      {kind !== 'blockers' && <input className="input" placeholder={kind === 'approvals' ? 'What needs rework? (needed to ask for rework)' : 'Reason (needed to reject; the employee sees it)'} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />}
      {error && <Notice kind="error">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        {(kind === 'flagged' || kind === 'review') && (
          <>
            <button type="button" className="btn-success text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/review`, { decision: 'approve', note: note || null })}>
              <Check size={14} /> Approve
            </button>
            <button type="button" className="btn-danger text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/review`, { decision: 'reject', note })}>
              <X size={14} /> Reject
            </button>
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/recheck`)}>
              <RotateCw size={14} /> Re-check now
            </button>
          </>
        )}
        {kind === 'approvals' && (
          <>
            <button type="button" className="btn-success text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/lead-approval`, { decision: 'approve', note: note || null })}>
              <Check size={14} /> Approve work
            </button>
            <button type="button" className="btn-ghost text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/lead-approval`, { decision: 'reject', note })}>
              <Wrench size={14} /> Ask for rework
            </button>
          </>
        )}
        {kind === 'blockers' && (
          <button type="button" className="btn-success text-xs px-3 py-1.5" disabled={busy} onClick={() => act(`/ops/team/tasks/${t._id}/blocker`, { action: 'resolve' })}>
            <Check size={14} /> Mark resolved
          </button>
        )}
        <div className="flex-1" />
        <input className="input py-1.5 text-xs w-48" placeholder="Comment" value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} />
        <button
          type="button"
          className="btn-ghost text-xs px-3 py-1.5"
          disabled={busy || !comment.trim()}
          onClick={() => act(`/ops/team/tasks/${t._id}/comment`, { text: comment }).then(() => setComment(''))}
        >
          <MessageSquare size={14} />
        </button>
      </div>
    </div>
  );
};

export default function InboxPage({ leavePath = '/leave-requests' }) {
  const [tab, setTab] = useState('all');
  const { data, error, loading, reload } = useLoad('/ops/team/inbox?kind=all');
  const sections = tab === 'all' ? ['flagged', 'review', 'approvals', 'blockers', 'leave'] : [tab];
  const total = data ? Object.values(data.counts).reduce((a, b) => a + b, 0) : 0;
  const TITLES = { flagged: 'Flagged: proof missing or does not match', review: 'Needs review: partial proof or a tool was down', approvals: 'Waiting for team lead approval', blockers: 'Open blockers', leave: 'Leave requests' };

  return (
    <div className="page-container space-y-4 max-w-4xl">
      <div className="flex items-center gap-3">
        <Inbox className="text-violet-600" />
        <div>
          <h1 className="page-title">Exceptions inbox</h1>
          <p className="page-subtitle">Only what needs a person. Everything else was verified automatically.</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map(([k, label]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'btn-primary text-xs px-3 py-1.5' : 'btn-ghost text-xs px-3 py-1.5'} onClick={() => setTab(k)}>
            {label} {data && <span className="opacity-80">({k === 'all' ? total : data.counts[k]})</span>}
          </button>
        ))}
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data && total === 0 && <Notice kind="success">Nothing to review. Inbox zero.</Notice>}
      {data &&
        sections.map((k) =>
          data[k]?.length ? (
            <section key={k} className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-700">{TITLES[k]}</h2>
              {k === 'leave'
                ? data.leave.map((l) => (
                    <div key={l._id} className="card flex flex-wrap items-center gap-2 text-sm">
                      <b>{l.person?.name}</b>
                      <span className="text-slate-600">
                        {fmtDay(l.startDate)} to {fmtDay(l.endDate)} ({l.totalDays} day{l.totalDays === 1 ? '' : 's'})
                      </span>
                      <div className="flex-1" />
                      <Link to={leavePath} className="btn-ghost text-xs px-3 py-1.5">
                        Open leave requests
                      </Link>
                    </div>
                  ))
                : data[k].map((t) => <TaskCard key={`${k}-${t._id}`} t={t} kind={k} onDone={reload} />)}
            </section>
          ) : null,
        )}
    </div>
  );
}
