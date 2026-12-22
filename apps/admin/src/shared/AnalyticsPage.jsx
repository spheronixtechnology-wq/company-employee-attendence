// Generated from apps/shared-ui by scripts/sync-shared-ui.js. Edit the file in apps/shared-ui, then run: npm run sync:shared-ui
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Notice, Spinner, useLoad } from '../ops/opsUi';
import TeamFilter from './TeamFilter';

const thisMonth = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
const monthName = (m, style = 'short') => new Date(`${m}-15T12:00:00`).toLocaleDateString('en-IN', { month: style, ...(style === 'long' && { year: 'numeric' }) });
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const percent = (n) => (n == null ? '–' : `${n}%`);
const hours = (min) => `${Math.round((min / 60) * 10) / 10} h`;

// Checked for colour blindness and contrast on white: blue first, then orange.
const BLUE = '#257de0';
const ORANGE = '#f47230';
const AXIS = { tick: { fill: '#475569', fontSize: 12 }, tickLine: false };
const GRID = <CartesianGrid vertical={false} stroke="#e7e7e7" />;

/** One figure of the month, and how it differs from the month before. */
const Figure = ({ label, value, now, before, unit, goodWhen }) => {
  const change = now == null || before == null ? null : Math.round((now - before) * 10) / 10;
  const better = change && goodWhen ? (change > 0) === (goodWhen === 'up') : null;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4">
      <p className="text-sm text-slate-600">{label}</p>
      <p className="mt-1 text-2xl font-bold text-slate-900">{value}</p>
      <p className={`mt-1 text-sm ${better == null ? 'text-slate-600' : better ? 'text-emerald-800' : 'text-rose-800'}`}>
        {change == null ? 'No earlier month to compare' : change === 0 ? 'Same as the month before' : `${change > 0 ? '+' : '−'}${Math.abs(change)}${unit} from the month before`}
      </p>
    </div>
  );
};

const Tip = ({ active, payload, label, format }) =>
  active && payload?.length ? (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm shadow-lg">
      <p className="font-semibold text-slate-900">{monthName(label, 'long')}</p>
      {payload.map((p) => (
        <p key={p.dataKey} className="flex items-center gap-2 text-slate-700"><span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} aria-hidden="true" />{p.name}: <strong className="text-slate-900">{format(p.value)}</strong></p>
      ))}
    </div>
  ) : null;

const Card = ({ title, note, children, className = '' }) => (
  <section className={`rounded-2xl border border-slate-200 bg-white p-5 ${className}`}>
    <h2 className="font-semibold text-slate-900">{title}</h2>
    {note && <p className="mt-0.5 text-sm text-slate-600">{note}</p>}
    <div className="mt-4">{children}</div>
  </section>
);

