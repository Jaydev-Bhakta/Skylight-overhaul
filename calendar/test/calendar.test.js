import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanEvent, occurrences, KINDS } from '../src/events.js';
import { EventStore } from '../src/store.js';
import { createCalendar, widget } from '../src/server.js';
import { addMonths, timeText } from '../public/dates.js';

const make = (extra = {}) => ({ id: 'a', ...cleanEvent({ title: { en: 'Dinner' }, date: '2027-01-31', ...extra }) });
const days = (event, from, to) => occurrences([event], from, to).map((e) => e.from);
const folder = () => mkdtemp(path.join(os.tmpdir(), 'calendar-'));

async function run(t, options = {}) {
  const store = await new EventStore(await folder()).load();
  const server = createCalendar({ store, family: async () => ({ gujaratiDigits: true, profiles: [] }), ...options });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, url, body, headers = { 'Content-Type': 'application/json' }) => {
    const res = await fetch(base + url, { method, headers, body: body && JSON.stringify(body) });
    return { code: res.status, body: await res.json() };
  };
  return { store, call };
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
  const now = { today: '2027-01-31', time: '12:00' };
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
