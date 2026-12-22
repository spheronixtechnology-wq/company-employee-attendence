// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useState } from 'react';
import api from '../lib/api';
import { Notice, Spinner, errText, useLoad } from '../ops/opsUi';
import { askFirst, notify } from './notify';

const KINDS = { correction: 'Correction', deletion: 'Removal', question: 'Question' };
const fmt = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const Request = ({ request, onAnswered }) => {
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async (status) => {
    setBusy(true);
    try {
      await api.patch(`/privacy/admin/requests/${request._id}`, { status, answer: answer.trim() });
      notify.success('Answer sent.');
      await onAnswered();
    } catch (err) {
      notify.error(errText(err));
      setBusy(false);
    }
  };
  const id = `answer-${request._id}`;
  return (
    <li className="py-4">
      <p className="text-sm text-slate-600"><strong className="text-slate-900">{request.userId?.name || 'Former employee'}</strong> · {KINDS[request.kind]} · {fmt(request.createdAt)}</p>
      <p className="mt-1 whitespace-pre-line break-words text-slate-900">{request.message}</p>
      {request.status === 'open' ? (
        <div className="mt-3">
          <label className="label" htmlFor={id}>Your answer</label>
          <textarea id={id} className="input" rows={2} maxLength={1000} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          <div className="mt-2 flex flex-wrap gap-3">
            <button type="button" className="btn-primary" disabled={busy || !answer.trim()} onClick={() => send('done')}>Mark as done</button>
            <button type="button" className="btn-ghost" disabled={busy || !answer.trim()} onClick={() => send('declined')}>Not possible</button>
          </div>
        </div>
      ) : (
        <p className="mt-2 whitespace-pre-line break-words rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-800">
          <strong>{request.status === 'done' ? 'Done' : 'Not possible'}</strong> by {request.answeredBy?.name || 'an admin'}, {fmt(request.answeredAt)}: {request.answer}
        </p>
      )}
    </li>
  );
};

/** HR's side: requests from people, how long positions are kept, and who has read the notice. */
export default function PrivacyAdminPage() {
  const { data, error, reload } = useLoad('/privacy/admin');
  const [contact, setContact] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const saved = data?.settings;

  // Only when the saved values change: answering a request loads the page data again, and that must not
  // clear what someone is typing here.
  const savedContact = saved?.contact;
  const savedDays = saved?.locationRetentionDays;
  useEffect(() => setContact(savedContact || ''), [savedContact]);
  useEffect(() => setDays(savedDays ? String(savedDays) : ''), [savedDays]);

  const save = async (e) => {
    e.preventDefault();
    const period = days === '' ? null : Number(days);
    setBusy(true);
    try {
      if (period && period !== saved.locationRetentionDays) {
        const { records, before } = (await api.get(`/privacy/admin/retention-preview?days=${period}`)).data.data;
        const sure = await askFirst(
          `Positions and internet addresses from before ${fmt(before)} will be removed every night, starting tonight.\n\nThat is ${records} attendance record${records === 1 ? '' : 's'} now. Times and hours stay. Removed positions cannot be brought back.`,
          { yes: 'Remove them' }
        );
        if (!sure) return;
      }
      await api.put('/privacy/admin/settings', { contact: contact.trim(), locationRetentionDays: period });
      notify.success('Privacy settings saved.');
      await reload();
    } catch (err) {
      notify.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  if (error) return <Notice kind="error">{error}</Notice>;
  if (!data) return <Spinner />;
  const open = data.requests.filter((r) => r.status === 'open');
  const answered = data.requests.filter((r) => r.status !== 'open');

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Privacy</h1>
        <p className="mt-1 text-sm text-slate-600">{data.notice.read} of {data.notice.people} people have read the current privacy notice.</p>
      </div>

      <section className="card">
        <h2 className="text-lg font-semibold text-slate-900">Requests waiting for an answer</h2>
        {open.length ? <ul className="divide-y divide-slate-200">{open.map((r) => <Request key={r._id} request={r} onAnswered={reload} />)}</ul> : <p className="mt-2 text-sm text-slate-600">None right now.</p>}
        <p className="mt-3 text-sm text-slate-600">Answering here does not change or delete anything. Make the change first, then answer. Keep records that pay or the law requires.</p>
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold text-slate-900">Settings</h2>
        <form className="mt-3 space-y-4" onSubmit={save}>
          <div>
            <label className="label" htmlFor="pa-days">Remove positions and internet addresses after (days)</label>
            <input id="pa-days" type="number" inputMode="numeric" min={30} max={3650} step={1} className="input max-w-[12rem]" value={days} onChange={(e) => setDays(e.target.value)} aria-describedby="pa-days-help" />
            <p id="pa-days-help" className="mt-1 text-sm text-slate-600">From 30 days. Leave empty to keep them. Ask your legal adviser which period fits.</p>
          </div>
          <div>
            <label className="label" htmlFor="pa-contact">Privacy contact shown to people</label>
            <input id="pa-contact" className="input" maxLength={200} placeholder="hr@company.in" value={contact} onChange={(e) => setContact(e.target.value)} />
          </div>
          <button type="submit" className="btn-primary" disabled={busy}>Save</button>
        </form>
      </section>

      {answered.length > 0 && (
        <section className="card">
          <h2 className="text-lg font-semibold text-slate-900">Answered</h2>
          <ul className="divide-y divide-slate-200">{answered.map((r) => <Request key={r._id} request={r} />)}</ul>
        </section>
      )}
    </div>
  );
}
