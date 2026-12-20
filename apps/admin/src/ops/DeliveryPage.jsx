// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { Rocket, CheckCircle2, AlertTriangle, Minus } from 'lucide-react';
import { useLoad, Spinner, Notice } from './opsUi';

const Mark = ({ ok }) =>
  ok === null ? <Minus size={16} className="text-slate-400" aria-label="No target" /> : ok ? <CheckCircle2 size={16} className="text-emerald-600" aria-label="On target" /> : <AlertTriangle size={16} className="text-amber-600" aria-label="Off target" />;

export default function DeliveryPage() {
  const [days, setDays] = useState(28);
  const { data, error, loading } = useLoad(`/admin/ops/pipeline?days=${days}`);

  return (
    <div className="page-container space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center gap-3">
        <Rocket className="text-violet-600" />
        <div className="flex-1">
          <h1 className="page-title">Delivery</h1>
          <p className="page-subtitle">How code gets from a pull request to production. Review it every Monday.</p>
        </div>
        <select className="input py-2 w-auto" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Period">
          <option value={7}>Last 7 days</option>
          <option value={28}>Last 4 weeks</option>
          <option value={84}>Last 12 weeks</option>
        </select>
      </div>
      {loading && !data && <Spinner />}
      {error && <Notice kind="error">{error}</Notice>}
      {data && data.pullRequests === 0 && data.rows.every((r) => !r.value) && <Notice>No data yet. Numbers appear once the GitHub webhook is connected (docs/ops-portal.md, section 3).</Notice>}
      {data && (
        <>
          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="p-3">Number</th>
                  <th className="p-3 text-right">Now</th>
                  <th className="p-3">Target</th>
                  <th className="p-3" />
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.key} className="border-b border-slate-100">
                    <td className="p-3 font-medium text-slate-900">{r.label}</td>
                    <td className="p-3 text-right whitespace-nowrap">{r.value === null ? '–' : `${r.value}${r.unit === '%' ? '%' : r.unit ? ` ${r.unit}` : ''}`}</td>
                    <td className="p-3 text-slate-600">{r.target}</td>
                    <td className="p-3">
                      <Mark ok={r.ok} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="card space-y-2">
            <h2 className="font-semibold text-slate-900">Merged without an approval ({data.unreviewed.length})</h2>
            {data.unreviewed.length === 0 && <p className="text-sm text-slate-500">None. Every merged pull request was approved by someone else.</p>}
            {data.unreviewed.map((p) => (
              <p key={`${p.repo}-${p.number}`} className="text-sm text-slate-700">
                <a className="text-sky-700 underline" href={p.url} target="_blank" rel="noopener noreferrer">
                  {p.repo.split('/')[1]} #{p.number}
                </a>{' '}
                {p.title} <span className="text-slate-500">by {p.author}</span>
              </p>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
