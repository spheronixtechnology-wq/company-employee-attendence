// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { Check, Circle, Plus, Trash2 } from 'lucide-react';
import api from '../lib/api';
import { Notice, Spinner, errText, useLoad } from '../ops/opsUi';
import { notify } from './notify';

const fmt = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const ListEditor = ({ items, onSaved, onClose }) => {
  const [rows, setRows] = useState(items.map((i) => ({ ...i })));
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.put('/onboarding/items', { items: rows.map(({ key, label }) => ({ ...(key && { key }), label: label.trim() })) });
      notify.success('List saved.');
      await onSaved();
      onClose();
    } catch (err) {
      notify.error(errText(err));
      setBusy(false);
    }
  };
  return (
    <form className="card space-y-3" onSubmit={save}>
      <h2 className="text-lg font-semibold text-slate-900">Your own steps</h2>
      <p className="text-sm text-slate-600">For every new person. Removing a step also hides who ticked it.</p>
      {rows.map((r, i) => (
        <div key={r.key || `new-${i}`} className="flex gap-2">
          <input className="input flex-1" aria-label={`Step ${i + 1}`} required maxLength={100} value={r.label} onChange={(e) => setRows(rows.map((x, n) => (n === i ? { ...x, label: e.target.value } : x)))} />
          <button type="button" className="btn-ghost !px-3" aria-label={`Remove step ${i + 1}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><Trash2 size={16} /></button>
        </div>
      ))}
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-ghost" disabled={rows.length >= 30} onClick={() => setRows([...rows, { label: '' }])}><Plus size={16} /> Add a step</button>
        <button type="button" className="btn-ghost ml-auto" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={busy}>Save list</button>
      </div>
    </form>
  );
};

const Person = ({ person, onChange, finished }) => {
  const [busy, setBusy] = useState(false);
  const [ticking, setTicking] = useState(null); // shows the new tick at once, while it is being saved
  const change = async (path, body) => {
    setBusy(true);
    try {
      await api.patch(`/onboarding/${person.id}/${path}`, body);
      await onChange();
    } catch (err) {
      notify.error(errText(err));
    } finally {
      setBusy(false);
      setTicking(null);
    }
  };
  const seen = person.steps.filter((s) => !s.byHand);
  const own = person.steps.filter((s) => s.byHand);
  return (
    <li className="card">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[12rem] flex-1">
          <h2 className="font-semibold text-slate-900">{person.name}</h2>
          <p className="text-sm text-slate-600">{[person.designation, person.team, `joined ${fmt(person.joinedDate)}`].filter(Boolean).join(' · ')}</p>
        </div>
        <p className={person.doneCount === person.steps.length ? 'badge-success' : 'badge-gray'}>{person.doneCount} of {person.steps.length} done</p>
        <button type="button" className="btn-ghost" disabled={busy} onClick={() => change('finished', { finished: !finished })}>{finished ? 'Open again' : 'Finish'}</button>
      </div>
      <div className="mt-4 grid gap-6 sm:grid-cols-2">
        <div>
          <h3 className="label">Checked by the app</h3>
          <ul className="space-y-2">
            {seen.map((s) => (
              <li key={s.key} className={`flex items-center gap-2 text-sm ${s.done ? 'text-slate-600' : 'font-medium text-slate-900'}`}>
                {s.done ? <Check size={18} className="shrink-0 text-emerald-700" aria-hidden="true" /> : <Circle size={18} className="shrink-0 text-slate-400" aria-hidden="true" />}
                {s.label}<span className="sr-only">{s.done ? ', done' : ', not done yet'}</span>
              </li>
            ))}
          </ul>
        </div>
        <fieldset disabled={busy || finished}>
          <legend className="label">Tick off yourself</legend>
          {own.length === 0 && <p className="text-sm text-slate-600">No steps yet. Add them with “Edit your steps”.</p>}
          <ul className="space-y-1">
            {own.map((s) => (
              <li key={s.key}>
                <label className="flex min-h-[32px] cursor-pointer items-center gap-2 text-sm text-slate-900">
                  <input type="checkbox" className="h-5 w-5" checked={ticking?.key === s.key ? ticking.done : s.done} onChange={(e) => {
                    const step = { key: s.key, done: e.target.checked };
                    setTicking(step);
                    change('step', step);
                  }} />
                  <span>{s.label}{s.done && s.by && <span className="text-slate-600"> · {s.by}, {fmt(s.at)}</span>}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      </div>
    </li>
  );
};

/** HR: what is done and what is missing for people who joined in the last 90 days. */
export default function OnboardingPage() {
  const [finished, setFinished] = useState(false);
  const [editing, setEditing] = useState(false);
  const { data, error, reload } = useLoad(`/onboarding?finished=${finished}`);
  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[14rem] flex-1">
          <h1 className="text-2xl font-bold text-slate-900">New people</h1>
          <p className="mt-1 text-sm text-slate-600">Everyone who joined in the last 90 days, and what is still missing.</p>
        </div>
        <button type="button" className="btn-ghost" aria-pressed={finished} onClick={() => setFinished(!finished)}>{finished ? 'Show open' : 'Show finished'}</button>
        <button type="button" className="btn-ghost" disabled={!data || editing} onClick={() => setEditing(true)}>Edit your steps</button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {editing && data && <ListEditor items={data.items} onSaved={reload} onClose={() => setEditing(false)} />}
      {!data && !error && <Spinner />}
      {data && data.people.length === 0 && <Notice>{finished ? 'Nobody is finished yet.' : 'No new people right now.'}</Notice>}
      {data && <ul className="space-y-4">{data.people.map((p) => <Person key={p.id} person={p} finished={finished} onChange={reload} />)}</ul>}
    </div>
  );
}
