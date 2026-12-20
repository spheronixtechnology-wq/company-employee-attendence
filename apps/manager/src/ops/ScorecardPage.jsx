// Generated from apps/ops-ui by scripts/sync-ops-ui.js. Edit the file in apps/ops-ui, then run: npm run sync:ops-ui
import { useState } from 'react';
import { Trophy, FileDown, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import api from '../lib/api';
import { useLoad, errText, Spinner, Notice, BandBadge, fmtPart, keyFor, shiftKey, download } from './opsUi';

const CHECK_LABELS = { demoPass: 'Friday demo passed', sprintGoalHit: 'Sprint goal hit', contentOnSchedule: 'Content on schedule', reworkFree: 'No rework needed' };

const Trend = ({ now, before }) => {
  if (now === null || now === undefined || before === null || before === undefined) return <span className="text-xs text-slate-400">–</span>;
  const d = Math.round(now - before);
  if (d === 0) return <Minus size={14} className="text-slate-400" />;
  return d > 0 ? (
    <span className="text-xs text-emerald-700 flex items-center gap-0.5">
      <TrendingUp size={14} /> +{d}
    </span>
  ) : (
    <span className="text-xs text-rose-700 flex items-center gap-0.5">
      <TrendingDown size={14} /> {d}
    </span>
  );
};

const WeeklyTicks = ({ card, onSaved }) => {
  const { data, reload } = useLoad(`/ops/team/weekly-checks?week=${card.key}`);
  const [error, setError] = useState(null);
  const byUser = new Map((data?.rows || []).map((r) => [String(r.userId), r.checks || {}]));

  const toggle = async (userId, key, value) => {
    setError(null);
    try {
      await api.put('/ops/team/weekly-checks', { userId, weekKey: card.key, checks: { [key]: value } });
      await reload();
      onSaved();
    } catch (err) {
      setError(errText(err));
    }
  };

  return (
    <div className="card space-y-3">
      <div>
        <h2 className="font-semibold text-slate-900">Weekly ticks ({card.key})</h2>
        <p className="text-xs text-slate-500">Yes/no items only a person can judge. They feed Quality and Results.</p>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      <div className="space-y-2">
        {card.rows.map((r) => {
          const keys = card.weeklyChecks[r.role] || [];
          if (!keys.length) return null;
          const mine = byUser.get(String(r.user._id)) || {};
          return (
            <div key={r.user._id} className="flex flex-wrap items-center gap-3 text-sm">
              <span className="w-40 font-medium text-slate-800">{r.user.name}</span>
              {keys.map((k) => (
                <div key={k} className="flex items-center gap-1 text-xs">
                  <span className="text-slate-600 mr-1">{CHECK_LABELS[k] || k}</span>
                  {[
                    [true, 'Yes', 'badge-success'],
                    [false, 'No', 'badge-danger'],
                  ].map(([v, label, cls]) => (
                    <button key={label} type="button" className={mine[k] === v ? cls : 'badge-gray'} aria-pressed={mine[k] === v} onClick={() => toggle(r.user._id, k, mine[k] === v ? null : v)}>
                      {label}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default function ScorecardPage() {
  const [period, setPeriod] = useState('week');
  const [key, setKey] = useState(keyFor('week'));
  const { data, error, loading, reload } = useLoad(`/ops/team/scorecard?period=${period}&key=${key}`);
  const [pdfError, setPdfError] = useState(null);
  const month = period === 'month' ? key : (period === 'day' ? key : keyFor('day')).slice(0, 7);

  const changePeriod = (p) => {
    setPeriod(p);
    setKey(keyFor(p));
  };

  return (
    <div className="page-container space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Trophy className="text-violet-600" />
        <div className="flex-1">
          <h1 className="page-title">Scorecard</h1>
          <p className="page-subtitle">Scores come from system data: attendance, verified work, quality signals and results.</p>
        </div>
        <select className="input py-2 w-auto" value={period} onChange={(e) => changePeriod(e.target.value)} aria-label="Period">
          <option value="day">Day</option>
          <option value="week">Week</option>
          <option value="month">Month</option>
        </select>
        <div className="flex items-center gap-1">
          <button type="button" className="btn-ghost px-3" onClick={() => setKey(shiftKey(period, key, -1))} aria-label="Previous">
            ‹
          </button>
          <span className="text-sm font-medium text-slate-700 w-24 text-center">{key}</span>
          <button type="button" className="btn-ghost px-3" onClick={() => setKey(shiftKey(period, key, 1))} aria-label="Next">
            ›
          </button>
        </div>
        <button type="button" className="btn-ghost" onClick={() => download(`/ops/team/report.pdf?month=${month}`, `ops-report-${month}.pdf`).catch((e) => setPdfError(errText(e)))}>
          <FileDown size={16} /> {month} PDF
        </button>
      </div>
      {pdfError && <Notice kind="error">{pdfError}</Notice>}
      {loading && !data && <Spinner label="Calculating scores…" />}
      {error && <Notice kind="error">{error}</Notice>}

      {data && (
        <>
          <div className="card p-0 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="p-3">Person</th>
                  <th className="p-3 text-center">Attendance</th>
                  <th className="p-3 text-center">Output</th>
                  <th className="p-3 text-center">Quality</th>
                  <th className="p-3 text-center">Results</th>
                  <th className="p-3 text-center">Score</th>
                  <th className="p-3 text-center">vs {data.previousKey}</th>
                  <th className="p-3">Details</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r) => (
                  <tr key={r.user._id} className="border-b border-slate-100">
                    <td className="p-3">
                      <div className="font-medium text-slate-900">{r.user.name}</div>
                      <div className="text-xs text-slate-500">
                        {r.user.team || 'No team'} · {r.role}
                      </div>
                    </td>
                    {['attendance', 'output', 'quality', 'results'].map((k) => (
                      <td key={k} className="p-3 text-center" title={`Weight ${r.weights[k]}%`}>
                        {fmtPart(r.parts[k])}
                        <div className="text-[10px] text-slate-400">{r.weights[k]}%</div>
                      </td>
                    ))}
                    <td className="p-3 text-center">
                      <BandBadge band={r.band} total={r.total} />
                    </td>
                    <td className="p-3">
                      <div className="flex justify-center">
                        <Trend now={r.total} before={r.previousTotal} />
                      </div>
                    </td>
                    <td className="p-3 text-xs text-slate-600 whitespace-nowrap">
                      {r.details.presentDays}/{r.details.workingDays} days
                      {r.details.leaveDays ? ` (+${r.details.leaveDays} leave)` : ''} · {r.details.verified}✓ {r.details.review} review {r.details.flagged} flagged
                      {r.details.ciFirstPass && ` · CI first run ${r.details.ciFirstPass}`}
                      {r.role === 'marketing' && ` · ${r.details.calls} calls · ${r.details.admissions} admissions`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-slate-500">
            Bands: green {data.bands.green}+, yellow {data.bands.yellow} to {data.bands.green - 1}, red below {data.bands.yellow}. A part shown as "–" has no data yet and is left out of the score.
          </p>
          {period === 'week' && <WeeklyTicks card={data} onSaved={reload} />}
        </>
      )}
    </div>
  );
}
