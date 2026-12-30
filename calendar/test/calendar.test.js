import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanEvent, occurrences, KINDS } from '../src/events.js';
import { EventStore } from '../src/store.js';
import { createCalendar, widget as card } from '../src/server.js';
import { Feeds, mergeDoubles, readLink } from '../src/feeds.js';
import { parseCalendar, calendarOccurrences } from '../src/ical.js';
import { guessType, titleKey } from '../src/types.js';
import { addMonths, timeText } from '../public/dates.js';

const make = (extra = {}) => ({ id: 'a', ...cleanEvent({ title: { en: 'Dinner' }, date: '2027-01-31', ...extra }) });
const days = (event, from, to) => occurrences([event], from, to).map((e) => e.from);
const widget = (events, now) => card(occurrences(events, now.date, '2027-02-14'), now);
const folder = () => mkdtemp(path.join(os.tmpdir(), 'calendar-'));

async function run(t, options = {}) {
  const dir = await folder();
  const store = await new EventStore(dir).load();
  const feeds = await new Feeds(dir, options.fetchFn).load();
  const server = createCalendar({ store, feeds, family: async () => ({ gujaratiDigits: true, profiles: [] }), ...options });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = { 'Content-Type': 'application/json' }) => {
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { code: res.status, body: await res.json() };
  };
  return { store, feeds, dir, call };
}

test('events that make no sense are refused with a reason', () => {
  const code = (extra) => { try { make(extra); return null; } catch (err) { return err.message; } };
  assert.equal(code({ title: {} }), 'title');
  assert.equal(code({ title: {}, kind: 'birthday' }), null);
  assert.equal(code({ date: '2027-02-30' }), 'date');
  assert.equal(code({ date: undefined }), 'date');
  assert.equal(code({ endDate: '2027-01-30' }), 'order');
  assert.equal(code({ start: '18:00', end: '17:00' }), 'order');
  assert.equal(code({ start: '18:00', end: '17:00', endDate: '2027-02-01' }), null);
  assert.equal(code({ start: '25:00' }), 'time');
  assert.equal(code({ repeat: 'daily', endDate: '2027-02-01' }), 'overlap');
  assert.equal(code({ repeat: 'weekly', repeatUntil: '2027-01-01' }), 'until');
});

test('repeating events land on the right days', () => {
  assert.deepEqual(days(make(), '2027-01-01', '2027-12-31'), ['2027-01-31']);
  assert.deepEqual(days(make({ repeat: 'weekly' }), '2027-02-01', '2027-02-15'), ['2027-02-07', '2027-02-14']);
  assert.deepEqual(days(make({ repeat: 'monthly' }), '2027-02-01', '2027-04-30'), ['2027-02-28', '2027-03-31', '2027-04-30']);
  assert.deepEqual(days(make({ date: '2024-02-29', repeat: 'yearly' }), '2027-01-01', '2028-12-31'), ['2027-02-28', '2028-02-29']);
  assert.deepEqual(days(make({ repeat: 'daily', repeatUntil: '2027-02-02' }), '2027-01-01', '2027-03-01'), ['2027-01-31', '2027-02-01', '2027-02-02']);
  assert.deepEqual(days({ ...make({ repeat: 'daily' }), skip: ['2027-02-01'] }, '2027-01-31', '2027-02-02'), ['2027-01-31', '2027-02-02']);
  assert.equal(addMonths('2027-12-31', 2), '2028-02-29');
});

test('a long event shows on a range that starts in its middle', () => {
  const trip = make({ endDate: '2027-02-05' });
  assert.deepEqual(days(trip, '2027-02-03', '2027-02-04'), ['2027-01-31']);
  assert.deepEqual(days(trip, '2027-02-06', '2027-02-10'), []);
  assert.deepEqual(days(make({ date: '2026-01-31', endDate: '2026-02-05', repeat: 'yearly' }), '2027-02-03', '2027-02-04'), ['2027-01-31']);
});

