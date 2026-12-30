// Dates and times shared by the server and the page.
// A date is "2027-01-31" and a time is "17:30", always as the family's own clock shows them, with no time zone.

const DAY = 86400000;
export const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / DAY;
export const dateOf = (number) => new Date(number * DAY).toISOString().slice(0, 10);
export const addDays = (date, n) => dateOf(dayNumber(date) + n);
export const weekday = (date) => new Date(dayNumber(date) * DAY).getUTCDay(); // 0 is Sunday

// The same day of the month n months later, or the last day when that month is shorter.
export function addMonths(date, n) {
  const [y, m, d] = date.split('-').map(Number);
  const last = new Date(Date.UTC(y, m + n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, last))).toISOString().slice(0, 10);
}

export function dateText(date, lang, options) {
  return new Intl.DateTimeFormat(lang === 'gu' ? 'gu-IN-u-nu-latn' : 'en-US', { ...options, timeZone: 'UTC' })
    .format(new Date(dayNumber(date) * DAY));
}

// Gujarati says the part of the day instead of AM and PM.
export function timeText(time, lang) {
  const [hour, minutes] = time.split(':');
  const h = Number(hour);
  const clock = `${h % 12 || 12}:${minutes}`;
  if (lang !== 'gu') return `${clock} ${h < 12 ? 'AM' : 'PM'}`;
  const part = h < 4 || h >= 20 ? 'રાત્રે' : h < 12 ? 'સવારે' : h < 16 ? 'બપોરે' : 'સાંજે';
  return `${part} ${clock}`;
}
