// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { ArrowLeft, Check, CheckCircle2, Copy, Download, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import api from '../lib/api';

const RECOVERY_CODE_LENGTH = 16;

const saveAsFile = (codes) => {
  const text = `Spheronix recovery codes\nEach code works once, if you can't use your authenticator app.\n\n${codes.join('\n')}\n`;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  link.download = 'spheronix-recovery-codes.txt';
  link.click();
  URL.revokeObjectURL(link.href);
};

const CopyButton = ({ text }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };
  return (
    <button type="button" onClick={copy} className="btn-ghost text-xs">
      {copied ? <Check size={14} className="text-emerald-600" /> : <Copy size={14} />} {copied ? 'Copied' : 'Copy'}
    </button>
  );
};

/** Shown once, right after setup. The server only keeps a hash, so nobody can show these again. */
const RecoveryCodes = ({ codes, onDone }) => {
  const [saved, setSaved] = useState(false);
  return (
    <div className="space-y-4">
      <div className="text-center">
        <CheckCircle2 className="mx-auto text-emerald-500 mb-2" size={36} />
        <h2 className="text-lg font-bold text-slate-900">Save your recovery codes</h2>
        <p className="text-sm text-slate-600 mt-1">If you lose your phone, each code signs you in once. They are shown only now.</p>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 bg-slate-50 border border-slate-200 rounded-xl p-3 font-mono text-xs text-slate-800 text-center">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex justify-center gap-2">
        <CopyButton text={codes.join('\n')} />
        <button type="button" onClick={() => saveAsFile(codes)} className="btn-ghost text-xs">
          <Download size={14} /> Download
        </button>
      </div>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} /> I have saved these codes somewhere safe
      </label>
      <button type="button" disabled={!saved} onClick={onDone} className="btn-primary btn-lg w-full disabled:opacity-50">
        Continue
      </button>
    </div>
  );
};

/**
 * Second step of signing in, after the password. First time: scan a code and save recovery codes.
 * After that: a 6-digit code, or a recovery code when the phone is lost.
 *
 * challenge: what /auth/login answered. onSignedIn(user) runs once the person may enter.
 */
export default function TwoStepLogin({ challenge, onSignedIn, onBack }) {
  const setup = !challenge.mfaEnrolled;
  const [useRecovery, setUseRecovery] = useState(false);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [finished, setFinished] = useState(null); // { user, recoveryCodes } after setup

  const complete = useRecovery ? value.replace(/[^A-Za-z2-7]/g, '').length === RECOVERY_CODE_LENGTH : value.length === 6;

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await api.post(setup ? '/auth/mfa/setup-verify' : '/auth/mfa/verify', {
        tempToken: challenge.tempToken,
        ...(useRecovery ? { recoveryCode: value } : { otp: value }),
      });
      const { user, recoveryCodes } = res.data.data;
      if (recoveryCodes?.length) setFinished({ user, recoveryCodes });
      else onSignedIn(user);
    } catch (err) {
      setValue('');
      setError(err.response?.data?.message || 'That code did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  if (finished) return <RecoveryCodes codes={finished.recoveryCodes} onDone={() => onSignedIn(finished.user)} />;

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="text-center">
        <ShieldCheck className="mx-auto text-primary-600 mb-2" size={32} />
        <h2 className="text-lg font-bold text-slate-900">{setup ? 'Set up two-step login' : 'Two-step login'}</h2>
        <p className="text-sm text-slate-600 mt-1">
          {setup && 'Scan this with Google Authenticator, Microsoft Authenticator or Authy, then enter the code it shows.'}
          {!setup && (useRecovery ? 'Enter one of the recovery codes you saved. It works once.' : 'Enter the 6-digit code from your authenticator app.')}
        </p>
      </div>

      {error && (
        <div role="alert" className="bg-rose-50 border border-rose-200 rounded-xl px-4 py-3 text-rose-700 text-sm">
          {error}
        </div>
      )}

      {setup && (
        <>
          <img src={challenge.qrCode} alt="QR code for your authenticator app" className="w-44 h-44 mx-auto border border-slate-200 rounded-xl p-2 bg-white" />
          <details className="text-sm text-slate-600">
            <summary className="cursor-pointer">Can&apos;t scan it? Type this key instead</summary>
            <p className="font-mono text-xs text-slate-800 break-all bg-slate-50 border border-slate-200 rounded-lg p-2 mt-2">{challenge.secret.match(/.{1,4}/g).join(' ')}</p>
            <CopyButton text={challenge.secret} />
          </details>
        </>
      )}

      <div>
        <label htmlFor="second-step" className="label">
          {useRecovery ? 'Recovery code' : '6-digit code'}
        </label>
        <input
          key={useRecovery ? 'recovery' : 'otp'}
          id="second-step"
          autoFocus
          autoComplete={useRecovery ? 'off' : 'one-time-code'}
          inputMode={useRecovery ? 'text' : 'numeric'}
          placeholder={useRecovery ? 'XXXX-XXXX-XXXX-XXXX' : '000000'}
          value={value}
          onChange={(e) => setValue(useRecovery ? e.target.value.toUpperCase().slice(0, 24) : e.target.value.replace(/\D/g, '').slice(0, 6))}
          className={`input text-center font-mono ${useRecovery ? 'text-sm' : 'text-2xl tracking-widest font-bold'}`}
        />
      </div>

      <button type="submit" disabled={busy || !complete} className="btn-primary btn-lg w-full disabled:opacity-50">
        {busy ? <Loader2 size={18} className="animate-spin" /> : <ShieldCheck size={18} />} {setup ? 'Finish setup' : 'Sign in'}
      </button>

      <div className="flex items-center justify-between text-sm">
        <button type="button" onClick={onBack} className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1">
          <ArrowLeft size={14} /> Back
        </button>
        {!setup && (
          <button
            type="button"
            onClick={() => {
              setUseRecovery(!useRecovery);
              setValue('');
              setError('');
            }}
            className="text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
          >
            <KeyRound size={14} /> {useRecovery ? 'Use my authenticator app' : 'Lost your phone?'}
          </button>
        )}
      </div>
    </form>
  );
}