test('the home screen card shows what is next, in both languages', () => {
  const now = { date: '2027-01-31', time: '12:00' };
  const { lines } = widget([
    { ...make({ title: { en: 'Breakfast' }, start: '08:00', end: '09:00' }) },
    { ...make({ title: { en: 'Dinner', gu: 'જમણ' }, start: '18:30' }) },
    { ...make({ title: {}, kind: 'birthday', date: '2027-02-01' }) },
    { ...make({ title: { en: 'Far away' }, date: '2027-06-01' }) },
  ], now);
  assert.deepEqual(lines, [
    { text: { en: 'Dinner', gu: 'જમણ' }, detail: { en: 'Today, 6:30 PM', gu: 'આજે, સાંજે 6:30' }, tone: 'good' },
    { text: { en: 'Birthday', gu: 'જન્મદિવસ' }, detail: { en: 'Tomorrow', gu: 'આવતીકાલે' } },
  ]);
  assert.equal(widget([], now).lines.length, 1);
  assert.equal(timeText('00:15', 'en'), '12:15 AM');
});

test('events can be added, changed and deleted, and survive a restart', async (t) => {
  const { store, call } = await run(t);
  const event = { title: { en: 'Class' }, date: '2027-01-04', repeat: 'weekly' };
  const { body: { id } } = await call('POST', '/api/events', event);
  const list = async () => (await call('GET', '/api/events?from=2027-01-01&to=2027-01-20')).body.events.map((e) => e.from);
  assert.deepEqual(await list(), ['2027-01-04', '2027-01-11', '2027-01-18']);

  await call('DELETE', `/api/events/${id}`, { day: '2027-01-11' });
  await call('PUT', `/api/events/${id}`, { ...event, title: { en: 'Music class' } });
  assert.deepEqual(await list(), ['2027-01-04', '2027-01-18']);
  const again = await new EventStore(path.dirname(store.file)).load();
  assert.equal(again.events[0].title.en, 'Music class');

  assert.equal((await call('DELETE', `/api/events/${id}`, {})).code, 200);
  assert.equal((await call('PUT', `/api/events/${id}`, event)).body.error, 'missing');
  assert.deepEqual(await list(), []);
});

test('bad requests are refused', async (t) => {
  const { call } = await run(t);
  assert.equal((await call('POST', '/api/events', { title: { en: 'x' }, date: '2027-01-04' }, { 'Content-Type': 'text/plain' })).code, 415);
  assert.deepEqual(await call('POST', '/api/events', { date: '2027-01-04' }), { code: 400, body: { error: 'title' } });
  assert.equal((await call('GET', '/api/events?from=2000-01-01&to=2030-01-01')).code, 400);
  assert.equal((await call('GET', '/%2e%2e%2fpackage.json')).code, 404);
});

test('"today" follows the first device\'s time zone, unless one is set', async (t) => {
  const now = () => new Date('2027-01-05T02:00:00Z'); // still January 4 in Chicago
  const event = { title: { en: 'Dinner' }, date: '2027-01-04', timeZone: 'America/Chicago' };
  const detail = async (call) => (await call('GET', '/widget')).body.lines[0].detail?.en;
  const { call } = await run(t, { now });
  await call('POST', '/api/events', event);
  assert.equal(await detail(call), 'Today');
  const fixed = await run(t, { now, timeZone: 'Asia/Kolkata' });
  await fixed.call('POST', '/api/events', event);
  assert.equal(await detail(fixed.call), undefined);
});

test('a damaged file is never replaced by an empty calendar', async () => {
  const dir = await folder();
  await writeFile(path.join(dir, 'calendar.json'), '{"events": [');
  await assert.rejects(new EventStore(dir).load());
});

