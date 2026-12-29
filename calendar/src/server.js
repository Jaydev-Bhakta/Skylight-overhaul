import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { addDays, dayNumber, dateText, timeText } from '../public/dates.js';
import { BadEvent, cleanEvent, occurrences } from './events.js';
import { EventStore } from './store.js';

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

function goodZone(zone) {
  try {
    return typeof zone === 'string' && zone && new Intl.DateTimeFormat('en-US', { timeZone: zone }) ? zone : null;
  } catch {
    return null;
  }
}

function clockIn(timeZone, now) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).map((p) => [p.type, p.value]));
  return { today: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

export const titleIn = (event, lang) => event.title[lang] || (event.kind && words[lang][`kind.${event.kind}`] && !event.title.en && !event.title.gu
  ? words[lang][`kind.${event.kind}`]
  : event.title.en || event.title.gu);

// The home screen card: the next few things in the coming two weeks.
export function widget(events, { today, time }) {
  const next = occurrences(events, today, addDays(today, 14))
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

export function createCalendar({ store, family, timeZone = null, now = () => new Date() }) {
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
    if (pathname === '/widget') return json(res, 200, widget(store.events, clockIn(timeZone || store.timeZone || 'UTC', now())));
    if (pathname === '/api/family') return json(res, 200, await family());

    if (pathname === '/api/events' && req.method === 'GET') {
      const from = url.searchParams.get('from') || '';
      const to = url.searchParams.get('to') || '';
      const days = DATE.test(from) && DATE.test(to) ? dayNumber(to) - dayNumber(from) : NaN;
      if (!(days >= 0 && days <= MAX_RANGE_DAYS)) return json(res, 400, { error: 'date' });
      return json(res, 200, { events: occurrences(store.events, from, to) });
    }

    const match = pathname.match(/^\/api\/events(?:\/([a-f0-9-]+))?$/);
    if (match && (match[1] ? ['PUT', 'DELETE'] : ['POST']).includes(req.method)) {
      // Requiring JSON makes browsers block these calls from other sites.
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
      const id = match[1];
      const body = await readJson(req);
      let done;
      if (req.method === 'DELETE') {
        const day = body?.day;
        if (day !== undefined && !DATE.test(day)) return json(res, 400, { error: 'date' });
        done = await (day ? store.skip(id, day) : store.remove(id));
      } else {
        const event = cleanEvent(body);
        // The server's clock is often UTC, so the first device to add an event tells us where home is.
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
      if (err instanceof BadEvent) return json(res, 400, { error: err.message });
      if (err instanceof URIError || err.code === 'ERR_INVALID_URL') return json(res, 400, { error: 'bad address' });
      console.error(err);
      return json(res, 500, { error: 'server' });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const store = await new EventStore(env.DATA_DIR || '/data').load();
  const timeZone = goodZone(env.FAMILY_TIMEZONE);
  if (env.FAMILY_TIMEZONE && !timeZone) console.error(`FAMILY_TIMEZONE "${env.FAMILY_TIMEZONE}" is not a time zone name such as America/Chicago. Ignoring it.`);
  const app = createCalendar({ store, timeZone, family: familyFrom(env.FAMILY_URL || 'http://hub:8080/api/family') });
  const port = Number(env.PORT) || 3000;
  app.listen(port, () => console.log(`Family calendar is listening on port ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
