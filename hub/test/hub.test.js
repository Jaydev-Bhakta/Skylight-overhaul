import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { toApp, toApps, cleanWidget } from '../src/registry.js';
import { parseFamily, LanguageStore } from '../src/family.js';
import { createHub } from '../src/server.js';

const container = (labels = {}, extra = {}) => ({
  Id: 'abc', Names: ['/food-1'], State: 'running', Status: 'Up 2 hours',
  Labels: { 'hub.enable': 'true', 'hub.name.en': 'Food', 'hub.name.gu': 'રસોડું', ...labels },
  Ports: [
    { IP: '0.0.0.0', PrivatePort: 3000, PublicPort: 8101, Type: 'tcp' },
    { IP: '::', PrivatePort: 3000, PublicPort: 8101, Type: 'tcp' },
  ],
  NetworkSettings: { Networks: { 'family-hub': { IPAddress: '10.0.0.5' } } },
  ...extra,
});

test('a labelled container becomes an app', () => {
  const app = toApp(container({ 'hub.widget': '/widget' }), 'family-hub');
  assert.equal(app.id, 'food-1');
  assert.deepEqual(app.name, { en: 'Food', gu: 'રસોડું' });
  assert.equal(app.port, 8101);
  assert.equal(app.status, 'running');
  assert.equal(app.widgetUrl, 'http://10.0.0.5:3000/widget');
});

test('containers without the label stay off the home screen', () => {
  assert.equal(toApp({ ...container(), Labels: {} }, 'family-hub'), null);
});

test('unsafe or unreachable addresses are dropped', () => {
  assert.equal(toApp(container({ 'hub.url': 'javascript:alert(1)' }), 'n').url, null);
  const local = container({}, { Ports: [{ IP: '127.0.0.1', PrivatePort: 3000, PublicPort: 8101, Type: 'tcp' }] });
  assert.equal(toApp(local, 'n').port, null);
  // "@evil" would otherwise turn the container address into a user name.
  assert.equal(toApp(container({ 'hub.widget': '@evil.example/x' }), 'family-hub').widgetUrl, null);
});

test('status follows Docker', () => {
  assert.equal(toApp(container({}, { State: 'exited' }), 'n').status, 'stopped');
  assert.equal(toApp(container({}, { Status: 'Up 1 hour (unhealthy)' }), 'n').status, 'unhealthy');
  assert.equal(toApp(container({}, { Status: 'Up 1 second (health: starting)' }), 'n').status, 'starting');
});

test('the running copy wins when two containers share an id', () => {
  const stopped = container({ 'hub.id': 'food' }, { State: 'exited' });
  const running = container({ 'hub.id': 'food' });
  for (const list of [[stopped, running], [running, stopped]]) {
    const apps = toApps(list, 'n');
    assert.equal(apps.length, 1);
    assert.equal(apps[0].status, 'running');
  }
});

test('widgets are cleaned', () => {
  assert.equal(cleanWidget({ nope: 1 }), null);
  const widget = cleanWidget({ lines: [{ text: 'Rice', detail: { en: 'Low', gu: 'ઓછું' }, tone: 'pink' }, null, { text: {} }] });
  assert.deepEqual(widget.lines, [{ text: { en: 'Rice', gu: 'Rice' }, detail: { en: 'Low', gu: 'ઓછું' }, tone: null }]);
});

test('family file mistakes are reported', () => {
  assert.throws(() => parseFamily({ profiles: [] }), /at least one/);
  assert.throws(() => parseFamily({ profiles: [{ id: 'a' }, { id: 'a' }] }), /used twice/);
});

for (const folder of ['../locales', '../../template-app/locales']) {
  test(`every word in ${folder} exists in English and Gujarati`, async () => {
    const load = async (lang) => JSON.parse(await readFile(new URL(`${folder}/${lang}.json`, import.meta.url), 'utf8'));
    const [en, gu] = [await load('en'), await load('gu')];
    assert.deepEqual(Object.keys(gu).sort(), Object.keys(en).sort());
    for (const key of Object.keys(en)) {
      assert.ok(gu[key].trim(), `${key} is empty in Gujarati`);
      const holes = (s) => (s.match(/\{\w+\}/g) || []).sort();
      if (key !== 'server.runningOne') assert.deepEqual(holes(gu[key]), holes(en[key]), key);
    }
  });
}

async function startHub(t, listContainers) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'hub-'));
  const family = parseFamily({ profiles: [{ id: 'me', lang: 'en' }, { id: 'mom', lang: 'gu' }] });
  const hub = createHub({ listContainers, family, languages: await new LanguageStore(dir).load(), cacheMs: 0 });
  await new Promise((resolve) => hub.listen(0, '127.0.0.1', resolve));
  t.after(() => hub.close());
  return { base: `http://127.0.0.1:${hub.address().port}`, dir };
}

test('each profile sees its own apps', async (t) => {
  const { base } = await startHub(t, async () => [container({ 'hub.profiles': 'mom' }), container({ 'hub.id': 'all' })]);
  const ids = async (p) => (await (await fetch(`${base}/api/home?profile=${p}`)).json()).apps.map((a) => a.id).sort();
  assert.deepEqual(await ids('mom'), ['all', 'food-1']);
  assert.deepEqual(await ids('me'), ['all']);
});

test('the home screen still answers when Docker does not', async (t) => {
  const { base } = await startHub(t, async () => { throw new Error('down'); });
  const home = await (await fetch(`${base}/api/home?profile=me`)).json();
  assert.equal(home.server.reachable, false);
  assert.deepEqual(home.apps, []);
});

test('a language choice is saved and survives a restart', async (t) => {
  const { base, dir } = await startHub(t, async () => []);
  const put = (id, body, type = 'application/json') => fetch(`${base}/api/profiles/${id}/lang`, { method: 'PUT', headers: { 'Content-Type': type }, body });
  assert.equal((await put('me', '{"lang":"gu"}')).status, 200);
  assert.equal((await put('me', '{"lang":"fr"}')).status, 400);
  assert.equal((await put('nobody', '{"lang":"gu"}')).status, 404);
  assert.equal((await put('me', '{"lang":"en"}', 'text/plain')).status, 415);
  const again = await new LanguageStore(dir).load();
  assert.equal(again.get({ id: 'me', lang: 'en' }), 'gu');
});

test('files outside the public folder are not served', async (t) => {
  const { base } = await startHub(t, async () => []);
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/..%2fsrc%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/locales/..%2fpackage.json`)).status, 404);
  assert.equal((await fetch(`${base}/%E0`)).status, 400);
});
