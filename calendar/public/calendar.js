// The calendar page. No build step; the hub opens it in a frame with ?lang= and messages it when the language changes.
import { addDays, addMonths, dayNumber, weekday, dateText, timeText } from './dates.js';

const REFRESH_MS = 30000;
const KINDS = ['gathering', 'doctor', 'travel', 'bill', 'reminder'];
// The color of each type's bar and icon. White text sits on it, so keep them dark enough to read.
const KIND_COLORS = {
  birthday: '#BE185D', gathering: '#7E22CE', puja: '#C2410C', doctor: '#B91C1C', travel: '#0369A1', school: '#4D7C0F', bill: '#92400E', reminder: '#475569',
};
const REPEATS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];
const NO_KIND_COLOR = '#334155';
const EVERYONE_COLOR = '#334155';
const ICONS = {
  previous: '<path d="M15 5l-7 7 7 7"/>',
  next: '<path d="M9 5l7 7-7 7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18z"/>',
  repeat: '<path d="M4 11V9a3 3 0 0 1 3-3h12M16 3l3 3-3 3M20 13v2a3 3 0 0 1-3 3H5M8 21l-3-3 3-3"/>',
  birthday: '<path d="M4 20v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7M3 20h18M4 15c3 2 5-1 8 0s5 2 8 0M12 11V7M12 3.500v.5"/>',
  gathering: '<circle cx="8" cy="8" r="3"/><circle cx="17" cy="9" r="2.500"/><path d="M2 20c0-4 2.500-6 6-6s6 2 6 6M16 14c3.500 0 6 2 6 5"/>',
  puja: '<path d="M3 14h18c-1 4-4 6-9 6s-8-2-9-6zM12 14v-2M12 3c2 2.500 3 4 3 5.500a3 3 0 0 1-6 0C9 7 10 5.500 12 3z"/>',
  doctor: '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>',
  travel: '<path d="M21 3L3 10l7 3 3 7zM10 13l5-5"/>',
  school: '<path d="M12 6c-2-2-5-2-9-2v14c4 0 7 0 9 2 2-2 5-2 9-2V4c-4 0-7 0-9 2zM12 6v14"/>',
  bill: '<path d="M5 3v18l2.500-2 2.500 2 2-2 2 2 2.500-2 2.500 2V3zM9 8h6M9 12h6"/>',
  reminder: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4"/>',
};

const $ = (id) => document.getElementById(id);
let words;
let family = { gujaratiDigits: true, profiles: [] };
let lang = new URLSearchParams(location.search).get('lang') === 'gu' ? 'gu' : 'en';
let today = localToday();
let selected = today;
let month = `${today.slice(0, 7)}-01`;
let person = null; // null shows everyone
let events = null;
let loaded = ''; // the first day of the grid that "events" belongs to
let request = 0;
let drawn = '';
let sheetIsOpen = null; // redraws the open form after a language change
let returnFocus = null;

function localToday() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
}

function el(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  if (tag === 'button') node.type = 'button';
  return node;
}

function icon(name, size) {
  const holder = document.createElement('span');
  holder.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  return holder.firstChild;
}

// ---- Words ----

function digits(value) {
  if (lang !== 'gu' || !family.gujaratiDigits) return String(value);
  return String(value).replace(/[0-9]/g, (d) => String.fromCharCode(0x0AE6 + Number(d)));
}
const t = (key, vars = {}) => words[lang][key].replace(/\{(\w+)\}/g, (all, name) => vars[name]);
const showDate = (date, options) => digits(dateText(date, lang, options));
const showTime = (time) => digits(timeText(time, lang));
const LONG = { weekday: 'long', month: 'long', day: 'numeric' };
const SHORT = { month: 'short', day: 'numeric' };

function titleOf(event) {
  return event.title[lang] || event.title.en || event.title.gu || t(event.kind ? `kind.${event.kind}` : 'untitled');
}
const peopleOf = (event) => family.profiles.filter((p) => event.people.includes(p.id));
const colorOf = (event) => KIND_COLORS[event.type] || NO_KIND_COLOR;

// ---- Data ----

const gridStart = () => addDays(month, -weekday(month));
const weeks = () => Math.ceil((weekday(month) + dayNumber(addMonths(month, 1)) - dayNumber(month)) / 7);

