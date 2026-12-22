// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useState } from 'react';
import api from '../lib/api';
import { errText } from '../ops/opsUi';

/** The text of the notice, as the API gives it. */
export const NoticeText = ({ notice }) => (
  <div className="space-y-4">
    <p className="text-slate-800">{notice.summary}</p>
    {notice.sections.map((s) => (
      <section key={s.title}>
        <h3 className="font-semibold text-slate-900">{s.title}</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-slate-700">{s.points.map((p) => <li key={p}>{p}</li>)}</ul>
      </section>
    ))}
  </div>
);

/**
 * Shows the notice before anything else until the person has read the current version, so it comes
 * before the site asks for a location. If the notice can't be loaded, the person can still work.
 */
export default function PrivacyGate({ children, onSignOut }) {
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    let gone = false;
    api
      .get('/privacy/notice')
      .then((res) => !gone && !res.data.data.readAt && setNotice(res.data.data.notice))
      .catch(() => {})
      .finally(() => !gone && setChecked(true));
    return () => {
      gone = true;
    };
  }, []);

  if (!checked) return null;
  if (!notice) return children;

  const confirm = async () => {
    setBusy(true);
    setError('');
    try {
      await api.post('/privacy/acknowledge', { version: notice.version });
      setNotice(null);
    } catch (err) {
      setError(errText(err));
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-8">
      <div className="card mx-auto max-w-2xl !p-6 sm:!p-8">
        <h1 className="mb-4 text-2xl font-bold text-slate-900">{notice.title}</h1>
        <NoticeText notice={notice} />
        {error && <p role="alert" className="mt-4 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 pt-5">
          <p className="mr-auto text-sm text-slate-600">You can read this again under Privacy.</p>
          <button type="button" className="btn-ghost" onClick={onSignOut} disabled={busy}>Sign out</button>
          <button type="button" className="btn-primary" onClick={confirm} disabled={busy}>I have read this</button>
        </div>
      </div>
    </main>
  );
}
