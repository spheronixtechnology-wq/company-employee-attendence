'use strict';

/**
 * Date and time helpers for the Ops Portal. Days are 'YYYY-MM-DD' strings in the ops timezone,
 * times are 'HH:MM' (24-hour). Weeks are ISO weeks ('2026-W52', Monday to Sunday).
 */
const { FIXED_HOLIDAYS, VARIABLE_HOLIDAYS, parseExtraHolidays } = require('../../config/holidays');

const pad = (n) => String(n).padStart(2, '0');

/** Current day, time and weekday in `tz`. */
const nowIn = (tz, date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(date);
  const p = {};
  for (const x of parts) p[x.type] = x.value;
  const day = `${p.year}-${p.month}-${p.day}`;
  return { day, hhmm: `${p.hour}:${p.minute}`, weekday: weekdayOf(day) };
};

/** 0 = Sunday ... 6 = Saturday, for a 'YYYY-MM-DD' day. */
const weekdayOf = (day) => new Date(`${day}T12:00:00Z`).getUTCDay();

const addDays = (day, n) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** The instant a day starts in `tz`. */
const zonedStart = (day, tz) => {
  const guess = new Date(`${day}T00:00:00Z`);
  const local = nowIn(tz, guess);
  return new Date(2 * guess - new Date(`${local.day}T${local.hhmm}:00Z`));
};

const daysBetween = (from, to) => {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
};

const isHoliday = (day) =>
  FIXED_HOLIDAYS.includes(day.slice(5)) ||
  (VARIABLE_HOLIDAYS[Number(day.slice(0, 4))] || []).includes(day) ||
  parseExtraHolidays().includes(day);

const isWorkingDay = (day, workingDays) => workingDays.includes(weekdayOf(day)) && !isHoliday(day);

const workingDaysIn = (from, to, workingDays) => daysBetween(from, to).filter((d) => isWorkingDay(d, workingDays));

/** 'HH:MM' strings compare correctly as text. */
const isAfter = (hhmm, deadline) => hhmm > deadline;

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** ISO week key for a day, e.g. '2026-W52'. */
const weekKeyOf = (day) => {
  const d = new Date(`${day}T12:00:00Z`);
  const wd = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - wd);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1, 12));
  const week = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${pad(week)}`;
};

/** Monday and Sunday of an ISO week key. */
const weekRange = (weekKey) => {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekKey);
  if (!m) throw new Error(`Bad week "${weekKey}". Use the form 2026-W52.`);
  const jan4 = new Date(Date.UTC(Number(m[1]), 0, 4, 12));
  const wd = jan4.getUTCDay() || 7;
  jan4.setUTCDate(jan4.getUTCDate() - wd + 1 + (Number(m[2]) - 1) * 7);
  const from = jan4.toISOString().slice(0, 10);
  return { from, to: addDays(from, 6) };
};

const monthKeyOf = (day) => day.slice(0, 7);

const monthRange = (monthKey) => {
  if (!/^\d{4}-\d{2}$/.test(monthKey)) throw new Error(`Bad month "${monthKey}". Use the form 2026-12.`);
  const [y, m] = monthKey.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${monthKey}-01`, to: `${monthKey}-${pad(last)}` };
};

/** Range for a score period: day 'YYYY-MM-DD', week 'YYYY-Www', month 'YYYY-MM'. */
const periodRange = (period, key) => {
  if (period === 'day') return { from: key, to: key };
  if (period === 'week') return weekRange(key);
  if (period === 'month') return monthRange(key);
  throw new Error(`Unknown period "${period}".`);
};

const periodKeyOf = (period, day) => (period === 'day' ? day : period === 'week' ? weekKeyOf(day) : monthKeyOf(day));

/** UTC instants for the start and end of a local day (works for any fixed-offset or DST zone well enough at noon anchors). */
const dayBoundsUtc = (day, tz) => {
  const offsetMin = tzOffsetMinutes(tz, new Date(`${day}T12:00:00Z`));
  const start = new Date(Date.parse(`${day}T00:00:00Z`) - offsetMin * 60000);
  const end = new Date(start.getTime() + 86400000 - 1);
  return { start, end };
};

const tzOffsetMinutes = (tz, date) => {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date)) p[x.type] = x.value;
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((asUtc - date.getTime()) / 60000);
};

/** Local 'HH:MM' of an instant. */
const hhmmOf = (date, tz) => nowIn(tz, date).hhmm;

module.exports = {
  zonedStart,
  nowIn,
  weekdayOf,
  addDays,
  daysBetween,
  isHoliday,
  isWorkingDay,
  workingDaysIn,
  isAfter,
  toMinutes,
  weekKeyOf,
  weekRange,
  monthKeyOf,
  monthRange,
  periodRange,
  periodKeyOf,
  dayBoundsUtc,
  hhmmOf,
};