async function call(url, options) {
  const res = await fetch(url, { cache: 'no-store', ...options });
  const body = await res.json();
  if (!res.ok) throw Object.assign(new Error(body.error), { code: body.error });
  return body;
}

async function refresh() {
  const mine = ++request;
  const from = gridStart();
  try {
    const [got, people] = await Promise.all([
      call(`/api/events?from=${from}&to=${addDays(from, weeks() * 7 - 1)}`),
      call('/api/family'),
    ]);
    if (mine !== request) return; // A newer request is on its way.
    events = got.events;
    family = people;
    loaded = from;
    if (person && !family.profiles.some((p) => p.id === person)) person = null;
    $('offline').hidden = true;
    draw();
  } catch (err) {
    if (mine === request) $('offline').hidden = false;
  }
}

function goTo(date) {
  selected = date;
  const first = `${date.slice(0, 7)}-01`;
  if (first !== month) {
    month = first;
    refresh();
  }
  draw();
}

const onDay = (date) => (loaded === gridStart() && events ? events : [])
  .filter((e) => e.from <= date && e.to >= date && (!person || !e.people.length || e.people.includes(person)));

// ---- Month and day ----

function when(event, date) {
  const last = event.to !== event.from;
  if (!event.start) return last ? `${t('allDay')}, ${t('until', { when: showDate(event.to, SHORT) })}` : t('allDay');
  if (!last) return event.end ? `${showTime(event.start)} – ${showTime(event.end)}` : showTime(event.start);
  if (date === event.from) return `${showTime(event.start)}, ${t('until', { when: showDate(event.to, SHORT) })}`;
  if (date === event.to && event.end) return t('until', { when: showTime(event.end) });
  return t('allDay');
}

// How many event lines fit in one day, from the space this screen gives it.
function linesPerDay() {
  if (window.matchMedia('(max-width: 860px)').matches) return 3; // Dots, not lines.
  const line = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.85 * 1.35 + 5;
  const gaps = 6 * (weeks() - 1);
  const tall = window.matchMedia('(orientation: portrait)').matches ? 150 : ($('grid').clientHeight - gaps) / weeks();
  return Math.max(1, Math.floor((tall - 10 - 28) / line));
}

function personDot(p) {
  const dot = el('span', 'who-dot');
  dot.style.background = p.color;
  return dot;
}

function badge(type, size) {
  const box = el('span', 'badge');
  box.style.color = KIND_COLORS[type];
  box.appendChild(icon(type, size));
  return box;
}

function dayCell(date, lines) {
  // Something that ends the next morning, such as a late flight, is marked on the day it starts. The day list has both.
  const list = onDay(date).filter((e) => !(date === addDays(e.from, 1) && date === e.to && e.start && e.end && e.end <= e.start));
  const cell = el('button', 'cell');
  if (date.slice(0, 7) !== month.slice(0, 7)) cell.classList.add('outside');
  if (date === today) cell.classList.add('is-today');
  cell.dataset.date = date;
  cell.setAttribute('aria-pressed', String(date === selected));
  cell.setAttribute('aria-label', [showDate(date, LONG), ...list.map(titleOf)].join(', '));
  cell.appendChild(el('span', 'number', digits(Number(date.slice(8)))));
  const room = list.length > lines ? lines - 1 : lines;
  list.slice(0, room).forEach((event) => {
    const chip = el('span', 'chip');
    chip.style.background = colorOf(event);
    if (event.type) chip.appendChild(badge(event.type, 14));
    chip.appendChild(el('span', 'chip-text', titleOf(event)));
    peopleOf(event).forEach((p) => chip.appendChild(personDot(p)));
    cell.appendChild(chip);
  });
  if (list.length > room) cell.appendChild(el('span', 'more', t('more', { n: digits(list.length - room) })));
  cell.onclick = () => goTo(date);
  return cell;
}

