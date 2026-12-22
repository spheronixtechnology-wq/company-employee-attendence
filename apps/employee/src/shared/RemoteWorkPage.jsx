// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { Briefcase, Home, LogIn, LogOut } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../lib/api';
import { Notice, Spinner, errText, fmtDay, useLoad } from '../ops/opsUi';
import { askFirst, notify } from './notify';

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const NAME = { home: 'Work from home', duty: 'On duty' };
const PILL = { pending: ['bg-amber-50 text-amber-800', 'Waiting'], approved: ['bg-emerald-50 text-emerald-800', 'Approved'], rejected: ['bg-rose-50 text-rose-700', 'Not approved'], cancelled: ['bg-slate-100 text-slate-700', 'Cancelled'] };
const isEmployee = (api.defaults.headers?.['x-portal-role'] || '') === 'employee';

/**
 * On a day with an approval: check in and out without being at the office. Shown on the dashboard
 * and on the page below. It never asks for the location.
 */
export function RemoteToday() {
  const { data, reload } = useLoad('/remote-work/mine');
  const [busy, setBusy] = useState(false);
  if (!data?.today || (data.checkedIn && !data.remoteDay)) return null; // no approval, or already in at the office

  const send = async (path, done) => {
    setBusy(true);
    try {
      await api.post(path, {});
      notify.success(done);
      await reload();
      window.dispatchEvent(new Event('attendance:changed'));
    } catch (err) {
      notify.error(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const checkOut = async () => (await askFirst('Check out for today?', { yes: 'Check out', danger: false })) && send(isEmployee ? '/employee/attendance/check-out' : '/manager/attendance/check-out', 'Checked out. See you tomorrow!');
  const Icon = data.today.kind === 'home' ? Home : Briefcase;
  return (
    <section aria-label="Working elsewhere today" className="mx-auto mt-5 flex w-[min(100%-2rem,76rem)] flex-wrap items-center gap-4 rounded-2xl border border-sky-200 bg-sky-50 px-5 py-4">
      <Icon size={22} className="shrink-0 text-sky-800" aria-hidden="true" />
      <div className="min-w-[14rem] flex-1">
        <p className="font-semibold text-slate-900">{data.today.kind === 'home' ? 'You work from home today' : `You are on duty today: ${data.today.place}`}</p>
        <p className="text-sm text-slate-700">
          {data.checkedOut ? 'You are checked out.' : data.checkedIn ? <>You are checked in.{isEmployee && <> Submit your <Link className="font-semibold underline" to="/daily-log">daily log</Link> before you check out.</>}</> : 'Check in here when you start. Your location is not asked for or saved.'}
        </p>
      </div>
      {!data.checkedIn && <button type="button" className="btn-primary" disabled={busy} onClick={() => send('/remote-work/check-in', 'Checked in. Have a good day!')}><LogIn size={16} aria-hidden="true" /> Check in</button>}
      {data.checkedIn && !data.checkedOut && <button type="button" className="btn-ghost" disabled={busy} onClick={checkOut}><LogOut size={16} aria-hidden="true" /> Check out</button>}
    </section>
  );
}

/** Ask to work from home or on duty, and see the answers. */
export default function RemoteWorkPage() {
  const { data, error, loading, reload } = useLoad('/remote-work/mine');
  const empty = { kind: 'home', startDate: '', endDate: '', place: '', reason: '' };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value, ...(k === 'startDate' && (!f.endDate || f.endDate < e.target.value) && { endDate: e.target.value }) }));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setProblem('');
    try {
      const res = await api.post('/remote-work', { ...form, place: form.kind === 'duty' ? form.place : undefined });
      notify.success(res.data.message);
      setForm(empty);
      await reload();
    } catch (err) {
      setProblem(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const cancel = async (r) => {
    if (!(await askFirst('Cancel this request?', { yes: 'Cancel request', no: 'Keep it' }))) return;
    try {
      notify.success((await api.post(`/remote-work/${r._id}/cancel`)).data.message);
    } catch (err) {
      notify.error(errText(err));
    }
    reload();
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Work from home and on duty</h1>
        <p className="mt-1 text-sm text-slate-600">After your manager approves, you can check in on those days without being at the office.</p>
      </div>
      <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
        <fieldset>
          <legend className="label">What do you ask for?</legend>
          <div className="flex flex-wrap gap-3">
            {Object.entries(NAME).map(([k, label]) => (
              <label key={k} className={`flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl border px-4 text-sm font-medium ${form.kind === k ? 'border-sky-700 bg-sky-50 text-sky-900' : 'border-slate-300 text-slate-700'}`}>
                <input type="radio" name="rw-kind" value={k} checked={form.kind === k} onChange={set('kind')} /> {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="rw-from">First day</label><input id="rw-from" type="date" required min={today()} className="input" value={form.startDate} onChange={set('startDate')} /></div>
          <div><label className="label" htmlFor="rw-to">Last day</label><input id="rw-to" type="date" required min={form.startDate || today()} className="input" value={form.endDate} onChange={set('endDate')} /></div>
        </div>
        {form.kind === 'duty' && <div><label className="label" htmlFor="rw-place">Where will you be?</label><input id="rw-place" required maxLength={120} className="input" value={form.place} onChange={set('place')} /></div>}
        <div><label className="label" htmlFor="rw-reason">Reason</label><textarea id="rw-reason" required maxLength={500} rows={2} className="input" value={form.reason} onChange={set('reason')} /></div>
        {problem && <p role="alert" className="text-sm font-medium text-rose-800">{problem}</p>}
        <button type="submit" className="btn-primary" disabled={busy}>Send to my manager</button>
      </form>

      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <section>
          <h2 className="mb-3 font-semibold text-slate-900">Your requests</h2>
          {data.requests.length === 0 ? <p className="text-sm text-slate-600">You have not asked for anything yet.</p> : (
            <ul className="space-y-3">
              {data.requests.map((r) => (
                <li key={r._id} className="flex items-start justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="text-sm text-slate-700">
                    <p className="font-semibold text-slate-900">{NAME[r.kind]}{r.place && `: ${r.place}`}</p>
                    <p>{fmtDay(r.startDate)}{r.endDate !== r.startDate && ` to ${fmtDay(r.endDate)}`}</p>
                    <p>{r.reason}</p>
                    {r.decisionNote && <p className="mt-1 font-medium text-slate-900">Answer: {r.decisionNote}</p>}
                    {r.canCancel && <button type="button" onClick={() => cancel(r)} className="mt-1 min-h-[36px] font-semibold text-rose-700 underline">Cancel request</button>}
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${PILL[r.status][0]}`}>{PILL[r.status][1]}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
