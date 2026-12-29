// Events live in one JSON file in the data folder.
import { open, readFile, rename, mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

export class EventStore {
  #data = { timeZone: null, events: [] };
  #last = Promise.resolve();

  constructor(dir) {
    this.file = path.join(dir, 'calendar.json');
  }

  async load() {
    let saved;
    try {
      saved = await readFile(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return this;
      throw err;
    }
    // A damaged file stops the app here. Starting empty would overwrite the family's events on the next save.
    const data = JSON.parse(saved);
    if (!Array.isArray(data.events)) throw new Error(`${this.file} has no list of events`);
    this.#data = data;
    return this;
  }

  get events() { return this.#data.events; }
  get timeZone() { return this.#data.timeZone; }

  // Changes run one at a time, and only count once they are on disk.
  #change(edit) {
    const run = async () => {
      const next = structuredClone(this.#data);
      const result = edit(next);
      if (!result) return null;
      await mkdir(path.dirname(this.file), { recursive: true });
      const file = await open(`${this.file}.tmp`, 'w');
      try {
        await file.writeFile(JSON.stringify(next, null, 2));
        await file.sync();
      } finally {
        await file.close();
      }
      await rename(`${this.file}.tmp`, this.file);
      this.#data = next;
      return result;
    };
    const done = this.#last.then(run);
    this.#last = done.catch(() => {});
    return done;
  }

  add(event, timeZone) {
    return this.#change((data) => {
      data.timeZone ||= timeZone;
      const added = { id: randomUUID(), ...event };
      data.events.push(added);
      return added;
    });
  }

  update(id, event) {
    return this.#change((data) => {
      const at = data.events.findIndex((e) => e.id === id);
      if (at < 0) return null;
      const old = data.events[at];
      // Days taken out of a repeating event stay out, unless it now falls on other days.
      const same = old.date === event.date && old.repeat === event.repeat;
      data.events[at] = { id, ...event, ...(same && old.skip ? { skip: old.skip } : {}) };
      return data.events[at];
    });
  }

  remove(id) {
    return this.#change((data) => {
      const at = data.events.findIndex((e) => e.id === id);
      return at < 0 ? null : data.events.splice(at, 1)[0];
    });
  }

  skip(id, day) {
    return this.#change((data) => {
      const event = data.events.find((e) => e.id === id);
      if (!event?.repeat) return null;
      event.skip = [...new Set([...(event.skip || []), day])].sort();
      return event;
    });
  }
}