test('every word exists in both languages', async () => {
  const [en, gu] = await Promise.all(['en', 'gu'].map(async (l) => JSON.parse(await readFile(new URL(`../locales/${l}.json`, import.meta.url), 'utf8'))));
  assert.deepEqual(Object.keys(en).sort(), Object.keys(gu).sort());
  const vars = (s) => (s.match(/\{\w+\}/g) || []).sort();
  for (const key of Object.keys(en)) assert.deepEqual(vars(en[key]), vars(gu[key]), key);
  for (const kind of KINDS) assert.ok(en[`kind.${kind}`], kind);
});

// ---- Google and Apple calendars ----

const ZONE = `BEGIN:VTIMEZONE
TZID:Home Zone
BEGIN:DAYLIGHT
TZOFFSETFROM:-0600
TZOFFSETTO:-0500
DTSTART:20070311T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU
END:DAYLIGHT
BEGIN:STANDARD
TZOFFSETFROM:-0500
TZOFFSETTO:-0600
DTSTART:20071104T020000
RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU
END:STANDARD
END:VTIMEZONE`;
const ics = (...events) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ZONE, ...events.map((e) => `BEGIN:VEVENT\n${e}\nEND:VEVENT`), 'END:VCALENDAR'].join('\n').replace(/\n/g, '\r\n');
const read = (text, from = '2027-01-01', to = '2027-12-31') => calendarOccurrences(parseCalendar(text), from, to, 'America/Chicago');
const GOOGLE = 'https://calendar.google.com/calendar/ical/me%40example.com/private-abc123/basic.ics';
const APPLE = 'webcal://p12-caldav.icloud.com/published/2/abcdef';
const answer = (text) => async () => new Response(text);

test('times from other calendars show on the family clock', () => {
  const times = (e) => read(ics(`UID:1\nSUMMARY:x\n${e}`)).map((o) => [o.from, o.start, o.to, o.end]);
  assert.deepEqual(times('DTSTART:20270105T020000Z\nDTEND:20270105T030000Z'), [['2027-01-04', '20:00', '2027-01-04', '21:00']]);
  assert.deepEqual(times('DTSTART;TZID=Home Zone:20270701T090000\nDTEND;TZID=Home Zone:20270701T093000'), [['2027-07-01', '09:00', '2027-07-01', '09:30']]);
  // A zone that is named but not described in the file.
  assert.deepEqual(times('DTSTART;TZID=America/New_York:20270701T090000\nDURATION:PT1H'), [['2027-07-01', '08:00', '2027-07-01', '09:00']]);
  assert.deepEqual(times('DTSTART;VALUE=DATE:20270704\nDTEND;VALUE=DATE:20270706'), [['2027-07-04', null, '2027-07-05', null]]);
  assert.deepEqual(times('DTSTART;VALUE=DATE:20270704'), [['2027-07-04', null, '2027-07-04', null]]);
  assert.deepEqual(times('DTSTART;TZID=Home Zone:20270701T200000\nDTEND;TZID=Home Zone:20270702T000000'), [['2027-07-01', '20:00', '2027-07-01', null]]);
});

test('repeating events keep their clock time, skipped days and moved days', () => {
  const text = ics(
    'UID:1\nSUMMARY:Class\nDTSTART;TZID=Home Zone:20270301T180000\nDTEND;TZID=Home Zone:20270301T190000\nRRULE:FREQ=WEEKLY;COUNT=5\nEXDATE;TZID=Home Zone:20270308T180000',
    // Moved from March 15 to April 20, after the series has ended, and March 22 was cancelled.
    'UID:1\nSUMMARY:Class (moved)\nRECURRENCE-ID:20270315T230000Z\nDTSTART;TZID=Home Zone:20270420T100000\nDTEND;TZID=Home Zone:20270420T110000',
    'UID:1\nSUMMARY:Class\nSTATUS:CANCELLED\nRECURRENCE-ID;TZID=Home Zone:20270322T180000\nDTSTART;TZID=Home Zone:20270322T180000',
  );
  assert.deepEqual(read(text).map((o) => [o.from, o.start, o.title.en]).sort(), [
    ['2027-03-01', '18:00', 'Class'], ['2027-03-29', '18:00', 'Class'], ['2027-04-20', '10:00', 'Class (moved)'],
  ]);
  assert.deepEqual(read(text, '2027-04-01', '2027-04-30').map((o) => o.from), ['2027-04-20']);
});

