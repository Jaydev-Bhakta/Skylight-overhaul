// Guesses an event's type from its title, place and notes. Everything happens here on the server; nothing is sent anywhere.

// Gujarati words are matched from the start of a word, since endings change.
const words = (english, gujarati) => new RegExp(`\\b(?:${english})\\b${gujarati ? `|(?<![\\p{L}\\p{M}])(?:${gujarati})` : ''}`, 'iu');

const MEDICAL = 'hospitals?|clinics?|medical|doctors?|physicians?|surgery|surgical|surgeon|urgent care|emergency room|health (?:system|network|cent(?:er|re))|healthcare cent(?:er|re)'
  + '|(?:family|internal|sports) medicine|dentists?|dental|dentistry|orthodontics?|orthodontist|pa?ediatrics?|pa?ediatrician|ob-?gyn|gyna?ecology|gyna?ecologist|obstetrics'
  + '|(?:cardi|dermat|neur|onc|ur|radi|rheumat|nephr|ophthalm|pulmon|audi|endocrin|gastroenter|allerg|hemat)olog(?:y|ist)|orthopa?edics?|podiatr(?:y|ist)|psychiatr(?:y|ist)|optometr(?:y|ist)'
  + '|physical therapy|physiotherapy|chemotherapy|dialysis|mammogram|ultrasound|colonoscopy|endoscopy|biopsy|mri|ct scan|x-?rays?|blood (?:test|work|draw)|lab work'
  + '|eye exam|vaccines?|vaccinations?|immunizations?|flu shot|annual physical|mychart|upmc|kaiser permanente|mount sinai|johns hopkins|langone|sutter health';
const MEDICAL_GU = 'ડૉક્ટર|ડોક્ટર|ડૉકટર|ડોકટર|દવાખાન|હોસ્પિટલ|દાંત';

// Rules for the title. The first match wins, so the order matters: "Bill: dentist" is a bill.
const RULES = [
  // "Bill" is also a name, so the word alone is not enough.
  ['bill', /^\s*bills?\s*[:\-–—]/iu],
  // A birthday party is somewhere to be, and a birthday gift is something to do, so neither counts as a birthday.
  ['birthday', new RegExp(`^(?!.*\\b(?:party|dinner|lunch|brunch|breakfast|picnic|celebration|gifts?|presents?|cake|card|buy|order|pick ?up)\\b)(?!.*પાર્ટી).*(?:${words('birthdays?|b-?day', 'જન્મદિ|જન્મ દિ|વર્ષગાંઠ').source})`, 'isu')],
  ['bill', words(
    '(?:electric(?:ity)?|power|gas|water|sewer|sewage|trash|phone|cell|mobile|internet|cable|utility|utilities|credit card|card|medical|hospital|doctor|dental|tax) bills?'
    + '|bills? (?:due|pay(?:ment)?)|pay (?:the )?(?:bills?|rent)|(?:car|auto|student|home|personal) loan|loan payment|payment due|autopay|auto-pay'
    + '|mortgage|rent due|premium|invoice|credit card (?:payment|due)|insurance (?:payment|due)|property tax(?:es)?',
    'બિલ|હપ્તો|હપ્તા|ભાડું|પ્રીમિયમ')],
  ['doctor', words(
    `${MEDICAL}|dr\\.? \\p{L}+|check-?up|therapist|vet`, MEDICAL_GU)],
  ['travel', words(
    'flights?|fly(?:ing)? to|airport|airlines?|layover|trip|vacation|travel(?:ing|ling)?|hotel|airbnb|cruise|amtrak|train to|bus to|drive to|rental car|car rental|stay at',
    'પ્રવાસ|ફ્લાઇટ|ફ્લાઈટ|મુસાફરી|એરપોર્ટ|વિમાન')],
  ['gathering', words(
    'party|celebration|dinner|lunch|brunch|breakfast|bbq|barbecue|cookout|potluck|picnic|wedding|reception|engagement|baby shower|bridal shower|reunion|get-?together|game night|housewarming',
    'પાર્ટી|લગ્ન|જમણ|મેળાવડ|સગાઈ|સગાઇ')],
  ['reminder', words(
    'remind(?:er)?|remember to|don[’\']?t forget|pick up|drop off|renew(?:al)?|expires?|deadline|due|trash|recycling|take out|return',
    'યાદ')],
];

// Places and notes hold all sorts of words, so only clear medical ones count there. "Dr" is left to the
// patterns below, because in an address it means Drive, and "MD" is left out, because it is also Maryland.
const MEDICAL_DETAILS = [
  words(`${MEDICAL}|patient (?:name|portal|id|information|instructions)|your (?:doctor|provider|physician)|(?:follow-?up|telehealth|video) visit|copay|check-?in for your appointment`, MEDICAL_GU),
  /(?:^|[:;,(\n]|\b(?:[Ww]ith|[Ss]ee|[Vv]isit|[Pp]rovider|[Bb]y))\s*(?:Dr|DR)\.?\s+\p{Lu}\p{L}+/u,
  /\p{L}{2,},? (?:M\.D\.|D\.O\.|D\.D\.S\.|DDS|DMD)(?!\p{L})/u,
];

export function plainText(value) {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/https?:\/\/\S+/gi, ' ').replace(/&nbsp;/gi, ' ').slice(0, 5000);
}

// "details" are the place and notes. "calendar" is the name of the calendar the event came from.
export function guessType({ titles = [], details = [], calendar = '' }) {
  const from = (text) => RULES.find(([, pattern]) => pattern.test(text))?.[0];
  const title = titles.filter(Boolean).map(from).find(Boolean);
  // The title decides, unless it is as vague as a reminder and the details are about a hospital.
  if (title && title !== 'reminder') return title;
  if (details.some((text) => text && MEDICAL_DETAILS.some((pattern) => pattern.test(plainText(text))))) return 'doctor';
  return title || from(calendar) || null;
}

// Titles that differ only in numbers, such as this month's amount, count as the same event.
export function titleKey(title) {
  const plain = title.toLowerCase();
  return plain.replace(/[^\p{L}\p{M}]+/gu, ' ').trim() || plain.trim();
}
