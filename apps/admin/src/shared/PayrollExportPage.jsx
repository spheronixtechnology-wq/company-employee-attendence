// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useEffect, useState } from 'react';
import { Download, FileSpreadsheet, Loader2 } from 'lucide-react';
import api from '../lib/api';
import { Notice, Spinner, download, errText, useLoad } from '../ops/opsUi';

const lastMonth = () => {
  const d = new Date(Date.now() + 330 * 60000);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 7);
};

const COLS = [
  ['name', 'Name'],
  ['team', 'Team'],
  ['workingDays', 'Working days'],
  ['present', 'Present'],
  ['halfDays', 'Half days'],
  ['paidLeave', 'Paid leave'],
  ['unpaidLeave', 'Unpaid leave'],
  ['absent', 'Absent'],
  ['lateDays', 'Late'],
  ['overtimeHours', 'OT hours'],
  ['lossOfPayDays', 'Loss of pay'],
  ['payableDays', 'Payable days'],
];

/** Monthly attendance for salary: preview on screen, download as Excel. Admin (all teams) and manager (own teams). */
export default function PayrollExportPage() {
  const [month, setMonth] = useState(lastMonth());
  const [teamId, setTeamId] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const isAdmin = (api.defaults.headers?.['x-portal-role'] || '') === 'admin';
  const teams = useLoad(isAdmin ? '/admin/teams' : null);
  const query = `month=${month}${teamId ? `&teamId=${teamId}` : ''}`;
  const { data, error, loading } = useLoad(`/reports/payroll?${query}`, [query]);

  useEffect(() => setErr(''), [query]);

  const getExcel = async () => {
    setBusy(true);
    setErr('');
    try {
      await download(`/reports/payroll?${query}&format=xlsx`, `attendance-${month}.xlsx`);
    } catch (e) {
      setErr(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const teamList = teams.data?.teams || (Array.isArray(teams.data) ? teams.data : []);

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex-1 min-w-[220px]">
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2"><FileSpreadsheet size={24} /> Monthly attendance export</h1>
          <p className="text-sm text-slate-500">Days present, leave, loss of pay and approved overtime per person, ready for payroll.</p>
        </div>
        <div>
          <label className="label" htmlFor="pr-month">Month</label>
          <input id="pr-month" type="month" className="input" value={month} onChange={(e) => setMonth(e.target.value)} />
        </div>
        {isAdmin && (
          <div>
            <label className="label" htmlFor="pr-team">Team</label>
            <select id="pr-team" className="input w-48" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">All teams</option>
              {teamList.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
            </select>
          </div>
        )}
        <button type="button" className="btn-primary" onClick={getExcel} disabled={busy || !data?.rows?.length}>
          {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} Download Excel
        </button>
      </div>

      {err && <Notice kind="error">{err}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {data && !data.complete && <Notice kind="warning">{month} is not over yet. Days still to come are left out of payable days until the month ends.</Notice>}

      {loading ? (
        <Spinner />
      ) : data?.rows?.length ? (
        <div className="card bg-white border border-slate-200 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-500">
              <tr>{COLS.map(([k, label]) => <th key={k} className={`px-3 py-2 ${k === 'name' || k === 'team' ? 'text-left' : 'text-right'}`}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={`${r.email}`} className="border-t border-slate-100">
                  {COLS.map(([k]) => (
                    <td key={k} className={`px-3 py-2 ${k === 'name' || k === 'team' ? '' : 'text-right tabular-nums'} ${k === 'lossOfPayDays' && r[k] > 0 ? 'text-rose-600 font-medium' : ''}`}>
                      {r[k]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-slate-500 px-3 py-2">The Excel file also has a day-by-day sheet and a "How to read" sheet.</p>
        </div>
      ) : (
        data && <Notice>No one to show for {month}.</Notice>
      )}
    </div>
  );
}
