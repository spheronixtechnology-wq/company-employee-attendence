// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { History, Search } from 'lucide-react';
import { Notice, Spinner, useLoad } from '../ops/opsUi';

const fmt = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const label = (action) => action.toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const Details = ({ row }) => {
  const [open, setOpen] = useState(false);
  if (!row.metadata && !row.reason) return null;
  return (
    <div>
      <button type="button" className="text-xs text-sky-700 hover:underline" onClick={() => setOpen(!open)}>
        {open ? 'Hide details' : 'Details'}
      </button>
      {open && (
        <pre className="mt-2 text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 whitespace-pre-wrap break-all max-w-xl">
          {row.reason ? `Reason: ${row.reason}\n` : ''}
          {row.metadata ? JSON.stringify(row.metadata, null, 2) : ''}
        </pre>
      )}
    </div>
  );
};

/** Who changed what and when. Read-only: entries can never be edited or deleted. Admin website. */
export default function AuditLogPage() {
  const [filters, setFilters] = useState({ action: '', search: '', from: '', to: '' });
  const [applied, setApplied] = useState(filters);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams(Object.entries({ ...applied, page }).filter(([, v]) => v !== '' && v !== null)).toString();
  const { data, error, loading } = useLoad(`/reports/audit?${qs}`, [qs]);

  const apply = (e) => {
    e.preventDefault();
    setPage(1);
    setApplied(filters);
  };

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><History size={24} /> Audit history</h1>
        <p className="text-sm text-slate-500">Every sensitive change, who made it and when. Entries can't be edited or deleted.</p>
      </div>
      <form onSubmit={apply} className="card bg-white border border-slate-200 p-4 grid sm:grid-cols-[1fr_220px_150px_150px_auto] gap-3 items-end">
        <div>
          <label className="label" htmlFor="au-search">Search</label>
          <input id="au-search" className="input" placeholder="Name, email, action or reason" value={filters.search} onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="au-action">Action</label>
          <select id="au-action" className="input" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })}>
            <option value="">All actions</option>
            {(data?.actions || []).map((a) => <option key={a} value={a}>{label(a)}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="au-from">From</label>
          <input id="au-from" type="date" className="input" value={filters.from} onChange={(e) => setFilters({ ...filters, from: e.target.value })} />
        </div>
        <div>
          <label className="label" htmlFor="au-to">To</label>
          <input id="au-to" type="date" className="input" value={filters.to} onChange={(e) => setFilters({ ...filters, to: e.target.value })} />
        </div>
        <button type="submit" className="btn-primary"><Search size={16} /> Show</button>
      </form>

      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data ? (
        <Spinner />
      ) : (
        <div className="card bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500 text-left">
              <tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">What</th><th className="px-3 py-2">About</th><th className="px-3 py-2" /></tr>
            </thead>
            <tbody>
              {(data?.rows || []).length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">Nothing found.</td></tr>}
              {(data?.rows || []).map((r) => (
                <tr key={r._id} className="border-t border-slate-100 align-top">
                  <td className="px-3 py-2 whitespace-nowrap text-slate-600">{fmt(r.createdAt)}</td>
                  <td className="px-3 py-2">{r.performedBy?.name || (r.performedByRole === 'system' ? 'System' : '—')}<div className="text-xs text-slate-400">{r.performedByRole}</div></td>
                  <td className="px-3 py-2 font-medium">{label(r.action)}</td>
                  <td className="px-3 py-2">{r.targetUserId?.name || r.targetCollection || ''}</td>
                  <td className="px-3 py-2"><Details row={r} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {data?.pages > 1 && (
            <div className="flex items-center justify-between px-3 py-2 text-sm">
              <span className="text-slate-500">{data.total} entries · page {data.page} of {data.pages}</span>
              <div className="flex gap-2">
                <button type="button" className="btn-ghost" disabled={page <= 1} onClick={() => setPage(page - 1)}>Newer</button>
                <button type="button" className="btn-ghost" disabled={page >= data.pages} onClick={() => setPage(page + 1)}>Older</button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
