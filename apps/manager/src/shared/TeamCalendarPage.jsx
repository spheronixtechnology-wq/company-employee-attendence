// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Notice, Spinner, useLoad } from '../ops/opsUi';
import TeamFilter from './TeamFilter';

const DAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const shift = (month, by) => {
  const [y, m] = month.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
};
const monthName = (month) => new Date(`${month}-15T12:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const dayName = (date) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
const range = (a) => (a.from === a.to ? dayName(a.from) : `${dayName(a.from)} to ${dayName(a.to)}`);
const LOOK = {
  approved: 'bg-sky-700 text-white',
  pending: 'border-2 border-dashed border-amber-600 bg-amber-50 text-amber-900', remote: 'bg-sky-100 text-sky-950 ring-1 ring-inset ring-sky-600' };

/** Who is away in a month. Admin: all teams or one. Manager: own teams. */
export default function TeamCalendarPage() {
  const today = todayIst();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [teamId, setTeamId] = useState('');
  const { data, error, loading } = useLoad(`/calendar/team?month=${month}${teamId ? `&teamId=${teamId}` : ''}`);

  const people = data?.people || [];
  const awayOn = (date) => people.filter((p) => p.away.some((a) => a.status === 'approved' && a.from <= date && a.to >= date));
  const elsewhere = people.filter((p) => p.remote.some((a) => a.status === 'approved' && a.from <= today && a.to >= today));
  const absences = people.flatMap((p) => [...p.away, ...p.remote].map((a) => ({ ...a, person: p }))).sort((a, b) => a.from.localeCompare(b.from));

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-[14rem] flex-1">
          <h1 className="text-2xl font-bold text-slate-900">Team calendar</h1>
          {data && month === today.slice(0, 7) && (
            <p className="mt-1 text-sm text-slate-700">
              {awayOn(today).length ? <><strong>On leave today:</strong> {awayOn(today).map((p) => p.name).join(', ')}</> : 'Nobody is on leave today.'}
              {elsewhere.length > 0 && <> <strong>Working elsewhere:</strong> {elsewhere.map((p) => p.name).join(', ')}</>}
            </p>
          )}
        </div>
        <TeamFilter id="tc-team" value={teamId} onChange={setTeamId} />
        <div className="flex items-center gap-1">
          <button type="button" className="btn-ghost !px-3" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month"><ChevronLeft size={18} /></button>
          <p className="w-40 text-center font-semibold text-slate-900" aria-live="polite">{monthName(month)}</p>
          <button type="button" className="btn-ghost !px-3" onClick={() => setMonth(shift(month, 1))} aria-label="Next month"><ChevronRight size={18} /></button>
        </div>
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && people.length === 0 && <Notice>There is nobody in this team yet.</Notice>}

      {people.length > 0 && (
        <>
          <div className="card hidden overflow-x-auto !p-0 md:block">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr>
                  <th scope="col" className="sticky left-0 z-10 min-w-[11rem] bg-white px-4 py-2 text-left font-semibold text-slate-800">Name</th>
                  {data.days.map((d) => (
                    <th
                      key={d.date}
                      scope="col"
                      title={d.holiday || undefined}
                      aria-label={`${dayName(d.date)}${d.holiday ? `, ${d.holiday}` : ''}`}
                      className={`min-w-[1.9rem] px-0.5 py-2 text-center text-xs font-medium ${d.holiday ? 'bg-violet-100 text-violet-900' : 'text-slate-600'} ${d.date === today ? 'shadow-[inset_0_-3px_0_#0369a1]' : ''}`}
                    >
                      <span className="block">{DAY_LETTER[d.weekday]}</span>
                      <span className="block text-sm tabular-nums">{Number(d.date.slice(8))}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id} className="border-t border-slate-200">
                    <th scope="row" className="sticky left-0 z-10 bg-white px-4 py-2 text-left font-medium text-slate-900">
                      {p.name}
                      <span className="block text-xs font-normal text-slate-600">{p.team || 'No team'}</span>
                    </th>
                    {data.days.map((d) => {
                      const free = d.holiday || !p.workingDays.includes(d.weekday);
                      const covers = (x) => x.from <= d.date && x.to >= d.date;
                      const a = !free && (p.away.find(covers) || p.remote.find(covers));
                      const look = a && p.remote.includes(a) && a.status === 'approved' ? LOOK.remote : LOOK[a?.status];
                      const what = a ? `${a.type}, ${a.status === 'approved' ? 'approved' : 'waiting for approval'}` : d.holiday || (free ? 'Day off' : '');
                      return (
                        <td key={d.date} title={what || undefined} className={`p-0.5 ${free ? (d.holiday ? 'bg-violet-50' : 'bg-slate-100') : ''}`}>
                          {a ? <span className={`flex h-7 items-center justify-center rounded text-xs font-semibold ${look}`}><span aria-hidden="true">{a.type.charAt(0)}</span><span className="sr-only">{what}</span></span> : what && <span className="sr-only">{what}</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <p className="hidden flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-700 md:flex">
            <span className="flex items-center gap-2"><span className={`h-4 w-6 rounded ${LOOK.approved}`} /> Approved leave</span>
            <span className="flex items-center gap-2"><span className={`h-4 w-6 rounded ${LOOK.pending}`} /> Waiting for approval</span>
            <span className="flex items-center gap-2"><span className="h-4 w-6 rounded bg-violet-100" /> Holiday</span>
            <span className="flex items-center gap-2"><span className={`h-4 w-6 rounded ${LOOK.remote}`} /> Works elsewhere</span>
            <span className="flex items-center gap-2"><span className="h-4 w-6 rounded bg-slate-200" /> Day off</span>
          </p>

          <section className="md:hidden">
            {absences.length === 0 && <Notice>Nobody is away in {monthName(month)}.</Notice>}
            <ul className="space-y-3">
              {absences.map((a) => (
                <li key={`${a.person.id}${a.from}${a.status}`} className="card !p-4">
                  <p className="font-semibold text-slate-900">{a.person.name}</p>
                  <p className="text-sm text-slate-700">{range(a)} · {a.type}</p>
                  {a.status === 'pending' && <p className="mt-1 text-sm font-medium text-amber-800">Waiting for approval</p>}
                </li>
              ))}
            </ul>
          </section>
          {data.days.some((d) => d.holiday) && <p className="text-sm text-slate-700"><strong>Holidays:</strong> {data.days.filter((d) => d.holiday).map((d) => `${d.holiday} (${dayName(d.date)})`).join(', ')}</p>}
        </>
      )}
    </div>
  );
}
