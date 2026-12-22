// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { Download, Send } from 'lucide-react';
import api from '../lib/api';
import { Notice, Spinner, download, errText, useLoad } from '../ops/opsUi';
import { notify } from './notify';
import { NoticeText } from './PrivacyNotice';

const KINDS = { correction: 'Something about me is wrong', deletion: 'Remove some of my data', question: 'I have a question' };
const STATUS = { open: ['badge-warning', 'Waiting for HR'], done: ['badge-success', 'Done'], declined: ['badge-gray', 'Not possible'] };
const fmt = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** A person's own page: the notice, their data, and their requests to HR. */
export default function PrivacyPage() {
  const notice = useLoad('/privacy/notice');
  const requests = useLoad('/privacy/requests');
  const [kind, setKind] = useState('correction');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const act = async (fn, done) => {
    setBusy(true);
    try {
      await fn();
      if (done) notify.success(done);
    } catch (err) {
      notify.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  const send = (e) => {
    e.preventDefault();
    act(async () => {
      await api.post('/privacy/requests', { kind, message: message.trim() });
      setMessage('');
      await requests.reload();
    }, 'Your request was sent to HR.');
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-6">
      <h1 className="text-2xl font-bold text-slate-900">Privacy</h1>

      <section className="card">
        <h2 className="text-lg font-semibold text-slate-900">Your data</h2>
        <p className="mb-4 mt-1 text-sm text-slate-600">Download what the app holds about you: profile, attendance, leave, overtime, daily logs and devices. The file contains personal details, so keep it safe.</p>
        <button type="button" className="btn-primary" disabled={busy} onClick={() => act(() => download('/privacy/my-data', 'my-attendance-data.json'))}>
          <Download size={16} /> Download my data
        </button>
      </section>

      <section className="card">
        <h2 className="text-lg font-semibold text-slate-900">Ask HR</h2>
        <form className="mt-3 space-y-3" onSubmit={send}>
          <div>
            <label className="label" htmlFor="pv-kind">What is it about?</label>
            <select id="pv-kind" className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(KINDS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pv-message">Details</label>
            <textarea id="pv-message" className="input" rows={3} required maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
            {kind === 'deletion' && <p className="mt-1 text-sm text-slate-600">HR checks each request. Records needed for pay or by law may have to stay.</p>}
          </div>
          <button type="submit" className="btn-primary" disabled={busy || !message.trim()}><Send size={16} /> Send to HR</button>
        </form>

        {requests.error && <div className="mt-4"><Notice kind="error">{requests.error}</Notice></div>}
        {requests.data?.requests.length > 0 && (
          <ul className="mt-5 divide-y divide-slate-200 border-t border-slate-200">
            {requests.data.requests.map((r) => (
              <li key={r._id} className="py-3 text-sm">
                <p className="flex flex-wrap items-center gap-2 text-slate-600"><span className={STATUS[r.status][0]}>{STATUS[r.status][1]}</span> {KINDS[r.kind]} · {fmt(r.createdAt)}</p>
                <p className="mt-1 whitespace-pre-line break-words text-slate-900">{r.message}</p>
                {r.answer && <p className="mt-2 whitespace-pre-line break-words rounded-lg bg-slate-50 px-3 py-2 text-slate-800"><strong>HR:</strong> {r.answer}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card">
        {notice.loading && <Spinner />}
        {notice.error && <Notice kind="error">{notice.error}</Notice>}
        {notice.data && (
          <>
            <h2 className="mb-3 text-lg font-semibold text-slate-900">{notice.data.notice.title}</h2>
            <NoticeText notice={notice.data.notice} />
          </>
        )}
      </section>
    </div>
  );
}