function eventCard(event) {
  const card = el('button', 'event');
  card.style.borderLeftColor = colorOf(event);
  const title = el('span', 'event-title');
  if (event.type) title.appendChild(badge(event.type, 20));
  title.appendChild(el('span', '', titleOf(event)));
  card.appendChild(title);
  const time = el('span', 'event-when', when(event, selected));
  if (event.repeat) time.appendChild(icon('repeat', 18));
  card.appendChild(time);
  const type = event.type && titleOf(event) !== t(`kind.${event.type}`) ? t(`kind.${event.type}`) : '';
  if (type) card.appendChild(el('span', 'event-who', type));
  if (peopleOf(event).length) {
    const who = el('span', 'event-who');
    peopleOf(event).forEach((p) => {
      const name = el('span', 'event-person');
      name.appendChild(personDot(p));
      name.appendChild(document.createTextNode(p.name[lang]));
      who.appendChild(name);
    });
    card.appendChild(who);
  }
  if (event.note) card.appendChild(el('span', 'event-note', event.note));
  if (event.place) card.appendChild(el('span', 'event-note', event.place));
  if (event.source) card.appendChild(el('span', 'event-source', t('from', { name: event.source })));
  // Events from Google and Apple are changed there; only their type and people can be set here.
  card.onclick = () => (event.source ? openConnected(event) : openForm(event));
  return card;
}

function personButton(id, name, color) {
  const button = el('button', 'person');
  button.setAttribute('aria-pressed', String(person === id));
  const dot = el('span', 'dot');
  dot.style.background = color;
  button.appendChild(dot);
  button.appendChild(document.createTextNode(name));
  button.onclick = () => { person = id; draw(); };
  return button;
}

function draw() {
  document.documentElement.lang = lang;
  document.title = t('title');
  $('offline').textContent = t('offline');
  // Leave the page alone when a refresh brought nothing new, so it never swallows a tap.
  const key = JSON.stringify([lang, today, selected, month, person, loaded, events, family]);
  if (key === drawn) return;
  drawn = key;
  const focused = document.activeElement?.dataset.date;

  $('month').textContent = showDate(month, { month: 'long', year: 'numeric' });
  $('today').textContent = t('today');
  ['previous', 'next'].forEach((name) => {
    $(name).textContent = '';
    $(name).appendChild(icon(name, 28));
    $(name).setAttribute('aria-label', t(name));
  });
  $('lang').textContent = '';
  $('lang').appendChild(icon('globe', 22));
  $('lang').appendChild(el('span', '', t('lang.other')));
  $('lang').setAttribute('aria-label', `${t('lang.other')} · ${t('lang.switch')}`);

  $('people').textContent = '';
  $('people').setAttribute('aria-label', t('show'));
  if (family.profiles.length > 1) {
    $('people').appendChild(personButton(null, t('everyone'), EVERYONE_COLOR));
    family.profiles.forEach((p) => $('people').appendChild(personButton(p.id, p.name[lang], p.color)));
  }

  const start = gridStart();
  $('weekdays').textContent = '';
  for (let i = 0; i < 7; i += 1) $('weekdays').appendChild(el('span', '', dateText(addDays(start, i), lang, { weekday: 'short' })));
  const grid = $('grid');
  grid.textContent = '';
  grid.style.gridTemplateRows = `repeat(${weeks()}, minmax(0, 1fr))`;
  const lines = linesPerDay();
  for (let i = 0; i < weeks() * 7; i += 1) grid.appendChild(dayCell(addDays(start, i), lines));
  if (focused) grid.querySelector(`[data-date="${focused}"]`)?.focus({ preventScroll: true });

  $('day-name').textContent = (selected === today ? `${t('today')}, ` : '') + showDate(selected, LONG);
  const list = $('day-list');
  list.textContent = '';
  const planned = onDay(selected);
  planned.forEach((event) => list.appendChild(eventCard(event)));
  if (!planned.length && events && loaded === start) list.appendChild(el('p', 'muted', t('day.empty')));
  $('add').textContent = '';
  $('add').appendChild(icon('plus', 26));
  $('add').appendChild(el('span', '', t('add')));
  $('connect').textContent = t('connect');
}

// ---- Add and edit ----

function closeSheet() {
  $('sheet').hidden = true;
  $('sheet').textContent = '';
  sheetIsOpen = null;
  returnFocus?.focus?.();
}

function field(label, control, className) {
  const box = el('label', `field ${className || ''}`);
  box.appendChild(el('span', 'label', label));
  box.appendChild(control);
  return box;
}

function textBox(tag, value, max, onInput) {
  const box = el(tag);
  box.value = value;
  box.maxLength = max;
  box.oninput = () => onInput(box.value);
  return box;
}

