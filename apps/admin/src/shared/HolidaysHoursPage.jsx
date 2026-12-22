// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useState } from 'react';
import { CalendarDays, Clock, Download, Loader2, Plus, Save, Trash2, Users } from 'lucide-react';
import { askFirst } from './notify';
import api from '../lib/api';
import { Notice, Spinner, errText, useLoad, fmtDay } from '../ops/opsUi';

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const KINDS = [
  { key: 'festival', label: 'Festival' },
  { key: 'national', label: 'National' },
  { key: 'regional', label: 'Regional' },
  { key: 'company', label: 'Company' },
];
const fmtDate = (d) => new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

const DayPicker = ({ value, onChange, disabled }) => (
  <div className="flex flex-wrap gap-2">
    {DAYS.map((d, i) => {
      const on = value.includes(i);
      return (
        <button
          key={d}
          type="button"
          disabled={disabled}
          onClick={() => onChange(on ? value.filter((x) => x !== i) : [...value, i].sort())}
          className={`px-3 py-1.5 rounded-lg text-sm border ${on ? 'bg-sky-700 text-white border-sky-700' : 'bg-white text-slate-600 border-slate-200'} disabled:opacity-60`}
        >
          {d}
        </button>
      );
    })}
  </div>
);

function HolidaysTab() {
  const [year, setYear] = useState(new Date().getFullYear() + (new Date().getMonth() === 11 ? 1 : 0));
  const { data, error, loading, reload } = useLoad(`/calendar/holidays?year=${year}`, [year]);
  const [form, setForm] = useState({ date: '', name: '', kind: 'festival' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn, ok) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ kind: 'success', text: res?.data?.message || ok });
      await reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  const canEdit = data?.canEdit;
  const hasCatalog = data?.catalogYears?.includes(year);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="label mb-0" htmlFor="hol-year">Year</label>
        <select id="hol-year" className="input w-32" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {[-1, 0, 1, 2].map((d) => {
            const y = new Date().getFullYear() + d;
            return <option key={y} value={y}>{y}</option>;
          })}
        </select>
        {canEdit && hasCatalog && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => act(() => api.post('/calendar/holidays/import', { year }), 'Imported')}>
            <Download size={16} /> Add the national list for {year}
          </button>
        )}
      </div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {!canEdit && data && <Notice>You can see the holidays. Only an admin, or a manager given the "Holidays & hours" permission, can change them.</Notice>}

      {canEdit && (
        <form
          className="grid sm:grid-cols-[150px_1fr_140px_auto] gap-3 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => api.post('/calendar/holidays', form), 'Added').then(() => setForm({ date: '', name: '', kind: form.kind }));
          }}
        >
          <div>
            <label className="label" htmlFor="hol-date">Date</label>
            <input id="hol-date" type="date" required className="input" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="hol-name">Name</label>
            <input id="hol-name" required maxLength={80} placeholder="e.g. Ugadi" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="hol-kind">Kind</label>
            <select id="hol-kind" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
              {KINDS.map((k) => <option key={k.key} value={k.key}>{k.label}</option>)}
            </select>
          </div>
          <button type="submit" className="btn-primary" disabled={busy}><Plus size={16} /> Add</button>
        </form>
      )}

      {loading ? (
        <Spinner />
      ) : (
        <div className="border border-slate-200 rounded-2xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-left">
              <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Holiday</th><th className="px-4 py-2">Kind</th><th className="px-4 py-2" /></tr>
            </thead>
            <tbody>
              {(data?.holidays || []).length === 0 && (
                <tr><td colSpan={4} className="px-4 py-6 text-center text-slate-500">No holidays for {year} yet. Staff will be marked absent on festival days until you add them.</td></tr>
              )}
              {(data?.holidays || []).map((h) => (
                <tr key={h.date} className="border-t border-slate-100">
                  <td className="px-4 py-2 whitespace-nowrap">{fmtDate(h.date)}</td>
                  <td className="px-4 py-2">{h.name}{h.builtIn && <span className="text-xs text-slate-400"> · always on</span>}</td>
                  <td className="px-4 py-2 capitalize">{h.kind}</td>
                  <td className="px-4 py-2 text-right">
                    {canEdit && h._id && (
                      <button
                        type="button"
                        className="text-rose-600 hover:text-rose-800 p-1"
                        aria-label={`Remove ${h.name}`}
                        disabled={busy}
                        onClick={async () => (await askFirst(`Remove ${h.name} (${fmtDay(h.date)})? Staff will be expected at work that day.`, { yes: 'Remove' })) && act(() => api.delete(`/calendar/holidays/${h._id}`), 'Removed')}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** 22:00 to 06:00 is a night shift; for an office it is usually a typing mistake. */
const endsNextDay = (start, end) => Boolean(start && end && end <= start);
const HoursHint = ({ start, end }) => {
  const nextDay = endsNextDay(start, end);
  if (!nextDay && !(end > '18:30')) return null;
  return (
    <p role="status" className="text-sm text-amber-900">
      {nextDay && `Ends the next day, at ${end}. Right for a night shift only. `}The app still checks everyone out at 6:30 pm, so work after that is not counted yet, except as overtime.
    </p>
  );
};

function HoursTab() {
  const { data, error, loading, reload } = useLoad('/calendar/hours');
  const [hours, setHours] = useState(null);
  const [shiftForm, setShiftForm] = useState({ name: '', startTime: '09:30', endTime: '18:30', lateGraceMinutes: 10, workingDays: [1, 2, 3, 4, 5] });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  // Only when the saved hours change, so adding a shift does not clear hours that are not saved yet.
  const savedHours = data?.hours && JSON.stringify(data.hours);
  useEffect(() => {
    if (!savedHours) return;
    const saved = JSON.parse(savedHours);
    setHours({ ...saved, startTime: saved.startTime || '', endTime: saved.endTime || '' });
  }, [savedHours]);

  const act = async (fn) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ kind: 'success', text: res?.data?.message || 'Saved' });
      await reload();
      return true;
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (loading && !data) return <Spinner />;
  if (error) return <Notice kind="error">{error}</Notice>;
  if (!hours) return null;
  const canEdit = data.canEdit;
  const shiftName = (id) => data.shifts.find((s) => s._id === id)?.name;

  return (
    <div className="space-y-8">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <section className="space-y-4">
        <h3 className="font-semibold text-slate-800 flex items-center gap-2"><Clock size={18} /> Company office hours</h3>
        <p className="text-sm text-slate-500">Used for everyone whose team has no shift of its own.</p>
        <div className="grid sm:grid-cols-3 gap-4 max-w-2xl">
          <div>
            <label className="label" htmlFor="oh-start">Start time</label>
            <input id="oh-start" type="time" className="input" disabled={!canEdit} value={hours.startTime} onChange={(e) => setHours({ ...hours, startTime: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="oh-end">End time</label>
            <input id="oh-end" type="time" className="input" disabled={!canEdit} value={hours.endTime} onChange={(e) => setHours({ ...hours, endTime: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="oh-grace">Late after (minutes)</label>
            <input id="oh-grace" type="number" min={0} max={120} className="input" disabled={!canEdit} value={hours.lateGraceMinutes} onChange={(e) => setHours({ ...hours, lateGraceMinutes: e.target.value })} />
          </div>
        </div>
        <HoursHint start={hours.startTime} end={hours.endTime} />
        <div>
          <span className="label">Working days</span>
          <DayPicker value={hours.workingDays} disabled={!canEdit} onChange={(workingDays) => setHours({ ...hours, workingDays })} />
        </div>
        {canEdit && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy || hours.workingDays.length === 0}
            onClick={async () => (!endsNextDay(hours.startTime, hours.endTime) || (await askFirst(`The office would open at ${hours.startTime} and close at ${hours.endTime} the next day. Is that right?`, { yes: 'Yes, save', danger: false }))) && act(() => api.put('/calendar/hours', { startTime: hours.startTime || null, endTime: hours.endTime || null, lateGraceMinutes: Number(hours.lateGraceMinutes) || 0, workingDays: hours.workingDays }))}
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save office hours
          </button>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="font-semibold text-slate-800 flex items-center gap-2"><CalendarDays size={18} /> Shifts</h3>
        <p className="text-sm text-slate-500">For teams with different hours or a different week, e.g. a support night shift or a Monday-to-Saturday sales team.</p>
        {data.shifts.length > 0 && (
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 text-left">
                <tr><th className="px-4 py-2">Shift</th><th className="px-4 py-2">Hours</th><th className="px-4 py-2">Days</th><th className="px-4 py-2" /></tr>
              </thead>
              <tbody>
                {data.shifts.map((s) => (
                  <tr key={s._id} className="border-t border-slate-100">
                    <td className="px-4 py-2 font-medium">{s.name}</td>
                    <td className="px-4 py-2">{s.startTime}–{s.endTime} <span className="text-slate-400">(late after {s.lateGraceMinutes} min)</span></td>
                    <td className="px-4 py-2">{s.workingDays.map((d) => DAYS[d]).join(', ')}</td>
                    <td className="px-4 py-2 text-right">
                      {canEdit && (
                        <button type="button" className="text-rose-600 p-1" aria-label={`Delete ${s.name}`} disabled={busy} onClick={async () => (await askFirst(`Delete shift "${s.name}"?`, { yes: 'Delete' })) && act(() => api.delete(`/calendar/shifts/${s._id}`))}>
                          <Trash2 size={16} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canEdit && (
          <form
            className="space-y-3 border border-dashed border-slate-300 rounded-2xl p-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => api.post('/calendar/shifts', { ...shiftForm, lateGraceMinutes: Number(shiftForm.lateGraceMinutes) || 0 }))) setShiftForm({ ...shiftForm, name: '' });
            }}
          >
            <div className="grid sm:grid-cols-4 gap-3">
              <div className="sm:col-span-1">
                <label className="label" htmlFor="sh-name">New shift name</label>
                <input id="sh-name" required maxLength={60} className="input" value={shiftForm.name} onChange={(e) => setShiftForm({ ...shiftForm, name: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="sh-start">Start</label>
                <input id="sh-start" type="time" required className="input" value={shiftForm.startTime} onChange={(e) => setShiftForm({ ...shiftForm, startTime: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="sh-end">End</label>
                <input id="sh-end" type="time" required className="input" value={shiftForm.endTime} onChange={(e) => setShiftForm({ ...shiftForm, endTime: e.target.value })} />
              </div>
              <div>
                <label className="label" htmlFor="sh-grace">Late after (min)</label>
                <input id="sh-grace" type="number" min={0} max={120} className="input" value={shiftForm.lateGraceMinutes} onChange={(e) => setShiftForm({ ...shiftForm, lateGraceMinutes: e.target.value })} />
              </div>
            </div>
            <HoursHint start={shiftForm.startTime} end={shiftForm.endTime} />
            <DayPicker value={shiftForm.workingDays} onChange={(workingDays) => setShiftForm({ ...shiftForm, workingDays })} />
            <button type="submit" className="btn-primary" disabled={busy || shiftForm.workingDays.length === 0}><Plus size={16} /> Add shift</button>
          </form>
        )}
      </section>

      <section className="space-y-4">
        <h3 className="font-semibold text-slate-800 flex items-center gap-2"><Users size={18} /> Which hours each team uses</h3>
        <div className="border border-slate-200 rounded-2xl divide-y divide-slate-100">
          {data.teams.map((t) => (
            <div key={t._id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
              <span className="font-medium">{t.name}</span>
              <select
                aria-label={`Hours for ${t.name}`}
                className="input w-56"
                disabled={!canEdit || busy}
                value={t.shiftId || ''}
                onChange={(e) => act(() => api.put(`/calendar/teams/${t._id}/shift`, { shiftId: e.target.value || null }))}
              >
                <option value="">Company office hours</option>
                {data.shifts.filter((s) => s.isActive).map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
              </select>
              {!canEdit && <span className="text-slate-400">{shiftName(t.shiftId) || 'Company office hours'}</span>}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Which days a leave takes from the balance, and how far back it may be asked for. */
function LeaveCounting({ rules, canEdit, busy, save }) {
  const [past, setPast] = useState(rules.maxPastDays);
  return (
    <div className="space-y-3 rounded-2xl border border-slate-200 p-4 text-sm text-slate-800">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 h-5 w-5" disabled={!canEdit || busy} checked={rules.countsDaysOff} onChange={(e) => save({ countsDaysOff: e.target.checked })} />
        <span>Weekends and holidays inside a leave also count as leave days<span className="block text-slate-600">Off: only working days are taken from the balance, the same way payroll counts. Applies to new requests.</span></span>
      </label>
      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); save({ maxPastDays: Number(past) }); }}>
        <label htmlFor="lr-past">Leave can be asked for up to</label>
        <input id="lr-past" type="number" min={0} max={365} required className="input !w-20 !py-2" disabled={!canEdit} value={past} onChange={(e) => setPast(e.target.value)} />
        <span>days back</span>
        {canEdit && String(past) !== String(rules.maxPastDays) && <button type="submit" className="btn-primary !py-2" disabled={busy}><Save size={14} /> Save</button>}
      </form>
    </div>
  );
}

function LeaveRulesTab() {
  const types = useLoad('/leave-rules/types');
  const isAdmin = (api.defaults.headers?.['x-portal-role'] || '') === 'admin';
  const people = useLoad(isAdmin ? '/admin/employees' : '/manager/team/members');
  const grants = useLoad('/leave-rules/comp-off');
  const [edits, setEdits] = useState({});
  const [comp, setComp] = useState({ userId: '', workedDate: '', days: 1, note: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);

  const act = async (fn, after) => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await fn();
      setMsg({ kind: 'success', text: res?.data?.message || 'Saved' });
      await after?.();
      return true;
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (types.loading && !types.data) return <Spinner />;
  if (types.error) return <Notice kind="error">{types.error}</Notice>;
  const list = types.data?.types || [];
  const canEdit = types.data?.canEdit;
  const hasCompOff = list.some((t) => t.isCompOff && t.isActive);
  const personList = people.data?.employees || people.data?.members || [];
  const val = (t, k) => (edits[t._id]?.[k] !== undefined ? edits[t._id][k] : t[k]);
  const set = (t, k, v) => setEdits({ ...edits, [t._id]: { ...edits[t._id], [k]: v } });

  return (
    <div className="space-y-8">
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <section className="space-y-3">
        <h3 className="font-semibold text-slate-800">Leave types and rules</h3>
        <p className="text-sm text-slate-500">
          Monthly accrual gives 1/12 of the yearly days on the 1st of each month. Carry-forward moves unused days into next year, up to the limit.
          Unpaid leave counts as loss of pay in the payroll export.
        </p>
        <div className="border border-slate-200 rounded-2xl overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-left">
              <tr>
                <th className="px-3 py-2">Type</th><th className="px-3 py-2">Days / year</th><th className="px-3 py-2">Given</th>
                <th className="px-3 py-2">Carry forward (max)</th><th className="px-3 py-2">Paid</th><th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t._id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium">{t.name} <span className="text-slate-400">{t.code}</span>{t.isCompOff && <span className="badge ml-1">comp-off</span>}</td>
                  <td className="px-3 py-2">
                    {t.isCompOff ? <span className="text-slate-400">earned</span> : (
                      <input aria-label={`${t.name} days per year`} type="number" min={0} max={365} className="input w-20" disabled={!canEdit} value={val(t, 'annualQuota')} onChange={(e) => set(t, 'annualQuota', e.target.value)} />
                    )}
                  </td>
                  <td className="px-3 py-2">
                    {t.isCompOff ? (
                      <span className="text-slate-500">valid <input aria-label="Comp-off valid days" type="number" min={0} className="input w-16 inline-block" disabled={!canEdit} value={val(t, 'compOffValidDays')} onChange={(e) => set(t, 'compOffValidDays', e.target.value)} /> days</span>
                    ) : (
                      <select aria-label={`${t.name} accrual`} className="input w-32" disabled={!canEdit} value={val(t, 'accrual') || 'yearly'} onChange={(e) => set(t, 'accrual', e.target.value)}>
                        <option value="yearly">All on 1 Jan</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <input aria-label={`${t.name} carry forward`} type="number" min={0} max={365} className="input w-20" disabled={!canEdit || t.isCompOff} value={val(t, 'carryForwardMax') || 0} onChange={(e) => set(t, 'carryForwardMax', e.target.value)} />
                  </td>
                  <td className="px-3 py-2">
                    <input aria-label={`${t.name} is paid`} type="checkbox" disabled={!canEdit} checked={val(t, 'isPaid') ?? t.paid} onChange={(e) => set(t, 'isPaid', e.target.checked)} />
                  </td>
                  <td className="px-3 py-2 text-right">
                    {canEdit && edits[t._id] && (
                      <button type="button" className="btn-primary" disabled={busy} onClick={() => act(() => api.patch(`/leave-rules/types/${t._id}`, edits[t._id]), async () => { setEdits({ ...edits, [t._id]: undefined }); await types.reload(); })}>
                        <Save size={14} /> Save
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {types.data?.rules && <LeaveCounting rules={types.data.rules} canEdit={canEdit} busy={busy} save={(changes) => act(() => api.put('/leave-rules/rules', changes), types.reload)} />}
        {canEdit && !hasCompOff && (
          <button type="button" className="btn-ghost" disabled={busy} onClick={() => act(() => api.post('/leave-rules/types', { name: 'Comp-off', code: 'CO', isCompOff: true, isPaid: true, compOffValidDays: 90 }), types.reload)}>
            <Plus size={16} /> Turn on comp-off
          </button>
        )}
      </section>

      {hasCompOff && (
        <section className="space-y-3">
          <h3 className="font-semibold text-slate-800">Give a comp-off</h3>
          <p className="text-sm text-slate-500">For someone who checked in on a holiday or their weekly off. They can then apply for it like any leave.</p>
          <form
            className="grid sm:grid-cols-[1fr_160px_110px_1fr_auto] gap-3 items-end"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => api.post('/leave-rules/comp-off', { ...comp, days: Number(comp.days) }), grants.reload)) setComp({ userId: '', workedDate: '', days: 1, note: '' });
            }}
          >
            <div>
              <label className="label" htmlFor="co-person">Person</label>
              <select id="co-person" required className="input" value={comp.userId} onChange={(e) => setComp({ ...comp, userId: e.target.value })}>
                <option value="">Choose…</option>
                {personList.map((p) => <option key={p._id || p.id} value={p._id || p.id}>{p.name}</option>)}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="co-date">Day worked</label>
              <input id="co-date" type="date" required className="input" value={comp.workedDate} onChange={(e) => setComp({ ...comp, workedDate: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="co-days">Days</label>
              <select id="co-days" className="input" value={comp.days} onChange={(e) => setComp({ ...comp, days: e.target.value })}>
                <option value={1}>1</option>
                <option value={0.5}>½</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="co-note">Note</label>
              <input id="co-note" maxLength={300} className="input" value={comp.note} onChange={(e) => setComp({ ...comp, note: e.target.value })} />
            </div>
            <button type="submit" className="btn-primary" disabled={busy}><Plus size={16} /> Give</button>
          </form>
          {(grants.data?.grants || []).length > 0 && (
            <ul className="text-sm divide-y divide-slate-100 border border-slate-200 rounded-2xl">
              {grants.data.grants.slice(0, 20).map((g) => (
                <li key={g._id} className="px-4 py-2 flex justify-between gap-3">
                  <span>{g.userId?.name} · worked {fmtDay(g.workedDate)} · {g.days} day</span>
                  <span className="text-slate-400">{g.expired ? 'expired' : g.expiresOn ? `use by ${g.expiresOn}` : 'no expiry'}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}

/** Holidays, office hours and shifts. Admin website, and manager website (view; edit with permission). */
export default function HolidaysHoursPage() {
  const [tab, setTab] = useState('holidays');
  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Holidays &amp; hours</h1>
        <p className="text-sm text-slate-500">Nobody is marked absent on a holiday or on a day their hours say is off.</p>
      </div>
      <div className="flex gap-2 border-b border-slate-200">
        {[['holidays', 'Holidays'], ['hours', 'Office hours & shifts'], ['leave', 'Leave rules']].map(([k, label]) => (
          <button key={k} type="button" onClick={() => setTab(k)} className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${tab === k ? 'border-sky-600 text-sky-700' : 'border-transparent text-slate-500'}`}>
            {label}
          </button>
        ))}
      </div>
      <div className="card bg-white border border-slate-200 p-5">
        {tab === 'holidays' && <HolidaysTab />}
        {tab === 'hours' && <HoursTab />}
        {tab === 'leave' && <LeaveRulesTab />}
      </div>
    </div>
  );
}
