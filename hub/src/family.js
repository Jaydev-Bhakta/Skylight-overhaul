// Family profiles come from a private config file; the language each one picked is saved in the data folder.
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

export const LANGS = ['en', 'gu'];

const DEFAULTS = {
  gujaratiDigits: true,
  profiles: [
    { id: 'me', name: { en: 'Me', gu: 'હું' }, color: '#1D4ED8', lang: 'en' },
    { id: 'mom', name: { en: 'Mom', gu: 'મમ્મી' }, color: '#C2410C', lang: 'gu' },
    { id: 'dad', name: { en: 'Dad', gu: 'પપ્પા' }, color: '#0F5E59', lang: 'gu' },
    { id: 'sister', name: { en: 'Sister', gu: 'બહેન' }, color: '#7E22CE', lang: 'en' },
  ],
};

export function parseFamily(raw) {
  if (!Array.isArray(raw?.profiles) || raw.profiles.length === 0) throw new Error('"profiles" must be a list with at least one person');
  const seen = new Set();
  const profiles = raw.profiles.map((p) => {
    if (!/^[a-z0-9_-]+$/.test(p?.id || '')) throw new Error(`profile id "${p?.id}" must use only a-z, 0-9, - and _`);
    if (seen.has(p.id)) throw new Error(`profile id "${p.id}" is used twice`);
    seen.add(p.id);
    const en = p.name?.en || p.name?.gu || p.id;
    return {
      id: p.id,
      name: { en, gu: p.name?.gu || en },
      color: /^#[0-9a-f]{6}$/i.test(p.color || '') ? p.color : '#334155',
      lang: LANGS.includes(p.lang) ? p.lang : 'en',
    };
  });
  return { gujaratiDigits: raw.gujaratiDigits !== false, profiles };
}

export async function loadFamily(file) {
  let text;
  try {
    text = await readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') console.log(`No ${file} yet, using the example profiles.`);
    else console.error(`Could not read ${file} (${err.code}). Make it readable with: chmod -R a+rX config`);
    return parseFamily(DEFAULTS);
  }
  try {
    return parseFamily(JSON.parse(text));
  } catch (err) {
    console.error(`Ignoring ${file}: ${err.message}. Using the example profiles.`);
    return parseFamily(DEFAULTS);
  }
}

export class LanguageStore {
  #langs = {};
  #writing = Promise.resolve();

  constructor(dir) {
    this.file = path.join(dir, 'languages.json');
  }

  async load() {
    try {
      const saved = JSON.parse(await readFile(this.file, 'utf8'));
      for (const [id, lang] of Object.entries(saved)) if (LANGS.includes(lang)) this.#langs[id] = lang;
    } catch (err) {
      if (err.code !== 'ENOENT') console.error(`Could not read ${this.file}: ${err.message}`);
    }
    return this;
  }

  get(profile) {
    return this.#langs[profile.id] || profile.lang;
  }

  set(id, lang) {
    this.#langs[id] = lang;
    const write = async () => {
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, JSON.stringify(this.#langs, null, 2));
      await rename(`${this.file}.tmp`, this.file);
    };
    this.#writing = this.#writing.then(write, write);
    return this.#writing;
  }
}
