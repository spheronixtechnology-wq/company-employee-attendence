// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useMemo, useState } from 'react';
import { SlidersHorizontal, RotateCcw, Save } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice } from './opsUi';

const GROUPS = [
  ['modules', 'Modules', 'Switch each part of the Ops Portal on when the team is ready.'],
  ['schedule', 'Schedule', 'Deadlines and reminder times (24-hour, office timezone). Working days: 0 = Sunday … 6 = Saturday.'],
  ['attendance', 'Attendance rules', 'Late marking and what counts as a full day.'],
  ['plan', 'Daily plan', 'How many tasks, and which task types exist.'],
  ['eod', 'EOD report', ''],
  ['verification', 'Verification rules', 'Which proof each task type needs. Checks: jira.done, github.linked, lead.approved, lms.uploaded, calls.countAtLeastClaim, razorpay.captured, razorpay.amountMatches, manual.upload.'],
  ['scoring', 'Scoring', 'Weights per role must add up to 100.'],
  ['targets', 'Marketing targets', ''],
  ['integrations', 'Connections', 'off = not used, mock = fake data for testing, live = real tool (needs keys in .env).'],
  ['portal', 'Portal', ''],
];

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Picks an input for the value's shape. Objects and lists are edited as JSON. */
const kindOf = (s) => {
  const v = s.value ?? s.default;
  if (typeof s.default === 'boolean') return 'bool';
  if (s.key === 'schedule.workingDays') return 'days';
  if (s.key.endsWith('.mode')) return 'mode';
  if (typeof v === 'string' && TIME_RE.test(v)) return 'time';
  if (typeof s.default === 'number') return 'number';
  if (v !== null && typeof v === 'object') return 'json';
  return 'text';
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const compactJson = (v) => (Array.isArray(v) && v.every((x) => typeof x !== 'object') ? JSON.stringify(v) : JSON.stringify(v, null, 2));
const display = (kind, v) => (kind === 'days' ? v : kind === 'json' ? compactJson(v) : v === null || v === undefined ? '' : String(v));

const parse = (kind, raw, s) => {
  if (kind === 'bool' || kind === 'days') return raw;
  if (kind === 'number') {
    if (raw === '' && s.default === null) return null;
    const n = Number(raw);
    if (Number.isNaN(n)) throw new Error(`${s.key}: enter a number.`);
    return n;
  }
  if (kind === 'json') {
    try {
      return JSON.parse(raw);
    } catch (e) {
      throw new Error(`${s.key}: not valid JSON (${e.message}).`);
    }
  }
  if (raw === '') return null;
  return raw;
};

const Field = ({ s, draft, onChange, onReset }) => {
  const kind = kindOf(s);
  const value = draft !== undefined ? draft : display(kind, s.value);
  const changed = draft !== undefined;
  return (
    <div className={`rounded-2xl border p-3 ${changed ? 'border-violet-300 bg-violet-50/40' : 'border-slate-200 bg-white/70'}`}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="flex-1 min-w-[14rem]">
          <div id={`set-${s.key}`} className="text-sm font-medium text-slate-900">{s.description}</div>
          <div className="mt-0.5 font-mono text-xs text-slate-600">{s.key}</div>
        </div>
        <div className="flex items-center gap-2">
          {!s.isDefault && <span className="badge-info">changed · v{s.version}</span>}
          {!s.isDefault && (
            <button type="button" className="btn-ghost text-xs px-2 py-1" onClick={onReset} title="Reset to default" aria-label={`Reset to default: ${s.description}`}>
              <RotateCcw size={12} />
            </button>
          )}
        </div>
      </div>
      <div className="mt-2">
        {kind === 'bool' && (
          <label className="inline-flex items-center gap-2 text-sm cursor-pointer">
            <input type="checkbox" aria-labelledby={`set-${s.key}`} className="h-4 w-4" checked={draft !== undefined ? draft : !!s.value} onChange={(e) => onChange(e.target.checked)} />
            {(draft !== undefined ? draft : s.value) ? 'On' : 'Off'}
          </label>
        )}
        {kind === 'days' && (
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`set-${s.key}`}>
            {DAYS.map((label, d) => {
              const on = value.includes(d);
              return (
                <button key={d} type="button" aria-pressed={on} className={on ? 'badge-success px-3 py-1' : 'badge-gray px-3 py-1'} onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d].sort())}>
                  {label}
                </button>
              );
            })}
          </div>
        )}
        {kind === 'mode' && (
          <select aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} onChange={(e) => onChange(e.target.value)}>
            {['off', 'mock', 'live'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
        )}
        {kind === 'time' && <input type="time" aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} onChange={(e) => onChange(e.target.value)} />}
        {kind === 'number' && <input type="number" aria-labelledby={`set-${s.key}`} className="input py-2 w-40" value={value} step="any" onChange={(e) => onChange(e.target.value)} />}
        {kind === 'text' && <input aria-labelledby={`set-${s.key}`} className="input py-2" value={value} placeholder="empty" onChange={(e) => onChange(e.target.value)} />}
        {kind === 'json' && <textarea aria-labelledby={`set-${s.key}`} className="input font-mono text-xs" rows={Math.min(14, String(value).split('\n').length + 1)} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} />}
      </div>
      <div className="mt-1 break-words text-xs text-slate-600">Default: {kind === 'days' ? s.default.map((d) => DAYS[d]).join(', ') : kind === 'json' ? JSON.stringify(s.default) : String(s.default)}</div>
    </div>
  );
};

