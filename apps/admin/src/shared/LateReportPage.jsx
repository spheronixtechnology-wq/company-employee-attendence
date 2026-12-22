// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { Fragment, useState } from 'react';
import { ChevronDown, ChevronRight, Download } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Notice, Spinner, download, errText, fmtDay, useLoad } from '../ops/opsUi';
import TeamFilter from './TeamFilter';
import { notify } from './notify';

const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const time = (min) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`);

/** Who came late, how often and by how much. Admin: all teams or one. Manager: own teams. */
export default function LateReportPage() {
  const [from, setFrom] = useState(() => `${todayIst().slice(0, 7)}-01`);
  const [to, setTo] = useState(todayIst);
  const [teamId, setTeamId] = useState('');
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const query = `from=${from}&to=${to}${teamId ? `&teamId=${teamId}` : ''}`;
  const ready = Boolean(from && to);
  const load = useLoad(ready ? `/reports/late?${query}` : null);
  const { data, error, loading } = ready ? load : {}; // no old message while a date is empty

  const save = async () => {
    setBusy(true);
    try {
      await download(`/reports/late?${query}&format=csv`, `late-arrivals-${from}-to-${to}.csv`);
    } catch (err) {
      notify.error(errText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Late arrivals</h1>
        <p className="mt-1 text-sm text-slate-600">Late means after the start time of the person&apos;s shift plus the minutes you allow. Holidays and days off don&apos;t count.</p>
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div><label className="label" htmlFor="lr-from">From</label><input id="lr-from" type="date" className="input" max={to} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label" htmlFor="lr-to">To</label><input id="lr-to" type="date" className="input" min={from} value={to} onChange={(e) => setTo(e.target.value)} /></div>
        <TeamFilter id="lr-team" value={teamId} onChange={setTeamId} />
        <button type="button" className="btn-primary" disabled={busy || !data?.people.length} onClick={save}><Download size={16} /> Download CSV</button>
      </div>

      {!ready && <Notice kind="info">Choose both dates to see the report.</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {data?.noStartTime > 0 && (
        <Notice kind="warning">
          {data.noStartTime === data.checked ? 'Nobody can be checked, because no start time is set' : `${data.noStartTime} of ${data.checked} people could not be checked, because they have no start time`}. Set one under <Link className="font-semibold underline" to="/holidays">Holidays &amp; hours</Link>.
        </Notice>
      )}
      {loading && !data && <Spinner />}
      {data && !error && (data.people.length === 0 && data.noStartTime === data.checked && data.checked > 0 ? null : data.people.length === 0 ? (
        <Notice kind="success">Nobody came late in this period.</Notice>
      ) : (
        <div className="card overflow-x-auto !p-0">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-700">
              <tr>
                <th scope="col" className="px-4 py-3 text-left">Name</th>
                <th scope="col" className="hidden px-4 py-3 text-left sm:table-cell">Team</th>
                <th scope="col" className="px-4 py-3 text-right">Late days</th>
                <th scope="col" className="hidden px-4 py-3 text-right sm:table-cell">Average</th>
                <th scope="col" className="px-4 py-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {data.people.map((p) => (
                <Fragment key={p.id}>
                  <tr className="border-t border-slate-200">
                    <td className="px-2 py-1">
                      <button type="button" className="flex min-h-[44px] items-center gap-2 rounded px-2 text-left font-medium text-slate-900 hover:underline" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                        {open === p.id ? <ChevronDown size={16} /> : <ChevronRight size={16} />} {p.name}
                      </button>
                    </td>
                    <td className="hidden px-4 py-2 text-slate-700 sm:table-cell">{p.team || 'No team'}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{p.lateDays} of {p.daysPresent}</td>
                    <td className="hidden px-4 py-2 text-right tabular-nums sm:table-cell">{time(p.averageMinutes)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{time(p.totalMinutes)}</td>
                  </tr>
                  {open === p.id && (
                    <tr className="bg-slate-50">
                      <td colSpan={5} className="px-10 py-3 text-slate-700">
                        <p className="mb-2">Starts at {p.start}{p.allowedMinutes > 0 && `, ${p.allowedMinutes} min allowed`}</p>
                        <ul className="grid gap-x-8 gap-y-1 sm:grid-cols-2">{p.days.map((d) => <li key={d.date}>{fmtDay(d.date)}: in at {d.checkIn}, {time(d.minutes)} late</li>)}</ul>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
