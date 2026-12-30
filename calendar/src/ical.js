// Reads the calendar files that Google and Apple publish, and works out which days their events fall on.
import ICAL from 'ical.js';
import { dayNumber, addDays } from '../public/dates.js';
import { clockIn, goodZone, momentOf } from './clock.js';

const MAX_REPEATS = 20000; // Stops a runaway rule. Fifty years of a daily event fits.
const pad = (n, size = 2) => String(n).padStart(size, '0');
const dateIn = (t) => `${pad(t.year, 4)}-${pad(t.month)}-${pad(t.day)}`;
const timeIn = (t) => `${pad(t.hour)}:${pad(t.minute)}`;

// Which repeat of an event this is, comparable between an event and its changed copies.
const repeatKey = (t) => (t.isDate ? dateIn(t) : String(t.toUnixTime()));

export function parseCalendar(text) {
  const calendar = new ICAL.Component(ICAL.parse(text));
  if (calendar.name !== 'vcalendar') throw new Error('not a calendar');
  const events = [];
  const changed = new Map(); // uid -> repeats that were moved or edited, listed as events of their own
  for (const component of calendar.getAllSubcomponents('vevent')) {
    // One odd event should not hide the rest of the calendar.
    try {
      const start = component.getFirstProperty('dtstart');
      const event = new ICAL.Event(component, { exceptions: [] });
      if (!start || !event.startDate) continue;
      const uid = event.uid || '';
      if (event.recurrenceId) changed.set(uid, (changed.get(uid) || new Set()).add(repeatKey(event.recurrenceId)));
      if (component.getFirstPropertyValue('status') === 'CANCELLED') continue;
      events.push({
        uid,
        event,
        zone: goodZone(start.getFirstParameter('tzid')),
        repeats: !event.recurrenceId && event.isRecurring(),
        title: String(event.summary || '').trim().slice(0, 200),
        place: String(event.location || '').trim().slice(0, 300),
        notes: String(event.description || '').slice(0, 20000),
      });
    } catch (err) {
      console.error(`Skipped an event that could not be read: ${err.name}`);
    }
  }
  return { events, changed };
}

// A time as the family's clock shows it. "zone" helps when the file names a time zone without describing it.
function local(t, zone, timeZone) {
  if (t.isDate) return { date: dateIn(t), time: null };
  const floating = !t.zone || t.zone === ICAL.Timezone.localTimezone;
  if (floating && !zone) return { date: dateIn(t), time: timeIn(t) };
  return clockIn(timeZone, new Date(floating ? momentOf(dateIn(t), timeIn(t), zone) : t.toUnixTime() * 1000));
}

function entry({ uid, title, place, notes, zone }, startDate, endDate, timeZone) {
  const start = local(startDate, zone, timeZone);
  const end = local(endDate, zone, timeZone);
  let to = end.date;
  // Files give the end of an all-day event as the day after it, and a party until midnight as 00:00 the next day.
  if (to > start.date && (!end.time || end.time === '00:00')) {
    to = addDays(to, -1);
    end.time = null;
  }
  if (to < start.date) to = start.date;
  return {
    uid,
    title: { en: title, gu: '' },
    from: start.date,
    to,
    start: start.time,
    end: start.time && end.time && (to > start.date || end.time > start.time) ? end.time : null,
    place,
    notes,
  };
}

export function calendarOccurrences({ events, changed }, from, to, timeZone) {
  const found = [];
  const keep = (e) => { if (e.from <= to && e.to >= from) found.push(e); };
  const stop = addDays(to, 2); // Another time zone can be a day ahead.
  for (const item of events) {
    try {
      if (!item.repeats) {
        keep(entry(item, item.event.startDate, item.event.endDate, timeZone));
        continue;
      }
      const repeats = item.event.iterator();
      for (let i = 0; i < MAX_REPEATS; i += 1) {
        const start = repeats.next();
        if (!start || dateIn(start) > stop) break;
        // Far from the days wanted: skip the slower work.
        if (dayNumber(dateIn(start)) + item.event.duration.toSeconds() / 86400 < dayNumber(from) - 2) continue;
        if (changed.get(item.uid)?.has(repeatKey(start))) continue;
        const end = start.clone();
        end.addDuration(item.event.duration);
        keep(entry(item, start, end, timeZone));
      }
    } catch (err) {
      console.error(`Skipped an event that could not be worked out: ${err.name}`);
    }
  }
  return found;
}