/** Late arrivals by weekday and hour. The number stands in every cell, so the colour only helps. */
const LateTimes = ({ cells }) => {
  if (!cells.length) return <p className="py-8 text-center text-sm text-slate-600">Nobody came late in this month.</p>;
  const hoursUsed = cells.map((c) => c.hour);
  const cols = Array.from({ length: Math.max(...hoursUsed) - Math.min(...hoursUsed) + 1 }, (_, i) => Math.min(...hoursUsed) + i);
  const rows = [1, 2, 3, 4, 5, 6, 0].filter((d) => (d >= 1 && d <= 5) || cells.some((c) => c.weekday === d));
  const most = Math.max(...cells.map((c) => c.count));
  const count = (d, h) => cells.find((c) => c.weekday === d && c.hour === h)?.count || 0;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-separate border-spacing-0.5 text-sm">
        <thead><tr><td />{cols.map((h) => <th key={h} scope="col" className="px-1 pb-1 text-xs font-medium text-slate-600">{String(h).padStart(2, '0')}:00</th>)}</tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d}>
              <th scope="row" className="w-12 pr-2 text-left text-xs font-medium text-slate-600">{DAYS[d]}</th>
              {cols.map((h) => {
                const n = count(d, h);
                const strength = n / most;
                return (
                  <td key={h} title={`${DAYS[d]}, ${h}:00 to ${h + 1}:00: ${n} late`} className="h-9 min-w-[2.5rem] rounded text-center tabular-nums" style={{ background: n ? `rgba(37, 125, 224, ${0.15 + strength * 0.85})` : '#f8fafc', color: strength > 0.6 ? '#fff' : '#0f172a' }}>
                    {n || <span className="text-slate-500">0</span>}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

const COLS = [
  ['name', 'Name', (p) => p.name], ['team', 'Team', (p) => p.team || 'No team'],
  ['attendanceRate', 'Attendance', (p) => percent(p.attendanceRate)], ['present', 'Present', (p) => p.present], ['absent', 'Absent', (p) => p.absent],
  ['leave', 'Leave', (p) => p.leave], ['late', 'Late', (p) => (p.checked ? `${p.late} of ${p.checked}` : p.present ? 'No start time' : '–')], ['remote', 'Elsewhere', (p) => p.remote], ['overtimeMinutes', 'Overtime', (p) => hours(p.overtimeMinutes)],
];

const People = ({ people }) => {
  const [sort, setSort] = useState({ key: 'name', down: false });
  const sorted = useMemo(() => {
    const value = (p) => p[sort.key] ?? (typeof people[0]?.[sort.key] === 'string' ? '' : -1);
    const list = [...people].sort((a, b) => (typeof value(a) === 'string' ? value(a).localeCompare(value(b)) : value(a) - value(b)) || a.name.localeCompare(b.name));
    return sort.down ? list.reverse() : list;
  }, [people, sort]);
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-300">
            {COLS.map(([key, label], i) => {
              const on = sort.key === key;
              const Icon = !on ? ArrowUpDown : sort.down ? ArrowDown : ArrowUp;
              return (
                <th key={key} scope="col" aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'} className={i < 2 ? 'text-left' : 'text-right'}>
                  <button type="button" className="inline-flex min-h-[44px] items-center gap-1 whitespace-nowrap px-2 font-semibold text-slate-700" onClick={() => setSort({ key, down: on ? !sort.down : i > 1 })}>{label} <Icon size={13} aria-hidden="true" /></button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sorted.map((p) => (
            <tr key={p.id} className="border-b border-slate-100">
              {COLS.map(([key, , show], i) => <td key={key} className={`px-2 py-2.5 ${i < 2 ? 'text-left' : 'whitespace-nowrap text-right tabular-nums'} ${i === 0 ? 'font-medium text-slate-900' : 'text-slate-700'}`}>{show(p)}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

/** HR figures of a month and the five before it, from the attendance records. Admin: all teams. Manager: own teams. */
export default function AnalyticsPage() {
  const [month, setMonth] = useState(thisMonth);
  const [teamId, setTeamId] = useState('');
  const { data, error, loading } = useLoad(month ? `/reports/analytics?month=${month}${teamId ? `&teamId=${teamId}` : ''}` : null);
  const months = data?.months || [];
  const now = months[months.length - 1];
  const before = months[months.length - 2];
  const had = (m) => m && m.present + m.absent + m.leave > 0;
  const old = had(before) ? before : null;
  const shown = months.map((m) => (had(m) ? m : { ...m, attendanceRate: null, lateRate: null }));

  return (
    <div className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-[14rem] flex-1">
          <h1 className="text-2xl font-bold text-slate-900">HR analytics</h1>
          <p className="mt-1 text-sm text-slate-600">Counted from the attendance records of active employees. Holidays and days off do not count.</p>
        </div>
        <div><label className="label" htmlFor="an-month">Month</label><input id="an-month" type="month" className="input" max={thisMonth()} value={month} onChange={(e) => setMonth(e.target.value)} /></div>
        <TeamFilter id="an-team" value={teamId} onChange={setTeamId} />
      </div>

      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Spinner />}
      {data && data.people.length === 0 && <Notice>There are no active employees here yet.</Notice>}
      {data && data.people.length > 0 && (
        <>
          {data.noStartTime > 0 && <Notice kind="warning">{data.noStartTime} of {data.people.length} people have no start time, so they are not counted as late. Set one under <Link className="font-semibold underline" to="/holidays">Holidays &amp; hours</Link>.</Notice>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Figure label="Attendance" value={percent(now.attendanceRate)} now={now.attendanceRate} before={old?.attendanceRate} unit=" points" goodWhen="up" />
            <Figure label="Late arrivals" value={percent(now.lateRate)} now={now.lateRate} before={old?.lateRate} unit=" points" goodWhen="down" />
            <Figure label="Leave" value={`${now.leave} days`} now={now.leave} before={old?.leave} unit=" days" />
            <Figure label="Approved overtime" value={hours(now.overtimeMinutes)} now={now.overtimeMinutes / 60} before={old && old.overtimeMinutes / 60} unit=" h" />
            <Figure label="Worked elsewhere" value={`${now.remote} days`} now={now.remote} before={old?.remote} unit=" days" />
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card title="Attendance and late arrivals" note="Share of working days, month by month">
              <ul className="mb-2 flex gap-5 text-sm text-slate-700">
                <li className="flex items-center gap-2"><span className="h-0.5 w-5" style={{ background: BLUE }} aria-hidden="true" /> Present</li>
                <li className="flex items-center gap-2"><span className="h-0.5 w-5" style={{ background: ORANGE }} aria-hidden="true" /> Late, of the days present</li>
              </ul>
              <div className="h-56" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={shown} margin={{ top: 8, right: 16, bottom: 0, left: -16 }} accessibilityLayer={false}>
                    {GRID}
                    <XAxis dataKey="month" tickFormatter={(m) => monthName(m)} {...AXIS} axisLine={{ stroke: '#c2c2c2' }} padding={{ left: 12, right: 12 }} />
                    <YAxis domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickFormatter={(n) => `${n}%`} {...AXIS} axisLine={false} />
                    <Tooltip content={<Tip format={percent} />} />
                    {[['attendanceRate', 'Present', BLUE], ['lateRate', 'Late', ORANGE]].map(([key, name, color]) => <Line key={key} dataKey={key} name={name} stroke={color} strokeWidth={2} dot={{ r: 4, fill: color, stroke: '#fff', strokeWidth: 2 }} activeDot={{ r: 6 }} isAnimationActive={false} />)}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Approved overtime" note="Hours, month by month">
              <div className="h-[15.75rem]" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={months.map((m) => ({ month: m.month, hours: Math.round(m.overtimeMinutes / 6) / 10 }))} margin={{ top: 8, right: 16, bottom: 0, left: -16 }} accessibilityLayer={false}>
                    {GRID}
                    <XAxis dataKey="month" tickFormatter={(m) => monthName(m)} {...AXIS} axisLine={{ stroke: '#c2c2c2' }} />
                    <YAxis allowDecimals={false} {...AXIS} axisLine={false} />
                    <Tooltip cursor={{ fill: '#f1f5f9' }} content={<Tip format={(n) => `${n} h`} />} />
                    <Bar dataKey="hours" name="Overtime" fill={BLUE} maxBarSize={24} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
          <details className="rounded-2xl border border-slate-200 bg-white px-5 py-3 text-sm">
            <summary className="cursor-pointer font-semibold text-slate-800">The same six months as a table</summary>
            <div className="overflow-x-auto">
              <table className="mt-3 w-full text-right tabular-nums">
                <thead><tr className="border-b border-slate-300 text-slate-700">{['Month', 'Attendance', 'Late', 'Present', 'Absent', 'Leave', 'Elsewhere', 'Overtime'].map((h, i) => <th key={h} scope="col" className={`px-2 py-2 ${i ? '' : 'text-left'}`}>{h}</th>)}</tr></thead>
                <tbody>{months.map((m) => <tr key={m.month} className="border-b border-slate-100"><th scope="row" className="px-2 py-2 text-left font-medium">{monthName(m.month, 'long')}</th><td className="px-2">{percent(m.attendanceRate)}</td><td className="px-2">{percent(m.lateRate)}</td><td className="px-2">{m.present}</td><td className="px-2">{m.absent}</td><td className="px-2">{m.leave}</td><td className="px-2">{m.remote}</td><td className="px-2">{hours(m.overtimeMinutes)}</td></tr>)}</tbody>
              </table>
            </div>
          </details>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card title="When people come late" note={`Number of late arrivals in ${monthName(month, 'long')}, by day and hour of check-in`}><LateTimes cells={data.lateTimes} /></Card>
            <Card title="Teams" note={monthName(month, 'long')}>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="border-b border-slate-300 text-slate-700">{['Team', 'People', 'Attendance', 'Late', 'Leave', 'Overtime'].map((h, i) => <th key={h} scope="col" className={`px-2 py-2 ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
                  <tbody>{data.teams.map((t) => <tr key={t.name} className="border-b border-slate-100 text-right tabular-nums text-slate-700"><th scope="row" className="px-2 py-2.5 text-left font-medium text-slate-900">{t.name}</th><td className="px-2">{t.people}</td><td className="px-2">{percent(t.attendanceRate)}</td><td className="px-2">{percent(t.lateRate)}</td><td className="px-2">{t.leave}</td><td className="px-2">{hours(t.overtimeMinutes)}</td></tr>)}</tbody>
                </table>
              </div>
            </Card>
          </div>
          <Card title="Everyone" note={`${monthName(month, 'long')}. Press a heading to sort.`}><People people={data.people} /></Card>
        </>
      )}
    </div>
  );
}
