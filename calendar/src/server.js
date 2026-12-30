import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addDays, dayNumber, dateText, timeText } from '../public/dates.js';
import { guessType, titleKey } from './types.js';
import { BadEvent, byTime, cleanEvent, cleanPeople, isKind, occurrences } from './events.js';
import { EventStore } from './store.js';
import { BadLink, Feeds, mergeDoubles } from './feeds.js';
import { clockIn, goodZone } from './clock.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};
const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};
const words = Object.fromEntries(['en', 'gu'].map((lang) => [lang, JSON.parse(readFileSync(path.join(ROOT, `locales/${lang}.json`), 'utf8'))]));
const bothLangs = (make) => ({ en: make('en'), gu: make('gu') });

const DATE = /^\d{4}-\d\d-\d\d$/;
const MAX_RANGE_DAYS = 400;
const CARD_DAYS = 14;
const REFRESH_MS = 15 * 60 * 1000;

// What the family does not want to see here from Google and Apple: birthdays, and anything titled "Bill: ...".
const isUnwanted = (event) => event.type === 'birthday' || /^\s*bill\s*:/i.test(event.title.en);

const titleIn = (event, lang) => event.title[lang] || event.title.en || event.title.gu
  || words[lang][event.kind ? `kind.${event.kind}` : 'untitled'];

// The home screen card: the next few of the coming events.
export function widget(coming, { date: today, time }) {
  const next = coming
    .filter((e) => e.to > today || !e.start || (e.end || e.start) > time || (!e.end && e.start === time))
    .slice(0, 4);
  if (!next.length) return { lines: [{ text: bothLangs((l) => words[l]['widget.empty']) }] };
  return {
    lines: next.map((e) => {
      const away = dayNumber(e.from) - dayNumber(today);
      const day = (l) => (away <= 0 ? words[l].today : away === 1 ? words[l].tomorrow : dateText(e.from, l, { weekday: 'short', month: 'short', day: 'numeric' }));
      return {
        text: bothLangs((l) => titleIn(e, l)),
        // On the later days of a long event, its first day's start time would mislead.
        detail: bothLangs((l) => (e.start && away >= 0 ? `${day(l)}, ${timeText(e.start, l)}` : day(l))),
        ...(away <= 0 ? { tone: 'good' } : {}),
      };
    }),
  };
}

// Names and colors come from the hub, so the family is set up in one place.
export function familyFrom(url) {
  let known = { gujaratiDigits: true, profiles: [] };
  let at = 0;
  return async () => {
    if (Date.now() - at < 60000) return known;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (!res.ok) throw new Error(`the hub answered ${res.status}`);
      const { gujaratiDigits, profiles } = await res.json();
      known = { gujaratiDigits, profiles: profiles.map(({ id, name, color }) => ({ id, name, color })) };
      at = Date.now();
    } catch (err) {
      console.error(`Could not get the family from the hub, using the last known one: ${err.message}`);
      at = Date.now() - 50000; // Try again in 10 seconds.
    }
    return known;
  };
}

