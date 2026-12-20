// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { Users, BellRing, ChevronDown, ChevronRight, CalendarDays, RefreshCw, HeartHandshake } from 'lucide-react';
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
            <input type="date" className="input py-2" value={day} onChange={(e) => e.target.value && setDay(e.target.value)} />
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
                          ) : r.eod.missing ? (
                            <span className="badge-danger">Missing</span>
                          ) : (
                            <span className="badge-gray">Not yet</span>
                          )}
                        </td>
                        <td className="p-3 text-xs text-slate-600 whitespace-nowrap">
                          {r.tasks.total ? (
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
    </div>
  );
}

const FragmentRow = ({ children }) => <>{children}</>;