test('endless and broken events do not get in the way', () => {
  const text = ics(
    'UID:1\nSUMMARY:Birthday\nDTSTART;VALUE=DATE:19800510\nRRULE:FREQ=YEARLY',
    'UID:2\nSUMMARY:Never\nDTSTART:20260101T000000Z\nRRULE:FREQ=SECONDLY',
    'UID:3\nSUMMARY:No start',
  );
  assert.deepEqual(read(text).map((o) => [o.from, o.title.en]), [['2027-05-10', 'Birthday']]);
});

test('only Google and Apple calendar links are accepted', () => {
  assert.equal(readLink(GOOGLE).kind, 'google');
  assert.equal(readLink(APPLE).url.protocol, 'https:');
  for (const bad of ['', 'http://192.168.1.1/x', 'https://calendar.google.com.evil.example/calendar/ical/x', 'https://calendar.google.com/calendar/embed?src=x',
    'https://user@p1-caldav.icloud.com/published/2/x', 'https://evilicloud.com/published/2/x', 'file:///etc/passwd']) assert.equal(readLink(bad), null, bad);
});

test('a calendar can be connected and disconnected, and its link stays on the server', async (t) => {
  const { call, dir } = await run(t, { fetchFn: answer(ics('UID:1\nSUMMARY:Flight\nDTSTART:20270105T020000Z')), now: () => new Date('2027-01-04T12:00:00Z') });
  const added = await call('POST', '/api/calendars', { url: GOOGLE, name: 'Work', people: ['me'], timeZone: 'America/Chicago' });
  assert.equal(added.code, 200);
  const list = await call('GET', '/api/calendars');
  assert.equal(list.body.calendars[0].name, 'Work');
  assert.ok(!JSON.stringify([added, list]).includes('abc123'));

  const events = async () => (await call('GET', '/api/events?from=2027-01-01&to=2027-01-31')).body.events;
  const [flight] = await events();
  assert.deepEqual([flight.from, flight.start, flight.source, flight.people], ['2027-01-04', '20:00', 'Work', ['me']]);
  assert.equal((await call('GET', '/widget')).body.lines[0].detail.en, 'Today, 8:00 PM');
  assert.equal((await call('POST', '/api/calendars', { url: GOOGLE, name: 'Again' })).body.error, 'twice');

  // After a restart without internet, the last copy is still there.
  const offline = await new Feeds(dir, async () => { throw new TypeError('fetch failed'); }).load();
  await offline.refresh();
  assert.equal(offline.list()[0].failed, true);
  assert.equal(offline.occurrences('2027-01-01', '2027-01-31', 'UTC').length, 1);

  assert.equal((await call('DELETE', `/api/calendars/${added.body.id}`, {})).code, 200);
  assert.deepEqual(await events(), []);
});

test('links that fail are refused, and redirects cannot leave Google or Apple', async (t) => {
  const visited = [];
  const { call } = await run(t, {
    fetchFn: async (url) => {
      visited.push(url);
      return url === GOOGLE ? new Response(null, { status: 302, headers: { location: 'http://192.168.1.1/' } }) : new Response('<html>Sign in</html>');
    },
  });
  const error = async (url, name = 'x') => (await call('POST', '/api/calendars', { url, name })).body.error;
  assert.equal(await error('http://192.168.1.1/'), 'link');
  assert.equal(await error(GOOGLE, ''), 'name');
  assert.equal(await error(GOOGLE), 'read');
  assert.equal(await error(APPLE), 'read');
  assert.deepEqual(visited, [GOOGLE, APPLE.replace('webcal', 'https')]);
});

