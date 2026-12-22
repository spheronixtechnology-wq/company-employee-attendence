// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Loader2, Mail, MailCheck } from 'lucide-react';
import api from '../lib/api';

/** "Forgot password?" — emails a one-time reset link. The answer never says whether the email exists. */
export default function ForgotPasswordPage({ portalName = 'Portal', logo = null }) {
  const [email, setEmail] = useState('');
  const [state, setState] = useState({ loading: false, done: false, error: '' });

  const submit = async (e) => {
    e.preventDefault();
    setState({ loading: true, done: false, error: '' });
    try {
      await api.post('/auth/forgot-password', { email: email.trim() });
      setState({ loading: false, done: true, error: '' });
    } catch (err) {
      setState({ loading: false, done: false, error: err.response?.data?.message || 'Could not send the email. Please try again.' });
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          {logo && <img src={logo} alt="" className="h-14 w-auto mx-auto mb-4 object-contain" />}
          <h1 className="text-2xl font-bold text-slate-900">Forgot your password?</h1>
          <p className="text-slate-600 mt-1 text-sm">{portalName}</p>
        </div>
        <div className="card bg-white border border-slate-200 shadow-xl p-8">
          {state.done ? (
            <div className="text-center space-y-4">
              <MailCheck className="mx-auto text-emerald-500" size={44} />
              <p className="text-slate-700 text-sm">
                If an account exists for <b>{email}</b>, we have emailed a link to choose a new password. It works once and
                expires in 30 minutes. Check your spam folder too.
              </p>
              <Link to="/login" className="btn-primary w-full justify-center">Back to sign in</Link>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-5">
              <p className="text-sm text-slate-600">Enter the email you sign in with. We'll send you a link to set a new password.</p>
              {state.error && <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-rose-700 text-sm">{state.error}</div>}
              <div>
                <label htmlFor="forgot-email" className="label">Email address</label>
                <input id="forgot-email" type="email" required autoComplete="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <button type="submit" disabled={state.loading} className="btn-primary btn-lg w-full">
                {state.loading ? <Loader2 size={18} className="animate-spin" /> : <Mail size={18} />}
                {state.loading ? 'Sending…' : 'Email me a reset link'}
              </button>
              <Link to="/login" className="flex items-center justify-center gap-1 text-sm text-slate-500 hover:text-slate-800">
                <ArrowLeft size={14} /> Back to sign in
              </Link>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
