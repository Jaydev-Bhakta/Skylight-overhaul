// Time zones: what the family's own clock shows at a given moment.
const formats = new Map();

function format(timeZone) {
  if (!formats.has(timeZone)) {
    formats.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }));
  }
  return formats.get(timeZone);
}

export function goodZone(zone) {
  try {
    return typeof zone === 'string' && zone && format(zone) ? zone : null;
  } catch {
    return null;
  }
}

export function clockIn(timeZone, moment) {
  const p = Object.fromEntries(format(timeZone).formatToParts(moment).map(({ type, value }) => [type, value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// The moment (in milliseconds) when a clock in the zone shows this date and time.
export function momentOf(date, time, timeZone) {
  const wanted = Date.parse(`${date}T${time}:00Z`);
  let moment = wanted;
  // The second pass settles times next to a clock change.
  for (let i = 0; i < 2; i += 1) {
    const shown = clockIn(timeZone, new Date(moment));
    moment += wanted - Date.parse(`${shown.date}T${shown.time}:00Z`);
  }
  return moment;
}