function dateBox(value, onPick, optional) {
  const holder = el('span', 'date-box');
  const box = el('input');
  box.type = 'date';
  box.min = '1900-01-01';
  box.max = '2199-12-31';
  box.value = value || '';
  // The browser's own date box follows the device's language, so the date is spelled out below it.
  const caption = el('span', 'caption');
  const spell = () => { caption.textContent = box.value ? showDate(box.value, { ...LONG, year: 'numeric' }) : ''; };
  spell();
  box.oninput = () => { onPick(box.value); spell(); };
  box.required = !optional;
  holder.appendChild(box);
  holder.appendChild(caption);
  return holder;
}

function timeBox(value, emptyWord, onPick) {
  const box = el('select');
  box.appendChild(new Option(emptyWord, ''));
  const times = [];
  for (let i = 0; i < 96; i += 1) times.push(`${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')}`);
  if (value && !times.includes(value)) times.push(value);
  times.sort().forEach((time) => box.appendChild(new Option(showTime(time), time)));
  box.value = value || '';
  box.onchange = () => onPick(box.value || null);
  return box;
}

function choices(label, options, isOn, toggle) {
  const box = el('div', 'field wide');
  const name = el('span', 'label', label);
  const row = el('div', 'choices');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', label);
  const buttons = options.map((option) => {
    const button = el('button', 'choice');
    if (option.icon) button.appendChild(icon(option.icon, 22));
    if (option.color) {
      const dot = el('span', 'dot');
      dot.style.background = option.color;
      button.appendChild(dot);
    }
    button.appendChild(el('span', '', option.name));
    button.onclick = () => { toggle(option.id); mark(); button.dispatchEvent(new Event('input', { bubbles: true })); };
    row.appendChild(button);
    return button;
  });
  const mark = () => buttons.forEach((b, i) => b.setAttribute('aria-pressed', String(isOn(options[i].id))));
  mark();
  box.appendChild(name);
  box.appendChild(row);
  return box;
}

function kindChoices(draft) {
  // An event saved with a type that is no longer offered keeps it until someone picks another.
  const old = draft.kind && draft.kind !== 'none' && !KINDS.includes(draft.kind) ? [draft.kind] : [];
  return choices(t('kind.label'), [{ id: null, name: t('kind.auto') },
    ...[...KINDS, ...old].map((k) => ({ id: k, name: t(`kind.${k}`), icon: k })),
    { id: 'none', name: t('kind.none') }],
  (id) => draft.kind === id, (id) => { draft.kind = id; });
}

function peopleChoices(draft) {
  return choices(t('form.people'), [{ id: null, name: t('everyone'), color: EVERYONE_COLOR },
    ...family.profiles.map((p) => ({ id: p.id, name: p.name[lang], color: p.color }))],
  (id) => (id ? draft.people.includes(id) : !draft.people.length),
  (id) => {
    if (!id) draft.people = [];
    else if (draft.people.includes(id)) draft.people = draft.people.filter((p) => p !== id);
    else draft.people.push(id);
  });
}

// The window over the page that every form uses. A redraw keeps the place it was scrolled to.
function showSheet({ title, fields, error, foot, onSubmit, onInput }) {
  const sheet = $('sheet');
  const scroll = sheet.querySelector('.fields')?.scrollTop || 0;
  sheet.textContent = '';
  const form = el('form', 'form');
  form.noValidate = true;
  form.setAttribute('role', 'dialog');
  form.setAttribute('aria-modal', 'true');
  form.setAttribute('aria-labelledby', 'form-title');
  form.onsubmit = (e) => { e.preventDefault(); onSubmit(); };

  const head = el('div', 'form-head');
  const heading = el('h2', '', title);
  heading.id = 'form-title';
  heading.tabIndex = -1;
  head.appendChild(heading);
  const close = el('button', 'round');
  close.onclick = closeSheet;
  close.appendChild(icon('close', 26));
  close.setAttribute('aria-label', t('close'));
  head.appendChild(close);
  form.appendChild(head);
  form.appendChild(fields);
  form.addEventListener('input', () => { onInput(); form.querySelector('.error')?.remove(); });
  if (error) {
    const box = el('p', 'error', t(`error.${error}`));
    box.setAttribute('role', 'alert');
    form.appendChild(box);
  }
  form.appendChild(foot);
  sheet.appendChild(form);
  sheet.hidden = false;
  fields.scrollTop = scroll;
  heading.focus({ preventScroll: true });
}

