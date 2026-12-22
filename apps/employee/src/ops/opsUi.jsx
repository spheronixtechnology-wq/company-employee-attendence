// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import api from '../lib/api';

/** Loads `url` and gives { data, error, loading, reload }. */
export const useLoad = (url, deps = []) => {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const reload = useCallback(async () => {
    if (!url) return;
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await api.get(url);
      setState({ data: res.data?.data ?? null, error: null, loading: false });
    } catch (err) {
      setState({ data: null, error: errText(err), loading: false });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, ...deps]);
  useEffect(() => {
    reload();
  }, [reload]);
  return { ...state, reload };
};

export const errText = (err) => {
  if (err?.response?.data?.message) return err.response.data.message;
  if (err?.code === 'ERR_NETWORK' || navigator.onLine === false) return 'No connection. Check your internet and try again.';
  if (err?.code === 'ECONNABORTED') return 'This takes too long. Please try again in a moment.';
  return err?.message || 'Something went wrong.';
};

export const Spinner = ({ label = 'Loading…' }) => (
  <div className="flex items-center gap-2 text-slate-500 text-sm py-8 justify-center">
    <Loader2 className="animate-spin" size={18} /> {label}
  </div>
);

export const Notice = ({ kind = 'info', children }) => {
  const styles = {
    info: 'bg-sky-50 border-sky-200 text-sky-800',
    error: 'bg-rose-50 border-rose-200 text-rose-800',
    success: 'bg-emerald-50 border-emerald-200 text-emerald-800',
    warning: 'bg-amber-50 border-amber-200 text-amber-800',
  };
  return <div className={`border rounded-2xl px-4 py-3 text-sm ${styles[kind]}`}>{children}</div>;
};

const RESULT = {
  verified: { cls: 'badge-success', label: 'Verified', Icon: CheckCircle2 },
  review: { cls: 'badge-warning', label: 'Needs review', Icon: Clock },
  flagged: { cls: 'badge-danger', label: 'Flagged', Icon: ShieldAlert },
  pending: { cls: 'badge-info', label: 'Checking…', Icon: Loader2 },
};

export const ResultBadge = ({ result }) => {
  const r = RESULT[result];
  if (!r) return null;
  return (
    <span className={r.cls}>
      <r.Icon size={12} /> {r.label}
    </span>
  );
};

const STATUS = {
  planned: ['badge-gray', 'Planned'],
  done: ['badge-success', 'Done'],
  partly: ['badge-warning', 'Partly'],
  blocked: ['badge-danger', 'Blocked'],
};
export const StatusBadge = ({ status }) => {
  const [cls, label] = STATUS[status] || STATUS.planned;
  return <span className={cls}>{label}</span>;
};

export const BAND_CLS = { green: 'badge-success', yellow: 'badge-warning', red: 'badge-danger' };
export const BandBadge = ({ band, total }) =>
  band ? <span className={BAND_CLS[band]}>{total === null || total === undefined ? band : Math.round(total)}</span> : <span className="badge-gray">no data</span>;

export const fmtPart = (x) => (x === null || x === undefined ? '–' : Math.round(x));

export const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');

/** Whole percentages that always add up to 100: the largest remainders get the points that rounding loses. */
export const shares = (values) => {
  const total = values.reduce((sum, v) => sum + (Number(v) || 0), 0);
  if (!total) return values.map(() => 0);
  const exact = values.map((v) => ((Number(v) || 0) / total) * 100);
  const out = exact.map(Math.floor);
  const order = exact.map((v, i) => [v - out[i], i]).sort((a, b) => b[0] - a[0]);
  for (let left = 100 - out.reduce((a, b) => a + b, 0), n = 0; left > 0; left -= 1, n += 1) out[order[n][1]] += 1;
  return out;
};

/** The one way a date is shown: 'Tue, 22 Dec', with the year when it is another one. Takes '2026-12-22', a time or a Date. */
export const fmtDay = (day) => {
  if (!day) return '';
  const plain = typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day);
  const d = plain ? new Date(`${day}T12:00:00`) : new Date(day);
  if (Number.isNaN(d.getTime())) return String(day);
  const year = d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {};
  return d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', ...year });
};

/** One line per check, so people can see exactly why a task got its result. */
export const CheckList = ({ checks }) =>
  checks && checks.length ? (
    <ul className="mt-2 space-y-1">
      {checks.map((c, i) => (
        <li key={i} className="flex items-start gap-2 text-xs text-slate-600">
          {c.outcome === 'pass' ? (
            <CheckCircle2 size={13} className="text-emerald-600 mt-0.5 shrink-0" />
          ) : c.outcome === 'fail' ? (
            <XCircle size={13} className="text-rose-600 mt-0.5 shrink-0" />
          ) : (
            <AlertTriangle size={13} className="text-amber-600 mt-0.5 shrink-0" />
          )}
          <span>{c.reason}</span>
        </li>
      ))}
    </ul>
  ) : null;

export const claimText = (t) => {
  const c = t.claim || {};
  const parts = [];
  if (c.calls != null) parts.push(`${c.calls} calls`);
  if (c.followUps != null) parts.push(`${c.followUps} follow-ups`);
  if (c.demoBookings != null) parts.push(`${c.demoBookings} demos`);
  if (c.paymentId) parts.push(`${c.paymentId}${c.amount ? ` · ₹${Number(c.amount).toLocaleString('en-IN')}` : ''}`);
  return parts.join(' · ');
};

// ── ISO week helpers (same rules as the API) ──
export const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const weekKeyOf = (day) => {
  const d = new Date(`${day}T12:00:00Z`);
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd);
  const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1, 12));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - y) / 86400000 + 1) / 7)).padStart(2, '0')}`;
};
export const weekStart = (key) => {
  const [y, w] = key.split('-W').map(Number);
  const j = new Date(Date.UTC(y, 0, 4, 12));
  j.setUTCDate(j.getUTCDate() - (j.getUTCDay() || 7) + 1 + (w - 1) * 7);
  return j.toISOString().slice(0, 10);
};
export const shiftKey = (period, key, dir) => {
  if (period === 'day') return addDays(key, dir);
  if (period === 'week') return weekKeyOf(addDays(weekStart(key), 7 * dir));
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + dir, 1));
  return d.toISOString().slice(0, 7);
};
export const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
export const keyFor = (period, day = todayIst()) => (period === 'day' ? day : period === 'week' ? weekKeyOf(day) : day.slice(0, 7));

/** Downloads a file from the API with the portal's login (used for the PDF report). */
export const download = async (url, filename) => {
  const res = await api.get(url, { responseType: 'blob' });
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 2000);
};

export const openProof = async (taskId) => {
  const res = await api.get(`/ops/tasks/${taskId}/proof`);
  window.open(res.data.data.url, '_blank', 'noopener');
};
