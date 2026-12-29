// The hub screen. Plain JavaScript with no build step, kept to syntax older tablet browsers run.
(function () {
  'use strict';

  var REFRESH_MS = 10000;
  var words = {};
  var family = { profiles: [], gujaratiDigits: true };
  var state = { profile: null, lang: 'en', home: null };
  var openApp = null; // { app, frame, origin }
  var drawn = '';
  var request = 0;
  var touching = false;

  function $(id) { return document.getElementById(id); }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function icon(name, color, size) {
    var holder = document.createElement('span');
    var known = Object.prototype.hasOwnProperty.call(window.HUB_ICONS, name) ? name : 'app';
    holder.innerHTML = '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + window.HUB_ICONS[known] + '</svg>';
    if (color) holder.firstChild.style.color = color;
    return holder.firstChild;
  }

  // ---- Language ----

  function digits(value) {
    var s = String(value);
    if (state.lang !== 'gu' || !family.gujaratiDigits) return s;
    return s.replace(/[0-9]/g, function (d) { return String.fromCharCode(0x0AE6 + Number(d)); });
  }

  function t(key, vars) {
    var text = words[state.lang][key] || words.en[key] || key;
    return text.replace(/\{(\w+)\}/g, function (all, name) { return vars && name in vars ? vars[name] : all; });
  }

  function count(n, one, many) { return t(n === 1 ? one : many, { n: digits(n) }); }

  function pick(both) { return both ? both[state.lang] : ''; }

  function setLang(lang) {
    state.lang = lang;
    draw(true);
    tellApp();
    fetch('/api/profiles/' + state.profile.id + '/lang', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lang: lang }),
    }).catch(function () { /* This screen has already switched; saving can wait for the next tap. */ });
    state.profile.lang = lang;
  }

  function tellApp() {
    if (openApp && openApp.frame && openApp.app.switchesLanguage) {
      openApp.frame.contentWindow.postMessage({ type: 'hub:lang', lang: state.lang }, openApp.origin);
    }
  }

  function remember(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private mode */ } }
  function recall(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }

  // ---- Drawing ----

  function drawClock() {
    var now = new Date();
    var hour = now.getHours();
    var minutes = now.getMinutes();
    var clock = digits((hour % 12 || 12) + ':' + (minutes < 10 ? '0' : '') + minutes);
    if ($('clock').textContent !== clock) $('clock').textContent = clock;
    $('date').textContent = digits(new Intl.DateTimeFormat(state.lang === 'gu' ? 'gu-IN-u-nu-latn' : 'en-US', {
      weekday: 'long', month: 'long', day: 'numeric',
    }).format(now));
    $('greeting').textContent = t(hour >= 4 && hour < 12 ? 'greeting.morning' : hour >= 12 && hour < 17 ? 'greeting.afternoon' : 'greeting.evening');
  }

  function drawProfiles() {
    var box = $('profiles');
    box.setAttribute('aria-label', t('profiles'));
    box.textContent = '';
    family.profiles.forEach(function (p) {
      var button = el('button', 'profile');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(p === state.profile));
      // Array.from keeps a full character; Gujarati vowel signs after it are left off.
      var dot = el('span', 'dot', Array.from(pick(p.name))[0]);
      dot.setAttribute('aria-hidden', 'true');
      dot.style.background = p.color;
      button.appendChild(dot);
      button.appendChild(document.createTextNode(pick(p.name)));
      button.onclick = function () { chooseProfile(p); };
      box.appendChild(button);
    });
  }

  function unavailable(app) {
    if (app.status === 'stopped') return 'status.stopped';
    if (!address(app)) return 'status.noAddress';
    return null;
  }

  function serverCard(server) {
    var card = el('section', 'card server');
    var title = t('server.ok');
    var fine = false;
    if (!server.reachable) title = t('server.noDocker');
    else if (server.problems.length) title = t('server.problem', { names: server.problems.map(pick).join(', ') });
    else if (server.diskPercent >= 90) title = t('server.diskFull');
    else fine = true;
    card.appendChild(el('span', 'light' + (fine ? '' : ' warn')));
    var text = el('div');
    text.appendChild(el('div', 'server-title', title));
    var parts = [];
    if (server.reachable) parts.push(count(server.running, 'server.runningOne', 'server.running'));
    if (server.diskPercent !== null) parts.push(t('server.disk', { n: digits(server.diskPercent) }));
    parts.push(t('server.memory', { n: digits(server.memoryPercent) }));
    text.appendChild(el('div', 'server-line', parts.join(' · ')));
    card.appendChild(text);
    return card;
  }

  function widgetCard(app) {
    var usable = !unavailable(app);
    var card = el(usable ? 'button' : 'section', 'card');
    if (usable) {
      card.type = 'button';
      card.onclick = function () { launch(app); };
    }
    var title = el('h2');
    title.appendChild(icon(app.icon, app.color, 26));
    title.appendChild(document.createTextNode(pick(app.name)));
    card.appendChild(title);
    app.widget.lines.forEach(function (line) {
      var row = el('div', 'line');
      row.appendChild(el('span', 'line-text', digits(pick(line.text))));
      if (line.detail) row.appendChild(el('span', 'line-detail' + (line.tone ? ' tag ' + line.tone : ''), digits(pick(line.detail))));
      card.appendChild(row);
    });
    return card;
  }

  function tile(app) {
    var button = el('button', 'tile');
    button.type = 'button';
    button.appendChild(icon(app.icon, app.color, 32));
    button.appendChild(el('span', '', pick(app.name)));
    var reason = unavailable(app);
    if (reason) button.setAttribute('aria-disabled', 'true');
    else button.onclick = function () { launch(app); };
    var note = reason || (app.status !== 'running' ? 'status.' + app.status : null);
    if (note) button.appendChild(el('span', 'tile-status', t(note)));
    return button;
  }

  function draw(force) {
    document.documentElement.lang = state.lang;
    document.title = t('title');
    drawClock();

    // Leave the page alone when nothing changed or a finger is down, so a poll never swallows a tap.
    var key = JSON.stringify([state.lang, state.profile.id, state.home]);
    if (!force && (touching || key === drawn)) return;
    drawn = key;

    drawProfiles();
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-button]'), function (button) {
      button.textContent = '';
      button.appendChild(icon('globe', null, 22));
      var label = el('span', '', t('lang.other'));
      label.lang = state.lang === 'gu' ? 'en' : 'gu';
      button.appendChild(label);
      button.setAttribute('aria-label', t('lang.other') + ' · ' + t('lang.switch'));
    });
    $('offline').textContent = t('offline');

    var cards = $('cards');
    var tiles = $('tiles');
    cards.textContent = '';
    tiles.textContent = '';
    tiles.setAttribute('aria-label', t('apps'));
    if (state.home) {
      var apps = state.home.apps;
      apps.forEach(function (app) {
        if (app.widget && app.widget.lines.length) cards.appendChild(widgetCard(app));
        tiles.appendChild(tile(app));
      });
      if (!apps.length && state.home.server.reachable) {
        var empty = el('section', 'card empty');
        empty.appendChild(el('h2', '', t('empty.title')));
        empty.appendChild(el('div', 'muted', t('empty.body')));
        cards.appendChild(empty);
      }
      cards.appendChild(serverCard(state.home.server));
    }
    drawBar();
  }

  // ---- Opening apps ----

  function address(app) {
    if (app.url) return app.url;
    // The app's own port on whatever name or address this screen used to reach the hub.
    return app.port ? 'http://' + location.hostname + ':' + app.port + '/' : null;
  }

  function launch(app) {
    if (app.open === 'tab') window.open(address(app), '_blank', 'noopener');
    else location.hash = '#app/' + app.id;
  }

  function route() {
    var match = location.hash.match(/^#app\/([a-z0-9_-]+)$/);
    if (!match) return closeApp();
    if (!state.home || (openApp && openApp.app.id === match[1])) return;
    closeApp();
    var app = state.home.apps.filter(function (a) { return a.id === match[1]; })[0];
    showApp(app || { id: match[1], name: null, missing: true });
  }

  function showApp(app) {
    openApp = { app: app, frame: null, origin: null };
    var box = $('frame-box');
    if (app.missing || unavailable(app)) {
      openApp.message = el('div', 'gone');
      box.appendChild(openApp.message);
    } else {
      var url = new URL(address(app));
      if (app.switchesLanguage) url.searchParams.set('lang', state.lang);
      openApp.origin = url.origin;
      openApp.frame = el('iframe');
      openApp.frame.src = url.href;
      openApp.frame.onload = tellApp; // Covers a language tap while the app was still loading.
      box.appendChild(openApp.frame);
    }
    $('app').hidden = false;
    $('home').hidden = true;
    drawBar();
    $('back').focus({ preventScroll: true });
  }

  function closeApp() {
    if (!openApp) return;
    openApp = null;
    $('frame-box').textContent = '';
    $('app').hidden = true;
    $('home').hidden = false;
  }

  function drawBar() {
    var back = $('back');
    back.textContent = '';
    back.appendChild(icon('back', null, 28));
    back.appendChild(document.createTextNode(t('home')));
    if (!openApp) return;
    var app = openApp.app;
    $('app-name').textContent = pick(app.name);
    $('app-note').textContent = openApp.frame && !app.switchesLanguage ? t('app.noSwitch') : '';
    if (openApp.frame) openApp.frame.title = pick(app.name);
    if (openApp.message) openApp.message.textContent = t('app.closed');
  }

  // ---- Data ----

  function getJson(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error(url + ' answered ' + res.status);
      return res.json();
    });
  }

  function refresh() {
    var mine = ++request;
    return getJson('/api/home?profile=' + encodeURIComponent(state.profile.id)).then(function (home) {
      if (mine !== request) return; // A newer request (such as a profile change) is on its way.
      state.home = home;
      $('offline').hidden = true;
      draw(false);
      route();
    }, function () {
      if (mine === request) $('offline').hidden = false;
    });
  }

  function chooseProfile(profile) {
    state.profile = profile;
    state.lang = profile.lang;
    remember('hub.profile', profile.id);
    draw(true);
    refresh();
  }

  function start() {
    Promise.all([getJson('/api/family'), getJson('/locales/en.json'), getJson('/locales/gu.json')]).then(function (got) {
      family = got[0];
      words = { en: got[1], gu: got[2] };
      var saved = recall('hub.profile');
      state.profile = family.profiles.filter(function (p) { return p.id === saved; })[0] || family.profiles[0];
      state.lang = state.profile.lang;
      Array.prototype.forEach.call(document.querySelectorAll('[data-lang-button]'), function (button) {
        button.onclick = function () { setLang(state.lang === 'gu' ? 'en' : 'gu'); };
      });
      $('back').onclick = function () { location.hash = ''; };
      window.addEventListener('hashchange', route);
      window.addEventListener('pointerdown', function () { touching = true; });
      ['click', 'pointercancel', 'blur'].forEach(function (type) {
        window.addEventListener(type, function () { touching = false; });
      });
      window.addEventListener('pointerup', function () { setTimeout(function () { touching = false; }, 50); });
      draw(true);
      refresh();
      setInterval(refresh, REFRESH_MS);
      setInterval(drawClock, 1000);
    }).catch(function () {
      // The wall screen may boot before the server does.
      $('offline').textContent = 'Can’t reach the server · સર્વર સાથે જોડાણ નથી';
      $('offline').hidden = false;
      setTimeout(function () { $('offline').hidden = true; start(); }, 5000);
    });
  }

  start();
})();
