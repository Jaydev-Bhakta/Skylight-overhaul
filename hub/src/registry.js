// Turns Docker containers that carry "hub.*" labels into app tiles.

const LOOPBACK = new Set(['127.0.0.1', '::1']);

function publicPort(container, wanted) {
  const ports = (container.Ports || []).filter(
    (p) => p.Type === 'tcp' && p.PublicPort && !LOOPBACK.has(p.IP) && (!wanted || p.PrivatePort === wanted),
  );
  ports.sort((a, b) => a.PrivatePort - b.PrivatePort);
  return ports.length ? ports[0].PublicPort : null;
}

function webUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

function status(container) {
  if (container.State !== 'running') return 'stopped';
  const text = container.Status || '';
  if (text.includes('(unhealthy)')) return 'unhealthy';
  if (text.includes('(health: starting)')) return 'starting';
  return 'running';
}

// Address the hub itself uses to fetch an app's widget, over the shared Docker network.
function widgetUrl(container, path, port, network) {
  if (!path || !path.startsWith('/') || container.State !== 'running') return null;
  const ip = container.NetworkSettings?.Networks?.[network]?.IPAddress;
  const inner = port || (container.Ports || []).filter((p) => p.Type === 'tcp').map((p) => p.PrivatePort).sort((a, b) => a - b)[0];
  return ip && inner ? `http://${ip}:${inner}${path}` : null;
}

export function toApp(container, network) {
  const labels = container.Labels || {};
  if (labels['hub.enable'] !== 'true') return null;

  const containerName = (container.Names?.[0] || container.Id || '').replace(/^\//, '');
  const en = labels['hub.name.en'] || labels['hub.name.gu'] || containerName;
  const wanted = Number(labels['hub.port']) || null;
  const order = Number(labels['hub.order']);

  return {
    id: (labels['hub.id'] || containerName).toLowerCase().replace(/[^a-z0-9_-]+/g, '-'),
    name: { en, gu: labels['hub.name.gu'] || en },
    icon: labels['hub.icon'] || 'app',
    color: /^#[0-9a-f]{6}$/i.test(labels['hub.color'] || '') ? labels['hub.color'] : '#334155',
    profiles: (labels['hub.profiles'] || '').split(',').map((s) => s.trim()).filter(Boolean),
    order: labels['hub.order'] && Number.isFinite(order) ? order : 100,
    open: labels['hub.open'] === 'tab' ? 'tab' : 'frame',
    switchesLanguage: labels['hub.lang'] === 'true',
    url: labels['hub.url'] ? webUrl(labels['hub.url']) : null,
    port: labels['hub.url'] ? null : publicPort(container, wanted),
    status: status(container),
    widgetUrl: widgetUrl(container, labels['hub.widget'], wanted, network),
  };
}

export function toApps(containers, network) {
  const byId = new Map();
  for (const container of containers) {
    const app = toApp(container, network);
    if (!app) continue;
    // While an app is being replaced two containers can share an id: keep the one that runs.
    const other = byId.get(app.id);
    if (!other || (other.status === 'stopped' && app.status !== 'stopped')) byId.set(app.id, app);
  }
  return [...byId.values()].sort((a, b) => a.order - b.order || a.name.en.localeCompare(b.name.en));
}

export const visibleTo = (app, profileId) => app.profiles.length === 0 || app.profiles.includes(profileId);

const MAX_WIDGET_BYTES = 64 * 1024;
const TONES = new Set(['good', 'warn', 'bad']);

// Widget text may be a plain string (typed by the family) or { en, gu }.
function bilingual(value) {
  if (typeof value === 'string' || typeof value === 'number') {
    const s = String(value).slice(0, 200);
    return { en: s, gu: s };
  }
  if (!value || typeof value !== 'object') return null;
  const en = typeof value.en === 'string' ? value.en : value.gu;
  const gu = typeof value.gu === 'string' ? value.gu : value.en;
  return typeof en === 'string' ? { en: en.slice(0, 200), gu: gu.slice(0, 200) } : null;
}

export function cleanWidget(raw) {
  if (!raw || !Array.isArray(raw.lines)) return null;
  const lines = raw.lines.slice(0, 5).map((line) => ({
    text: bilingual(line?.text),
    detail: bilingual(line?.detail),
    tone: TONES.has(line?.tone) ? line.tone : null,
  })).filter((line) => line.text);
  return { lines };
}

export async function fetchWidget(app, fetchFn = fetch) {
  if (!app.widgetUrl) return null;
  try {
    const res = await fetchFn(app.widgetUrl, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    if (!res.ok) return null;
    let size = 0;
    const parts = [];
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > MAX_WIDGET_BYTES) return null;
      parts.push(chunk);
    }
    return cleanWidget(JSON.parse(Buffer.concat(parts).toString('utf8')));
  } catch {
    return null; // A broken widget never breaks the home screen; the tile stays.
  }
}
