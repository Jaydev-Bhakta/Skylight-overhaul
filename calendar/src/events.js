// What an event looks like, and which days it falls on.
import { dayNumber, addDays, addMonths, dateOf } from '../public/dates.js';

// Birthday, puja and school are no longer offered in the form, but events saved with them still work.
export const KINDS = ['birthday', 'gathering', 'puja', 'doctor', 'travel', 'school', 'bill', 'reminder'];
// No type means "guess it from the title". "none" means someone decided it has no type.
export const isKind = (kind) => kind === 'none' || KINDS.includes(kind);
// Shortest gap between two repeats, in days: an event may not run into its own next one.
const GAP = { daily: 1, weekly: 7, monthly: 28, yearly: 365 };

const isDate = (v) => typeof v === 'string' && /^(19|20|21)\d\d-\d\d-\d\d$/.test(v)
  && !Number.isNaN(dayNumber(v)) && dateOf(dayNumber(v)) === v;
const isTime = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

// Codes match the "error.*" words, so the page can explain the problem in either language.
export class BadEvent extends Error {}

export const cleanPeople = (list) => (Array.isArray(list)
  ? [...new Set(list.filter((p) => typeof p === 'string' && /^[a-z0-9_-]{1,60}$/.test(p)))].slice(0, 30)
  : []);

export function cleanEvent(raw) {
  const title = { en: text(raw?.title?.en, 120), gu: text(raw?.title?.gu, 120) };
  const kind = isKind(raw?.kind) ? raw.kind : null;
  if (!title.en && !title.gu && (!kind || kind === 'none')) throw new BadEvent('title');
  if (!isDate(raw.date)) throw new BadEvent('date');
  const endDate = raw.endDate || raw.date;
  if (!isDate(endDate)) throw new BadEvent('date');

  const start = raw.start || null;
  const end = (start && raw.end) || null;
  if ((start && !isTime(start)) || (end && !isTime(end))) throw new BadEvent('time');
  if (endDate < raw.date || (endDate === raw.date && end && end <= start)) throw new BadEvent('order');

  const repeat = Object.hasOwn(GAP, raw.repeat || '') ? raw.repeat : null;
  const repeatUntil = (repeat && raw.repeatUntil) || null;
  if (repeatUntil && (!isDate(repeatUntil) || repeatUntil < raw.date)) throw new BadEvent('until');
  if (repeat && dayNumber(endDate) - dayNumber(raw.date) >= GAP[repeat]) throw new BadEvent('overlap');

  return { title, kind, date: raw.date, endDate, start, end, people: cleanPeople(raw.people), repeat, repeatUntil, note: text(raw.note, 1000) };
}

const monthIndex = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

// The days in a range that an event starts on. Counting always runs from the first date, so a
// monthly event on the 31st returns to the 31st after a shorter month.
function startsBetween(event, from, to) {
  if (!event.repeat) return event.date >= from && event.date <= to ? [event.date] : [];
  let step;
  let n;
  if (event.repeat === 'daily' || event.repeat === 'weekly') {
    const days = GAP[event.repeat];
    step = (i) => addDays(event.date, i * days);
    n = Math.ceil((dayNumber(from) - dayNumber(event.date)) / days);
  } else {
    const months = event.repeat === 'monthly' ? 1 : 12;
    step = (i) => addMonths(event.date, i * months);
    n = Math.floor((monthIndex(from) - monthIndex(event.date)) / months);
  }
  const last = event.repeatUntil && event.repeatUntil < to ? event.repeatUntil : to;
  const found = [];
  for (let i = Math.max(0, n); step(i) <= last; i += 1) {
    if (step(i) >= from && !event.skip?.includes(step(i))) found.push(step(i));
  }
  return found;
}

// One entry for each time an event happens between two dates, both included. "from" and "to" are that entry's own days.
export function occurrences(events, from, to) {
  const list = [];
  for (const { skip, ...event } of events) {
    const length = dayNumber(event.endDate) - dayNumber(event.date);
    for (const day of startsBetween({ ...event, skip }, addDays(from, -length), to)) {
      list.push({ ...event, from: day, to: addDays(day, length) });
    }
  }
  return list.sort(byTime);
}

export const byTime = (a, b) => a.from.localeCompare(b.from) || (a.start || '').localeCompare(b.start || '')
  || (a.title.en || a.title.gu).localeCompare(b.title.en || b.title.gu);