test('an event that is in two calendars shows once', () => {
  const event = (people, source) => ({ uid: '1', title: { en: 'Dinner', gu: '' }, from: '2027-01-01', to: '2027-01-01', start: null, people, source });
  assert.deepEqual(mergeDoubles([event(['me'], 'Mine'), event(['mom'], 'Hers')]).map((e) => [e.people, e.source]), [[['me', 'mom'], 'Mine, Hers']]);
  assert.deepEqual(mergeDoubles([event(['me'], 'Mine'), event([], 'All')])[0].people, []);
});

// ---- Event types ----

test('types are recognized from the title', () => {
  const expected = {
    bill: ['Bill: Phone company $40.00', 'Electric bill', 'Car loan payment', 'Old: Health plan premium', 'Pay rent', 'Bill: dentist', 'વીજળીનું બિલ'],
    travel: ['Flight to Denver (XY 123)', 'Beach vacation', 'Stay at Grand Hotel', 'મુંબઈની ફ્લાઇટ'],
    birthday: ["Bill's birthday", 'Happy birthday!', 'Asha bday', 'દાદાનો જન્મદિવસ'],
    doctor: ['Dr. Lee', 'Dentist', 'Annual check-up', 'આંખના ડૉક્ટર'],
    gathering: ["Sam's birthday dinner", 'Dinner with Bill', 'Game night', 'લગ્ન'],
    reminder: ['Pick up birthday cake', 'Library books due', 'Trash day'],
    null: ['Bill', 'Call Bill', 'Sam Lee', 'Soccer', 'Strip lights', 'Partying planner', ''],
  };
  for (const [type, titles] of Object.entries(expected)) for (const title of titles) assert.equal(String(guessType({ titles: [title] })), type, title);
  assert.equal(guessType({ titles: ['Sam Lee'], calendar: 'Birthdays' }), 'birthday');
  assert.equal(titleKey('Bill: Phone $40.00 (auto)'), titleKey('Bill: Phone $41.50 (auto)'));
});

test('a chosen type wins over the guess and is remembered by title', async (t) => {
  const { call } = await run(t, { fetchFn: answer(ics('UID:1\nSUMMARY:Sam Lee\nDTSTART;VALUE=DATE:20270105', 'UID:2\nSUMMARY:Flight\nDTSTART;VALUE=DATE:20270106')) });
  await call('POST', '/api/calendars', { url: GOOGLE, name: 'Mine' });
  await call('POST', '/api/events', { title: { en: 'Dentist' }, date: '2027-01-07' });
  await call('POST', '/api/events', { title: { en: 'Trip hazard talk' }, kind: 'none', date: '2027-01-08' });
  const types = async () => (await call('GET', '/api/events?from=2027-01-01&to=2027-01-31')).body.events.map((e) => e.type);
  assert.deepEqual(await types(), [null, 'travel', 'doctor', null]);
  await call('PUT', '/api/connected-events', { title: 'Sam Lee', kind: 'doctor' });
  await call('PUT', '/api/connected-events', { title: 'Flight', kind: 'none' });
  assert.deepEqual(await types(), ['doctor', null, 'doctor', null]);
  await call('PUT', '/api/connected-events', { title: 'Flight', kind: null });
  assert.deepEqual(await types(), ['doctor', 'travel', 'doctor', null]);
  assert.equal((await call('PUT', '/api/connected-events', { title: 'Flight', kind: 'nonsense' })).code, 400);
});

test('medical appointments are recognized from the place and notes', () => {
  const type = (title, ...details) => guessType({ titles: [title], details });
  for (const detail of ['Riverside Hospital, 12 Main St', 'Lakeview Medical Center', '3rd floor, Cardiology', 'With Dr. Rivera', 'Provider: Dr Rivera',
    'Jane Rivera, M.D.', '<p>Arrive early.</p><b>MyChart</b> visit', 'શહેરની હોસ્પિટલ']) assert.equal(type('Sam', detail), 'doctor', detail);
  for (const detail of ['500 Oak Dr Apt 4', '12 Elm Dr, Baltimore, MD 21201', 'Please be patient', 'Join: https://example.com/hospital/1', '']) assert.equal(type('Sam', detail), null, detail);
  assert.equal(type('Reminder: Sam', 'Riverside Hospital'), 'doctor');
  assert.equal(type('Bill: phone', 'Riverside Hospital'), 'bill');
  assert.equal(type('Flight to Denver', 'Medical assistance on request'), 'travel');
});

