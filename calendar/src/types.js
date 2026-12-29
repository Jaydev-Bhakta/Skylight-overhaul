// Guesses an event's type from its words. Everything happens here on the server; no title is sent anywhere.

// Gujarati words are matched from the start of a word, since endings change.
const words = (english, gujarati) => new RegExp(`\\b(?:${english})\\b${gujarati ? `|(?<![\\p{L}\\p{M}])(?:${gujarati})` : ''}`, 'iu');

// The first match wins, so the order matters: a "birthday dinner" is a birthday, and "Bill: dentist" is a bill.
const RULES = [
  // "Bill" is also a name, so the word alone is not enough.
  ['bill', /^\s*bills?\s*[:\-–—]/iu],
  ['birthday', words('birthdays?|b-?day', 'જન્મદિ|જન્મ દિ|વર્ષગાંઠ')],
  ['bill', words(
    '(?:electric(?:ity)?|power|gas|water|sewer|sewage|trash|phone|cell|mobile|internet|cable|utility|utilities|credit card|card|medical|hospital|doctor|dental|tax) bills?'
    + '|bills? (?:due|pay(?:ment)?)|pay (?:the )?(?:bills?|rent)|(?:car|auto|student|home|personal) loan|loan payment|payment due|autopay|auto-pay'
    + '|mortgage|rent due|premium|invoice|credit card (?:payment|due)|insurance (?:payment|due)|property tax(?:es)?',
    'બિલ|હપ્તો|હપ્તા|ભાડું|પ્રીમિયમ')],
  ['doctor', words(
    'doctors?|dr\\.? \\p{L}+|dentist|dental|orthodontist|pediatrician|dermatologist|cardiologist|optometrist|eye exam|check-?up|clinic|hospital|surgery'
    + '|vaccines?|vaccination|flu shot|blood (?:test|work)|lab work|x-?ray|mri|physical therapy|therapist|annual physical|vet',
    'ડૉક્ટર|ડોક્ટર|ડૉકટર|ડોકટર|દવાખાન|હોસ્પિટલ|દાંત')],
  ['travel', words(
    'flights?|fly(?:ing)? to|airport|airlines?|layover|trip|vacation|travel(?:ing|ling)?|hotel|airbnb|cruise|amtrak|train to|bus to|drive to|rental car|car rental|stay at',
    'પ્રવાસ|ફ્લાઇટ|ફ્લાઈટ|મુસાફરી|એરપોર્ટ|વિમાન')],
  ['gathering', words(
    'party|dinner|lunch|brunch|breakfast|bbq|barbecue|cookout|potluck|picnic|wedding|reception|engagement|baby shower|bridal shower|reunion|get-?together|game night|housewarming',
    'પાર્ટી|લગ્ન|જમણ|મેળાવડ|સગાઈ|સગાઇ')],
  ['reminder', words(
    'remind(?:er)?|remember to|don[’\']?t forget|pick up|drop off|renew(?:al)?|expires?|deadline|due|trash|recycling|take out|return',
    'યાદ')],
];

export function guessType(...texts) {
  for (const text of texts) {
    const rule = text && RULES.find(([, pattern]) => pattern.test(text));
    if (rule) return rule[0];
  }
  return null;
}

// Titles that differ only in numbers, such as this month's amount, count as the same event.
export function titleKey(title) {
  const plain = title.toLowerCase();
  return plain.replace(/[^\p{L}\p{M}]+/gu, ' ').trim() || plain.trim();
}