export function createCalendar({ store, feeds, family, timeZone = null, now = () => new Date() }) {
  const zone = () => timeZone || store.timeZone || 'UTC';
  // "kind" is what someone chose and "type" is what to show.
  function withType(event) {
    const { types, people } = store;
    const key = event.source && titleKey(event.title.en);
    let kind = event.source ? (Object.hasOwn(types, key) ? types[key] : null) : event.kind;
    // Birthday used to be a choice. It would hide a Google or Apple event now, so the guess decides instead.
    if (event.source && kind === 'birthday') kind = null;
    // The notes of a Google or Apple event can be private, so they are only read here and never sent to a page.
    const { notes, ...shown } = event;
    const guess = () => guessType({ titles: [event.title.en, event.title.gu], details: [event.place, notes || event.note], calendar: event.source });
    if (event.source && Object.hasOwn(people, event.uid)) shown.people = people[event.uid];
    return { ...shown, kind, type: kind === 'none' ? null : kind || guess() };
  }
  const between = (from, to) => mergeDoubles([...occurrences(store.events, from, to), ...feeds.occurrences(from, to, zone())])
    .sort(byTime).map(withType)
    .filter((event) => !(event.source && isUnwanted(event)));

  const send = (res, code, type, body) => {
    res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(body);
  };
  const json = (res, code, body) => send(res, code, TYPES['.json'], JSON.stringify(body));

  async function readJson(req) {
    const parts = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 32 * 1024) return null;
      parts.push(chunk);
    }
    try { return JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return null; }
  }

  async function sendFile(res, pathname) {
    const [dir, rel] = pathname.startsWith('/locales/')
      ? [path.join(ROOT, 'locales'), pathname.slice('/locales/'.length)]
      : [path.join(ROOT, 'public'), pathname === '/' ? 'index.html' : pathname.slice(1)];
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return json(res, 404, { error: 'missing' });
    const data = await readFile(file).catch(() => null);
    if (!data) return json(res, 404, { error: 'missing' });
    const ext = path.extname(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.woff2' ? 'public, max-age=604800' : 'no-cache',
    });
    return res.end(data);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://calendar');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/healthz') return json(res, 200, { ok: true });
    if (pathname === '/widget') {
      const clock = clockIn(zone(), now());
      return json(res, 200, widget(between(clock.date, addDays(clock.date, CARD_DAYS)), clock));
    }
    if (pathname === '/api/family') return json(res, 200, await family());

    if (pathname === '/api/events' && req.method === 'GET') {
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      const days = DATE.test(from) && DATE.test(to) ? dayNumber(to) - dayNumber(from) : NaN;
      if (!(days >= 0 && days <= MAX_RANGE_DAYS)) return json(res, 400, { error: 'date' });
      return json(res, 200, { events: between(from, to) });
    }

    if (pathname === '/api/calendars' && req.method === 'GET') return json(res, 200, { calendars: feeds.list() });

    // What someone changed here about a Google or Apple event: its type, who it is for, or both.
    if (pathname === '/api/connected-events' && req.method === 'PUT') {
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
      const body = await readJson(req);
      const key = typeof body?.title === 'string' ? titleKey(body.title.slice(0, 200)) : '';
      const setsType = body?.kind !== undefined;
      const setsPeople = body?.people !== undefined;
      if (setsType && !(key && (body.kind === null || isKind(body.kind)))) return json(res, 400, { error: 'title' });
      if (setsPeople && !(typeof body.uid === 'string' && body.uid && body.uid.length <= 1000 && Array.isArray(body.people))) return json(res, 400, { error: 'title' });
      if (setsType) await store.setType(key, body.kind);
      if (setsPeople) await store.setPeople(body.uid, cleanPeople(body.people));
      return json(res, 200, { ok: true });
    }

    const match = pathname.match(/^\/api\/(events|calendars)(?:\/([a-f0-9-]+))?$/);
    const id = match?.[2];
    if (match && (!id ? ['POST'] : match[1] === 'events' ? ['PUT', 'DELETE'] : ['DELETE']).includes(req.method)) {
      // Requiring JSON makes browsers block these calls from other sites.
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
      const body = await readJson(req);
      let done;
      if (match[1] === 'calendars') {
        if (id) return await feeds.remove(id) ? json(res, 200, { id }) : json(res, 404, { error: 'missing' });
        done = await feeds.add(body);
        await store.setTimeZone(goodZone(body.timeZone));
      } else if (req.method === 'DELETE') {
        const day = body?.day;
        if (day !== undefined && !DATE.test(day)) return json(res, 400, { error: 'date' });
        done = await (day ? store.skip(id, day) : store.remove(id));
      } else {
        const event = cleanEvent(body);
        done = await (id ? store.update(id, event) : store.add(event, goodZone(body.timeZone)));
      }
      return done ? json(res, 200, { id: done.id }) : json(res, 404, { error: 'missing' });
    }

    if (req.method === 'GET') return sendFile(res, pathname);
    return json(res, 405, { error: 'method not allowed' });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      if (res.headersSent) return res.destroy();
      if (err instanceof BadEvent || err instanceof BadLink) return json(res, 400, { error: err.message });
      if (err instanceof URIError || err.code === 'ERR_INVALID_URL') return json(res, 400, { error: 'bad address' });
      console.error(err);
      return json(res, 500, { error: 'server' });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const dir = env.DATA_DIR || '/data';
  const store = await new EventStore(dir).load();
  const feeds = await new Feeds(dir).load();
  const timeZone = goodZone(env.FAMILY_TIMEZONE);
  if (env.FAMILY_TIMEZONE && !timeZone) console.error(`FAMILY_TIMEZONE "${env.FAMILY_TIMEZONE}" is not a time zone name such as America/Chicago. Ignoring it.`);
  const app = createCalendar({ store, feeds, timeZone, family: familyFrom(env.FAMILY_URL || 'http://hub:8080/api/family') });
  const port = Number(env.PORT) || 3000;
  app.listen(port, () => console.log(`Family calendar is listening on port ${port}`));
  feeds.refresh();
  setInterval(() => feeds.refresh(), REFRESH_MS);
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