test('birthdays and "Bill:" events from other calendars are left out, and private notes stay on the server', async (t) => {
  const { store, call } = await run(t, {
    fetchFn: answer(ics(
      "UID:1\nSUMMARY:Asha's birthday\nDTSTART;VALUE=DATE:20270105\nRRULE:FREQ=YEARLY",
      'UID:2\nSUMMARY:Sam Lee\nLOCATION:Room 4\nDESCRIPTION:Riverside Hospital\\, secret-note\nDTSTART;VALUE=DATE:20270106',
      "UID:3\nSUMMARY:Asha's birthday party\nDTSTART;VALUE=DATE:20270107",
      'UID:4\nSUMMARY:Bill: Phone $40.00\nDTSTART;VALUE=DATE:20270105\nRRULE:FREQ=WEEKLY',
      'UID:5\nSUMMARY:bill : Water\nDTSTART;VALUE=DATE:20270105',
      'UID:6\nSUMMARY:Water bill\nDTSTART;VALUE=DATE:20270108',
    )),
    now: () => new Date('2027-01-04T12:00:00Z'),
  });
  await call('POST', '/api/calendars', { url: GOOGLE, name: 'Mine' });
  await store.setType(titleKey('Sam Lee'), 'birthday'); // Chosen before birthdays were dropped.
  const { events } = (await call('GET', '/api/events?from=2027-01-01&to=2027-01-31')).body;
  assert.deepEqual(events.map((e) => [e.title.en, e.type]), [['Sam Lee', 'doctor'], ["Asha's birthday party", 'gathering'], ['Water bill', 'bill']]);
  const card = (await call('GET', '/widget')).body;
  assert.deepEqual(card.lines.map((l) => l.text.en), ['Sam Lee', "Asha's birthday party", 'Water bill']);
  assert.ok(!JSON.stringify([events, card]).includes('secret-note'));
});

test('a connected event can be moved to someone else, and stays there', async (t) => {
  const feed = ics('UID:visit\nSUMMARY:Checkup\nDTSTART;VALUE=DATE:20270105\nRRULE:FREQ=WEEKLY;COUNT=2', 'UID:other\nSUMMARY:Checkup\nDTSTART;VALUE=DATE:20270106');
  const { call, feeds, dir } = await run(t, { fetchFn: answer(feed) });
  await call('POST', '/api/calendars', { url: GOOGLE, name: 'Mine', people: ['me'] });
  await call('POST', '/api/calendars', { url: APPLE, name: 'Hers', people: ['sister'] });
  const people = async () => (await call('GET', '/api/events?from=2027-01-01&to=2027-01-31')).body.events.map((e) => [e.uid, e.people]);
  assert.deepEqual(await people(), [['visit', ['me', 'sister']], ['other', ['me', 'sister']], ['visit', ['me', 'sister']]]);
  assert.equal((await call('PUT', '/api/connected-events', { uid: 'visit', people: ['mom', 'dad'] })).code, 200);
  const moved = [['visit', ['mom', 'dad']], ['other', ['me', 'sister']], ['visit', ['mom', 'dad']]];
  assert.deepEqual(await people(), moved);
  await feeds.refresh();
  assert.deepEqual(await people(), moved);
  assert.deepEqual((await new EventStore(dir).load()).people, { visit: ['mom', 'dad'] });
  assert.equal((await call('PUT', '/api/connected-events', { people: ['mom'] })).code, 400);
});
