// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, KeyRound, Loader2, XCircle } from 'lucide-react';
import api from '../lib/api';
import { passwordProblem } from './passwordRule';

/** Opened from the email link: /reset-password?token=...  (invitations add &invite=1). */
export default function ResetPasswordPage({ portalName = 'Portal', logo = null }) {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [check, setCheck] = useState({ loading: true, valid: false, purpose: 'reset', name: '' });
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [show, setShow] = useState(false);
  const [state, setState] = useState({ saving: false, done: false, error: '' });

  useEffect(() => {
    let alive = true;
    api
      .get('/auth/reset-password/check', { params: { token } })
      .then((res) => alive && setCheck({ loading: false, ...res.data.data }))
      .catch(() => alive && setCheck({ loading: false, valid: false }));
    return () => {
      alive = false;
    };
  }, [token]);

  const invite = check.purpose === 'invite';
  const weak = pw ? passwordProblem(pw) : null;
  const mismatch = pw2 && pw !== pw2;

  const submit = async (e) => {
    e.preventDefault();
    if (weak || mismatch) return;
    setState({ saving: true, done: false, error: '' });
    try {
      await api.post('/auth/reset-password', { token, password: pw });
      setState({ saving: false, done: true, error: '' });
    } catch (err) {
      setState({ saving: false, done: false, error: err.response?.data?.message || 'Could not change the password.' });
    }
  };

  const shell = (children) => (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 p-4">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          {logo && <img src={logo} alt="" className="h-14 w-auto mx-auto mb-4 object-contain" />}
          <h1 className="text-2xl font-bold text-slate-900">{invite ? 'Set your password' : 'Choose a new password'}</h1>
          <p className="text-slate-600 mt-1 text-sm">{portalName}</p>
        </div>
        <div className="card bg-white border border-slate-200 shadow-xl p-8">{children}</div>
      </div>
    </div>
  );

  if (check.loading) return shell(<div className="flex justify-center py-6"><Loader2 className="animate-spin text-slate-400" /></div>);

  if (!check.valid)
    return shell(
      <div className="text-center space-y-4">
        <XCircle className="mx-auto text-rose-500" size={44} />
        <p className="text-sm text-slate-700">This link is invalid, expired or already used.</p>
        <Link to="/forgot-password" className="btn-primary w-full justify-center">Send me a new link</Link>
      </div>,
    );

  if (state.done)
    return shell(
      <div className="text-center space-y-4">
        <CheckCircle2 className="mx-auto text-emerald-500" size={44} />
        <p className="text-sm text-slate-700">Your password is set. Any old sessions have been signed out.</p>
        <Link to="/login" className="btn-primary w-full justify-center">Sign in</Link>
      </div>,
    );

  return shell(
    <form onSubmit={submit} className="space-y-5">
      <p className="text-sm text-slate-600">
        {invite ? `Welcome, ${check.name}! ` : `Hi ${check.name}. `}Account: <b>{check.emailHint}</b>
      </p>
      {state.error && <div className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-rose-700 text-sm">{state.error}</div>}
      <div>
        <label htmlFor="new-pw" className="label">New password</label>
        <div className="relative">
          <input id="new-pw" type={show ? 'text' : 'password'} required autoComplete="new-password" className="input pr-12" value={pw} onChange={(e) => setPw(e.target.value)} />
          <button type="button" onClick={() => setShow(!show)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 p-1" aria-label={show ? 'Hide password' : 'Show password'}>
            {show ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
        {weak && <p className="text-xs text-amber-700 mt-1">{weak}</p>}
      </div>
      <div>
        <label htmlFor="new-pw2" className="label">Type it again</label>
        <input id="new-pw2" type={show ? 'text' : 'password'} required autoComplete="new-password" className="input" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {mismatch && <p className="text-xs text-rose-600 mt-1">The two passwords are different.</p>}
      </div>
      <button type="submit" disabled={state.saving || !!weak || mismatch || !pw2} className="btn-primary btn-lg w-full">
        {state.saving ? <Loader2 size={18} className="animate-spin" /> : <KeyRound size={18} />}
        {invite ? 'Set password' : 'Change password'}
      </button>
    </form>,
  );
}