const send = (method, url, body) => call(url, {
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const errorOf = (err) => (words.en[`error.${err.code}`] ? err.code : 'server');
const myZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function openForm(event) {
  returnFocus = document.activeElement;
  // Editing one day of a repeating event edits the whole series, so the form shows the series' own first day.
  const draft = event
    ? { ...event, title: { ...event.title }, people: [...event.people] }
    : { title: { en: '', gu: '' }, kind: null, date: selected, endDate: selected, start: '09:00', end: null, people: [], repeat: null, repeatUntil: null, note: '' };
  let error = null;
  let busy = false;
  let deleting = false;

  async function submit(method, body) {
    if (busy) return;
    busy = true;
    error = null;
    render();
    try {
      await send(method, `/api/events${event ? `/${event.id}` : ''}`, body);
      closeSheet();
      if (method === 'POST') goTo(draft.date);
      refresh();
    } catch (err) {
      busy = false;
      deleting = false;
      error = errorOf(err);
      render();
      if (error === 'missing') refresh();
    }
  }

  function button(className, label, onClick) {
    const node = el('button', className, label);
    node.disabled = busy;
    node.onclick = onClick;
    return node;
  }

  function render() {
    const fields = el('div', 'fields');
    if (event?.repeat) fields.appendChild(el('p', 'hint wide', t('form.editsAll')));
    fields.appendChild(kindChoices(draft));
    // The language on screen comes first.
    (lang === 'gu' ? ['gu', 'en'] : ['en', 'gu']).forEach((l) => {
      const box = textBox('input', draft.title[l], 120, (v) => { draft.title[l] = v; });
      box.lang = l;
      fields.appendChild(field(t(l === 'gu' ? 'form.titleGu' : 'form.titleEn'), box));
    });
    fields.appendChild(el('p', 'hint wide', t('form.titleHint')));
    fields.appendChild(field(t('form.date'), dateBox(draft.date, (v) => {
      // Moving the first day keeps the event the same length.
      if (v && draft.date) draft.endDate = addDays(v, Math.max(0, dayNumber(draft.endDate || draft.date) - dayNumber(draft.date)));
      draft.date = v;
      const last = fields.querySelector('.last-day');
      const fresh = field(t('form.endDate'), dateBox(draft.endDate, (d) => { draft.endDate = d; }), 'last-day');
      last.replaceWith(fresh);
    })));
    fields.appendChild(field(t('form.endDate'), dateBox(draft.endDate, (v) => { draft.endDate = v; }), 'last-day'));

    const endField = field(t('form.end'), timeBox(draft.end, t('form.noEnd'), (v) => { draft.end = v; }));
    endField.hidden = !draft.start;
    fields.appendChild(field(t('form.start'), timeBox(draft.start, t('allDay'), (v) => {
      draft.start = v;
      endField.hidden = !v;
    })));
    fields.appendChild(endField);

    if (family.profiles.length) {
      fields.appendChild(peopleChoices(draft));
    }

    const untilField = field(t('form.repeatUntil'), dateBox(draft.repeatUntil, (v) => { draft.repeatUntil = v || null; }, true));
    untilField.hidden = !draft.repeat;
    const repeat = el('select');
    REPEATS.forEach((r) => repeat.appendChild(new Option(t(`repeat.${r}`), r)));
    repeat.value = draft.repeat || 'none';
    repeat.onchange = () => {
      draft.repeat = repeat.value === 'none' ? null : repeat.value;
      untilField.hidden = !draft.repeat;
    };
    fields.appendChild(field(t('form.repeat'), repeat));
    fields.appendChild(untilField);
    fields.appendChild(field(t('form.note'), textBox('textarea', draft.note, 1000, (v) => { draft.note = v; }), 'wide'));

    const foot = el('div', 'form-foot');
    if (deleting) {
      foot.appendChild(el('span', 'question', t(event.repeat ? 'delete.which' : 'delete.sure')));
      if (event.repeat) foot.appendChild(button('danger', t('delete.one', { day: showDate(event.from, SHORT) }), () => submit('DELETE', { day: event.from })));
      foot.appendChild(button('danger', t(event.repeat ? 'delete.all' : 'delete.yes'), () => submit('DELETE', {})));
      foot.appendChild(button('pill', t('cancel'), () => { deleting = false; render(); }));
    } else {
      if (event) foot.appendChild(button('pill delete', t('delete'), () => { deleting = true; render(); }));
      foot.appendChild(button('pill', t('cancel'), closeSheet));
      const save = button('primary', t('save'));
      save.type = 'submit';
      foot.appendChild(save);
    }
    showSheet({
      title: t(event ? 'edit' : 'add'),
      fields,
      error,
      foot,
      onInput: () => { error = null; },
      onSubmit: () => submit(event ? 'PUT' : 'POST', { ...draft, timeZone: myZone() }),
    });
  }

  sheetIsOpen = render;
  render();
}

// ---- Type and people of a Google or Apple event ----

function openConnected(event) {
  returnFocus = document.activeElement;
  const draft = { kind: event.kind, people: [...event.people] };
  const changed = () => ({
    ...(draft.kind !== event.kind && { title: event.title.en, kind: draft.kind }),
    ...(draft.people.slice().sort().join() !== event.people.slice().sort().join() && { uid: event.uid, people: draft.people }),
  });
  let error = null;
  let busy = false;
  function render() {
    const fields = el('div', 'fields');
    fields.appendChild(el('h3', 'wide', titleOf(event)));
    if (family.profiles.length && event.uid) {
      fields.appendChild(peopleChoices(draft));
      fields.appendChild(el('p', 'hint wide', t('connected.who')));
    }
    if (event.title.en) {
      fields.appendChild(kindChoices(draft));
      fields.appendChild(el('p', 'hint wide', t('connected.type')));
    }
    fields.appendChild(el('p', 'hint wide', t('connected.kept')));
    const foot = el('div', 'form-foot');
    const cancel = el('button', 'pill', t('cancel'));
    cancel.onclick = closeSheet;
    foot.appendChild(cancel);
    const save = el('button', 'primary', t('save'));
    save.type = 'submit';
    save.disabled = busy;
    foot.appendChild(save);
    showSheet({
      title: t('edit'),
      fields,
      error,
      foot,
      onInput: () => { error = null; },
      onSubmit: async () => {
        if (busy) return;
        busy = true;
        render();
        try {
          await send('PUT', '/api/connected-events', changed());
          closeSheet();
          refresh();
        } catch (err) {
          busy = false;
          error = errorOf(err);
          render();
        }
      },
    });
  }
  sheetIsOpen = render;
  render();
}

// ---- Connected calendars ----

function openCalendars() {
  returnFocus = document.activeElement;
  const draft = { kind: 'google', url: '', name: '', people: [] };
  let calendars = null;
  let error = null;
  let busy = false;
  let removing = null;

  async function attempt(work) {
    if (busy) return;
    busy = true;
    error = null;
    render();
    try {
      await work();
      calendars = (await call('/api/calendars')).calendars;
      refresh();
    } catch (err) {
      error = errorOf(err);
    }
    busy = false;
    removing = null;
    if (sheetIsOpen === render) render();
  }

  function row(calendar) {
    const box = el('div', 'connected wide');
    const text = el('div', 'connected-text');
    text.appendChild(el('strong', '', calendar.name));
    const names = family.profiles.filter((p) => calendar.people.includes(p.id)).map((p) => p.name[lang]).join(', ') || t('everyone');
    text.appendChild(el('span', 'muted', `${t(`source.${calendar.kind}`)} · ${names}`));
    const at = new Date(calendar.updated);
    const day = [at.getFullYear(), at.getMonth() + 1, at.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
    const clock = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
    const updated = `${showDate(day, SHORT)}, ${showTime(clock)}`;
    text.appendChild(el('span', calendar.failed ? 'failed' : 'muted', t(calendar.failed ? 'connected.failed' : 'connected.updated', { when: updated })));
    box.appendChild(text);
    const sure = removing === calendar.id;
    const remove = el('button', sure ? 'danger' : 'pill', t(sure ? 'disconnect.sure' : 'disconnect'));
    remove.disabled = busy;
    remove.onclick = () => {
      if (sure) attempt(() => send('DELETE', `/api/calendars/${calendar.id}`, {}));
      else { removing = calendar.id; render(); }
    };
    box.appendChild(remove);
    return box;
  }

  function render() {
    const fields = el('div', 'fields');
    fields.appendChild(el('p', 'hint wide', t('connect.about')));
    (calendars || []).forEach((c) => fields.appendChild(row(c)));
    fields.appendChild(el('h3', 'wide', t('connect.new')));
    const steps = el('ol', 'steps wide');
    const showSteps = () => {
      steps.textContent = '';
      ['1', '2', '3'].forEach((n) => steps.appendChild(el('li', '', t(`steps.${draft.kind}.${n}`))));
    };
    showSteps();
    fields.appendChild(choices(t('connect.kind'), ['google', 'apple'].map((k) => ({ id: k, name: t(`source.${k}`) })),
      (id) => draft.kind === id, (id) => { draft.kind = id; showSteps(); }));
    fields.appendChild(steps);
    const link = textBox('input', draft.url, 2000, (v) => { draft.url = v; });
    link.autocomplete = 'off';
    link.spellcheck = false;
    fields.appendChild(field(t('connect.link'), link, 'wide'));
    fields.appendChild(el('p', 'hint wide', t('connect.private')));
    fields.appendChild(field(t('connect.name'), textBox('input', draft.name, 60, (v) => { draft.name = v; }), 'wide'));
    if (family.profiles.length) fields.appendChild(peopleChoices(draft));

    const foot = el('div', 'form-foot');
    const done = el('button', 'pill', t('close'));
    done.onclick = closeSheet;
    foot.appendChild(done);
    const save = el('button', 'primary', t(busy ? 'connect.busy' : 'connect.save'));
    save.type = 'submit';
    save.disabled = busy;
    foot.appendChild(save);
    showSheet({
      title: t('connect'),
      fields,
      error,
      foot,
      onInput: () => { error = null; },
      onSubmit: () => attempt(async () => {
        await send('POST', '/api/calendars', { ...draft, timeZone: myZone() });
        Object.assign(draft, { url: '', name: '', people: [] });
      }),
    });
  }

  sheetIsOpen = render;
  render();
  call('/api/calendars').then((got) => {
    calendars ||= got.calendars;
    if (sheetIsOpen === render && calendars.length) render();
  }).catch(() => { error = 'server'; if (sheetIsOpen === render) render(); });
}

// ---- Start ----

function setLang(next) {
  lang = next === 'gu' ? 'gu' : 'en';
  if (!words) return;
  draw();
  sheetIsOpen?.(); // What was typed so far stays in the form.
}

window.addEventListener('message', (event) => {
  if (event.source === parent && event.data?.type === 'hub:lang') setLang(event.data.lang);
});
document.addEventListener('keydown', (e) => {
  if (!sheetIsOpen) return;
  if (e.key === 'Escape') closeSheet();
  if (e.key !== 'Tab') return;
  const stops = [...$('sheet').querySelectorAll('button, input, select, textarea')].filter((n) => !n.disabled && n.offsetParent);
  const edge = e.shiftKey ? stops[0] : stops[stops.length - 1];
  if (document.activeElement === edge || !$('sheet').contains(document.activeElement)) {
    e.preventDefault();
    (e.shiftKey ? stops[stops.length - 1] : stops[0]).focus();
  }
});

async function start() {
  try {
    const [en, gu] = await Promise.all([call('/locales/en.json'), call('/locales/gu.json')]);
    words = { en, gu };
  } catch {
    setTimeout(start, 5000);
    return;
  }
  // Inside the hub, the hub's own button switches the language.
  $('lang').hidden = window.parent !== window;
  $('lang').onclick = () => setLang(lang === 'gu' ? 'en' : 'gu');
  $('previous').onclick = () => goTo(addMonths(month, -1));
  $('next').onclick = () => goTo(addMonths(month, 1));
  $('today').onclick = () => goTo(today);
  $('add').onclick = () => openForm(null);
  $('connect').onclick = openCalendars;
  window.addEventListener('resize', () => { drawn = ''; draw(); });
  draw();
  refresh();
  setInterval(() => {
    const now = localToday();
    if (now !== today) {
      // A wall screen stays open for weeks: move along at midnight unless someone is looking at another day.
      const follow = selected === today && !sheetIsOpen;
      today = now;
      if (follow) goTo(today);
    }
    refresh();
  }, REFRESH_MS);
}

start();
