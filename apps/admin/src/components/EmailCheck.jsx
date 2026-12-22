import { useEffect, useState } from 'react';
import { Loader2, Mail } from 'lucide-react';
import api from '../lib/api';

/** Shows whether the server can send email (password resets, invitations) and sends a test. */
export default function EmailCheck() {
  const [status, setStatus] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get('/admin/email/status').then((r) => setStatus(r.data.data)).catch(() => setStatus({ ok: false, message: 'Could not check email settings.' }));
  }, []);

  const test = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await api.post('/admin/email/test');
      setMsg(r.data.message);
    } catch (err) {
      setMsg(err.response?.data?.message || 'Sending failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <h3 className="font-semibold text-slate-800 flex items-center gap-2"><Mail size={16} /> Email sending</h3>
      <p className={`text-sm ${status?.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
        {status ? status.message : 'Checking…'}
        {status?.from ? ` Sender: ${status.from}` : ''}
      </p>
      <p className="text-xs text-slate-500">Used for "forgot password" links and staff invitations. Set SMTP_* in the server's .env file.</p>
      <button type="button" className="btn-ghost" onClick={test} disabled={busy}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />} Send me a test email
      </button>
      {msg && <p className="text-sm text-slate-700">{msg}</p>}
    </div>
  );
}