export default function OpsSettingsPage() {
  const { data, error, loading, reload } = useLoad('/admin/ops/settings');
  const [drafts, setDrafts] = useState({});
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const byGroup = useMemo(() => {
    const m = {};
    for (const s of data?.settings || []) (m[s.group] = m[s.group] || []).push(s);
    return m;
  }, [data]);
  const dirty = Object.keys(drafts);

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const changes = {};
      for (const k of dirty) {
        const s = data.settings.find((x) => x.key === k);
        changes[k] = parse(kindOf(s), drafts[k], s);
      }
      const r = await api.patch('/admin/ops/settings', { changes, reason: reason || null });
      setMsg({ kind: 'success', text: r.data.data.changed.length ? `Saved: ${r.data.data.changed.join(', ')}` : 'Nothing changed.' });
      setDrafts({});
      setReason('');
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    } finally {
      setBusy(false);
    }
  };

  const reset = async (key) => {
    setMsg(null);
    try {
      await api.post(`/admin/ops/settings/${encodeURIComponent(key)}/reset`, { reason: 'Reset from settings page' });
      setDrafts((d) => {
        const n = { ...d };
        delete n[key];
        return n;
      });
      reload();
    } catch (err) {
      setMsg({ kind: 'error', text: errText(err) });
    }
  };

  return (
    <div className="page-container space-y-4 max-w-4xl pb-28">
      <div className="flex items-center gap-3">
        <SlidersHorizontal className="shrink-0 text-violet-600" />
        <div>
          <h1 className="page-title">Ops settings</h1>
          <p className="page-subtitle">Every rule of the Ops Portal. Changes apply within 30 seconds, are versioned, and are written to the audit log.</p>
        </div>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data &&
        GROUPS.filter(([g]) => byGroup[g]).map(([g, title, help]) => (
          <section key={g} className="card space-y-3">
            <div>
              <h2 className="font-semibold text-slate-900">{title}</h2>
              {help && <p className="text-xs text-slate-500">{help}</p>}
            </div>
            {byGroup[g].map((s) => (
              <Field key={s.key} s={s} draft={drafts[s.key]} onChange={(v) => setDrafts((d) => ({ ...d, [s.key]: v }))} onReset={() => reset(s.key)} />
            ))}
          </section>
        ))}

      {(dirty.length > 0 || msg) && (
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 w-[min(56rem,calc(100%-2rem))] card flex flex-wrap items-center gap-2 z-50 border-violet-200">
          {msg && <div className="w-full">{<Notice kind={msg.kind}>{msg.text}</Notice>}</div>}
          {dirty.length > 0 && (
            <>
              <span className="text-sm text-slate-700">{dirty.length} unsaved change{dirty.length === 1 ? '' : 's'}</span>
              <input className="input py-2 flex-1 min-w-[12rem]" placeholder="Why? (kept in the audit log)" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
              <button type="button" className="btn-ghost" onClick={() => setDrafts({})}>
                Discard
              </button>
              <button type="button" className="btn-primary" onClick={save} disabled={busy}>
                <Save size={16} /> {busy ? 'Saving…' : 'Save'}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
