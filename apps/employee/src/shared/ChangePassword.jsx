// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import api from '../lib/api';
import { passwordProblem } from './passwordRule';

const EMPTY = { current: '', next: '', again: '' };

/** Change your own password. Used on the profile pages and on the first-login screen below. */
export default function ChangePassword({ title = 'Change password' }) {
  const { user, setUser } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  const weak = form.next ? passwordProblem(form.next) : null;
  const different = form.again && form.next !== form.again;
  const ready = form.current && form.next && form.again && !weak && !different;

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const res = await api.post('/auth/change-password', { currentPassword: form.current, newPassword: form.next });
      setForm(EMPTY);
      setMessage({ ok: true, text: res.data.message });
      setUser({ ...user, forcePasswordChange: false });
    } catch (err) {
      setMessage({ ok: false, text: err.response?.data?.message || 'Could not change the password.' });
    } finally {
      setBusy(false);
    }
  };

  const field = (name, label, autoComplete, hint) => (
    <div>
      <label htmlFor={`password-${name}`} className="label">
        {label}
      </label>
      <input
        id={`password-${name}`}
        type="password"
        required
        autoComplete={autoComplete}
        value={form[name]}
        onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        className="input"
      />
      {hint && <p className="text-xs text-amber-700 mt-1">{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={submit} className="card bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
          <KeyRound size={15} /> {title}
        </h2>
        <p className="text-sm text-slate-600 mt-1">You stay signed in here and are signed out on every other device.</p>
      </div>
      {message && (
        <div role="status" className={`rounded-xl border px-4 py-3 text-sm ${message.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-700'}`}>
          {message.text}
        </div>
      )}
      {field('current', 'Current password', 'current-password')}
      {field('next', 'New password', 'new-password', weak)}
      {field('again', 'New password again', 'new-password', different ? 'The two passwords are different.' : null)}
      <button type="submit" disabled={busy || !ready} className="btn-primary disabled:opacity-50">
        {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />} Change password
      </button>
    </form>
  );
}

/** Shows the page only once a temporary password has been replaced. */
export function RequireOwnPassword({ children }) {
  const { user, logout } = useAuth();
  if (!user?.forcePasswordChange) return children;
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md space-y-4">
        <p className="text-sm text-slate-700 text-center">You signed in with a temporary password. Choose your own to continue.</p>
        <ChangePassword title="Choose your password" />
        <button type="button" onClick={logout} className="text-sm text-slate-600 hover:text-slate-900 block mx-auto">
          Sign out
        </button>
      </div>
    </div>
  );
}
