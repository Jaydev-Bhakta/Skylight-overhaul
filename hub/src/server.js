import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { readFile, statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { toApps, visibleTo, fetchWidget } from './registry.js';
import { loadFamily, LanguageStore, LANGS } from './family.js';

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
  'Content-Security-Policy': "default-src 'self'; frame-src http: https:; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

export function dockerClient(base) {
  return async () => {
    const res = await fetch(`${base}/containers/json?all=1`, { signal: AbortSignal.timeout(4000) });
    if (!res.ok) throw new Error(`Docker answered ${res.status}`);
    return res.json();
  };
}

async function serverStats() {
  const disk = await statfs('/').catch(() => null);
  // Same sum as df: space reserved for root counts as neither used nor free.
  const used = disk ? disk.blocks - disk.bfree : 0;
  return {
    diskPercent: disk && used + disk.bavail > 0 ? Math.ceil((used / (used + disk.bavail)) * 100) : null,
    memoryPercent: Math.round((1 - os.freemem() / os.totalmem()) * 100),
  };
}

export function createHub({ listContainers, family, languages, network = 'family-hub', cacheMs = 4000 }) {
  let cached = null;

  async function snapshot() {
    const stats = await serverStats();
    let containers;
    try {
      containers = await listContainers();
    } catch (err) {
      console.error(`Could not read the app list from Docker: ${err.message}`);
      return { apps: [], server: { ...stats, reachable: false, running: 0, problems: [] } };
    }
    const apps = await Promise.all(toApps(containers, network).map(async ({ widgetUrl, ...app }) => ({
      ...app,
      widget: await fetchWidget({ widgetUrl }),
    })));
    return {
      apps,
      server: {
        ...stats,
        reachable: true,
        running: containers.filter((c) => c.State === 'running').length,
        problems: apps.filter((a) => a.status === 'stopped' || a.status === 'unhealthy').map((a) => a.name),
      },
    };
  }

  // Every open screen polls, so they share one look at Docker.
  function current() {
    if (!cached || Date.now() - cached.at > cacheMs) cached = { at: Date.now(), value: snapshot() };
    return cached.value;
  }

  const json = (res, code, body) => {
    res.writeHead(code, { ...SECURITY_HEADERS, 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  async function readJson(req) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1024) return null;
    }
    try { return JSON.parse(body); } catch { return null; }
  }

  async function sendFile(res, pathname, headOnly) {
    const [dir, rel] = pathname.startsWith('/locales/')
      ? [path.join(ROOT, 'locales'), pathname.slice('/locales/'.length)]
      : [path.join(ROOT, 'public'), pathname === '/' ? 'index.html' : pathname.slice(1)];
    const file = path.resolve(dir, rel);
    if (!file.startsWith(dir + path.sep)) return json(res, 404, { error: 'not found' });
    let data;
    try {
      data = await readFile(file);
    } catch {
      return json(res, 404, { error: 'not found' });
    }
    const ext = path.extname(file);
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.woff2' ? 'public, max-age=604800' : 'no-cache',
    });
    res.end(headOnly ? undefined : data);
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://hub');
    const pathname = decodeURIComponent(url.pathname);

    if (pathname === '/healthz') return json(res, 200, { ok: true });

    if (pathname === '/api/family' && req.method === 'GET') {
      return json(res, 200, {
        gujaratiDigits: family.gujaratiDigits,
        profiles: family.profiles.map((p) => ({ ...p, lang: languages.get(p) })),
      });
    }

    if (pathname === '/api/home' && req.method === 'GET') {
      const { apps, server } = await current();
      const profile = url.searchParams.get('profile');
      return json(res, 200, { apps: apps.filter((a) => visibleTo(a, profile)), server });
    }

    const match = pathname.match(/^\/api\/profiles\/([^/]+)\/lang$/);
    if (match && req.method === 'PUT') {
      // Requiring JSON makes browsers block this call from other sites.
      if (!(req.headers['content-type'] || '').startsWith('application/json')) return json(res, 415, { error: 'send JSON' });
      if (!family.profiles.some((p) => p.id === match[1])) return json(res, 404, { error: 'no such profile' });
      const body = await readJson(req);
      if (!LANGS.includes(body?.lang)) return json(res, 400, { error: 'lang must be en or gu' });
      await languages.set(match[1], body.lang);
      return json(res, 200, { lang: body.lang });
    }

    if (req.method === 'GET' || req.method === 'HEAD') return sendFile(res, pathname, req.method === 'HEAD');
    return json(res, 405, { error: 'method not allowed' });
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((err) => {
      const badUrl = err instanceof URIError || err.code === 'ERR_INVALID_URL';
      if (!badUrl) console.error(err);
      if (!res.headersSent) json(res, badUrl ? 400 : 500, { error: badUrl ? 'bad address' : 'something went wrong' });
      else res.destroy();
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const family = await loadFamily(env.FAMILY_FILE || '/config/family.json');
  const languages = await new LanguageStore(env.DATA_DIR || '/data').load();
  const hub = createHub({
    listContainers: dockerClient(env.DOCKER_API || 'http://docker-proxy:2375'),
    family,
    languages,
    network: env.APP_NETWORK || 'family-hub',
  });
  const port = Number(env.PORT) || 8080;
  hub.listen(port, () => console.log(`Family hub is listening on port ${port}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
