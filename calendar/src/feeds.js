// Google and Apple calendars shown read-only next to the family's own events.
// Their links are private: they stay in the data folder, and are never logged or sent back to a page.
import { readFile, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { saveFile } from './files.js';
import { parseCalendar, calendarOccurrences } from './ical.js';

const MAX_BYTES = 20 * 1024 * 1024;
const MAX_CALENDARS = 30;

// Codes match the "error.*" words.
export class BadLink extends Error {}

// Only Google and Apple addresses are fetched, so nobody can point the server at something on the home network.
export function readLink(value) {
  let url;
  try {
    url = new URL(String(value).trim().replace(/^webcal:/i, 'https:'));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return null;
  if (/^(calendar|www)\.google\.com$/.test(url.hostname) && url.pathname.startsWith('/calendar/ical/')) return { url, kind: 'google' };
  if (url.hostname.endsWith('.icloud.com') && url.pathname.startsWith('/published/')) return { url, kind: 'apple' };
  return null;
}

async function download(link, fetchFn) {
  let { url } = readLink(link);
  const signal = AbortSignal.timeout(20000);
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await fetchFn(url.href, { redirect: 'manual', signal });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel();
      const next = readLink(new URL(res.headers.get('location') || '', url).href);
      if (!next) throw new Error('sent to another site');
      url = next.url;
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`answered ${res.status}`);
    }
    const parts = [];
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_BYTES) throw new Error('too large');
      parts.push(chunk);
    }
    return Buffer.concat(parts).toString('utf8');
  }
  throw new Error('too many redirects');
}

export class Feeds {
  #feeds = []; // { id, name, kind, url, people, updated }
  #live = new Map(); // id -> { data, failed, days }
  #last = Promise.resolve();

  constructor(dir, fetchFn = fetch) {
    this.dir = dir;
    this.file = path.join(dir, 'connected.json');
    this.fetch = fetchFn;
  }

  #copy(id) { return path.join(this.dir, 'connected', `${id}.ics`); }

  async load() {
    try {
      this.#feeds = JSON.parse(await readFile(this.file, 'utf8')).calendars;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    // The last copy keeps events on screen when the internet is down.
    await Promise.all(this.#feeds.map(async ({ id }) => {
      const data = await readFile(this.#copy(id), 'utf8').then(parseCalendar).catch(() => ({ events: [], changed: new Map() }));
      this.#live.set(id, { data, failed: false, days: new Map() });
    }));
    return this;
  }

  // Changes to the list run one at a time.
  #change(edit) {
    const done = this.#last.then(async () => {
      const next = edit(this.#feeds);
      if (!next) return false;
      await saveFile(this.file, JSON.stringify({ calendars: next }, null, 2));
      this.#feeds = next;
      return true;
    });
    this.#last = done.catch(() => {});
    return done;
  }

  list() {
    return this.#feeds.map(({ url, ...feed }) => ({ ...feed, failed: this.#live.get(feed.id).failed }));
  }

  async add(raw) {
    const link = readLink(raw?.url);
    if (!link) throw new BadLink('link');
    const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
    if (!name) throw new BadLink('name');
    const people = Array.isArray(raw.people) ? raw.people.filter((p) => typeof p === 'string' && /^[a-z0-9_-]{1,60}$/.test(p)).slice(0, 30) : [];
    if (this.#feeds.length >= MAX_CALENDARS) throw new BadLink('tooMany');
    let text;
    let data;
    try {
      text = await download(link.url.href, this.fetch);
      data = parseCalendar(text);
    } catch (err) {
      console.error(`Could not read a new ${link.kind} calendar: ${err.name === 'Error' ? err.message : err.name}`);
      throw new BadLink('read');
    }
    const feed = { id: randomUUID(), name, kind: link.kind, url: link.url.href, people, updated: new Date().toISOString() };
    await saveFile(this.#copy(feed.id), text);
    this.#live.set(feed.id, { data, failed: false, days: new Map() });
    if (!await this.#change((feeds) => (feeds.some((f) => f.url === feed.url) ? null : [...feeds, feed]))) {
      this.#live.delete(feed.id);
      await rm(this.#copy(feed.id), { force: true });
      throw new BadLink('twice');
    }
    return feed;
  }

  async remove(id) {
    const gone = await this.#change((feeds) => (feeds.some((f) => f.id === id) ? feeds.filter((f) => f.id !== id) : null));
    if (!gone) return false;
    this.#live.delete(id);
    await rm(this.#copy(id), { force: true });
    return true;
  }

  async refresh() {
    await Promise.all(this.#feeds.map(async ({ id, kind, url }) => {
      let text;
      let data;
      try {
        text = await download(url, this.fetch);
        data = parseCalendar(text);
      } catch (err) {
        console.error(`Could not update a ${kind} calendar, keeping the last copy: ${err.name === 'Error' ? err.message : err.name}`);
        if (this.#live.has(id)) this.#live.get(id).failed = true;
        return;
      }
      const updated = new Date().toISOString();
      const kept = await this.#change((feeds) => (feeds.some((f) => f.id === id) ? feeds.map((f) => (f.id === id ? { ...f, updated } : f)) : null));
      if (!kept) return; // Disconnected while it was downloading.
      this.#live.set(id, { data, failed: false, days: new Map() });
      await saveFile(this.#copy(id), text);
      if (!this.#live.has(id)) await rm(this.#copy(id), { force: true });
    }).map((p) => p.catch((err) => console.error(`Could not save a calendar update: ${err.code || err.name}`))));
  }

  occurrences(from, to, timeZone) {
    const key = `${from} ${to} ${timeZone}`;
    return this.#feeds.flatMap(({ id, name, people }) => {
      const { data, days } = this.#live.get(id);
      if (!days.has(key)) {
        if (days.size >= 20) days.clear();
        days.set(key, calendarOccurrences(data, from, to, timeZone));
      }
      return days.get(key).map((e) => ({ ...e, id: `${id}:${e.uid}`, source: name, people }));
    });
  }
}

// The same event in two calendars (an invitation, for example) shows once, for the people of both.
export function mergeDoubles(list) {
  const seen = new Map();
  for (const { uid, ...event } of list) {
    const key = JSON.stringify([uid, event.from, event.to, event.start, event.title.en]);
    const other = uid && seen.get(key);
    if (!other) seen.set(key, event);
    else {
      other.people = other.people.length && event.people.length ? [...new Set([...other.people, ...event.people])] : [];
      if (other.source !== event.source) other.source = `${other.source}, ${event.source}`;
    }
  }
  return [...seen.values()];
}
