// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { Archive, Send } from 'lucide-react';
import api from '../lib/api';
import { Notice, Spinner, errText, fmtDay, useLoad } from '../ops/opsUi';
import { askFirst, notify } from './notify';

const STATE = { showing: ['bg-emerald-50 text-emerald-800', 'Showing'], planned: ['bg-sky-50 text-sky-800', 'Planned'], ended: ['bg-slate-100 text-slate-700', 'Ended'], archived: ['bg-slate-100 text-slate-700', 'Archived'] };
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

const People = ({ id, mustConfirm }) => {
  const { data, error, loading } = useLoad(`/announcements/${id}/people`);
  if (error) return <Notice kind="error">{error}</Notice>;
  if (loading && !data) return <Spinner />;
  const done = mustConfirm ? 'confirmedAt' : 'readAt';
  const list = [...data.people].sort((a, b) => Boolean(a[done]) - Boolean(b[done]));
  return (
    <ul className="mt-3 grid gap-x-8 gap-y-1 border-t border-slate-200 pt-3 text-sm sm:grid-cols-2">
      {list.map((p) => <li key={p.id} className="flex justify-between gap-3"><span className="text-slate-900">{p.name}</span><span className={p[done] ? 'text-emerald-800' : 'text-slate-600'}>{p.confirmedAt ? `Confirmed ${fmtDay(p.confirmedAt)}` : p.readAt ? `Read ${fmtDay(p.readAt)}` : 'Not opened'}</span></li>)}
    </ul>
  );
};

/** Write a message to everyone or some teams, and see who has read or confirmed it. For admins. */
export default function AnnouncementsAdminPage() {
  const { data, error, loading, reload } = useLoad('/announcements/all');
  const teams = useLoad('/admin/teams');
  const empty = { title: '', body: '', teams: [], mustConfirm: false, from: today(), to: '' };
  const [form, setForm] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [open, setOpen] = useState(null);
  const teamList = teams.data?.teams || [];
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const publish = async (e) => {
    e.preventDefault();
    const who = form.teams.length ? teamList.filter((t) => form.teams.includes(t._id)).map((t) => t.name).join(', ') : 'everyone';
    if (!(await askFirst(`Publish "${form.title}" for ${who}? The text cannot be changed afterwards.`, { yes: 'Publish', danger: false }))) return;
    setBusy(true);
    setProblem('');
    try {
      const res = await api.post('/announcements', { ...form, to: form.to || null });
      notify.success(res.data.message);
      setForm(empty);
      await reload();
    } catch (err) {
      setProblem(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const archive = async (a) => {
    if (!(await askFirst(`Archive "${a.title}"? Nobody sees it any more. Who confirmed it stays saved.`, { yes: 'Archive' }))) return;
    try {
      notify.success((await api.post(`/announcements/${a._id}/archive`)).data.message);
    } catch (err) {
      notify.error(errText(err));
    }
    reload();
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Announcements</h1>
        <p className="mt-1 text-sm text-slate-600">Employees and managers see them on their website and get a notification.</p>
      </div>
      <form onSubmit={publish} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
        <div><label className="label" htmlFor="an-title">Title</label><input id="an-title" required maxLength={100} className="input" value={form.title} onChange={(e) => set('title', e.target.value)} /></div>
        <div><label className="label" htmlFor="an-body">Text</label><textarea id="an-body" required maxLength={5000} rows={5} className="input" value={form.body} onChange={(e) => set('body', e.target.value)} /></div>
        {teamList.length > 0 && (
          <fieldset>
            <legend className="label">For</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-1">
              <label className="flex min-h-[40px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={!form.teams.length} onChange={() => set('teams', [])} /> Everyone</label>
              {teamList.map((t) => <label key={t._id} className="flex min-h-[40px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5" checked={form.teams.includes(t._id)} onChange={(e) => set('teams', e.target.checked ? [...form.teams, t._id] : form.teams.filter((x) => x !== t._id))} /> {t.name}</label>)}
            </div>
          </fieldset>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label" htmlFor="an-from">Shows from</label><input id="an-from" type="date" required min={today()} className="input" value={form.from} onChange={(e) => set('from', e.target.value)} /></div>
          <div><label className="label" htmlFor="an-to">Until (empty: until you archive it)</label><input id="an-to" type="date" min={form.from} className="input" value={form.to} onChange={(e) => set('to', e.target.value)} /></div>
        </div>
        <label className="flex min-h-[40px] items-center gap-2 text-sm text-slate-800"><input type="checkbox" className="h-5 w-5" checked={form.mustConfirm} onChange={(e) => set('mustConfirm', e.target.checked)} /> People must press “I have read this and agree”, for example for a new policy</label>
        {problem && <p role="alert" className="text-sm font-medium text-rose-800">{problem}</p>}
        <button type="submit" className="btn-primary" disabled={busy}><Send size={16} aria-hidden="true" /> Publish</button>
      </form>

      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <section>
          <h2 className="mb-3 font-semibold text-slate-900">Published</h2>
          {data.items.length === 0 && <p className="text-sm text-slate-600">Nothing yet.</p>}
          <ul className="space-y-3">
            {data.items.map((a) => (
              <li key={a._id} className="rounded-2xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{a.title}</p>
                    <p className="text-sm text-slate-600">{fmtDay(a.from)}{a.to && ` to ${fmtDay(a.to)}`} · {a.teams.length ? a.teams.map((t) => t.name).join(', ') : 'Everyone'}</p>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATE[a.state][0]}`}>{STATE[a.state][1]}</span>
                </div>
                <p className="mt-2 whitespace-pre-line break-words text-sm text-slate-800">{a.body}</p>
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                  <button type="button" aria-expanded={open === a._id} className="min-h-[40px] font-semibold text-sky-800 underline" onClick={() => setOpen(open === a._id ? null : a._id)}>{a.mustConfirm ? `${a.confirmed} of ${a.people} confirmed` : `${a.read} of ${a.people} read it`}</button>
                  {a.state !== 'archived' && <button type="button" className="btn-ghost !py-2" onClick={() => archive(a)}><Archive size={15} aria-hidden="true" /> Archive</button>}
                </div>
                {open === a._id && <People id={a._id} mustConfirm={a.mustConfirm} />}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
