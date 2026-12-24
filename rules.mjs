// Matching rules: decide whether a headline or a channel post reports an attack ON Iran
// happening now, rather than talk about one (threats, analysis, speeches, past strikes)
// or Iran attacking someone else.
//
// Tuned against 54 days of real data (Nov 1 - Dec 24 2026): VahidOnline posts and Google
// News headlines. See test/rules.test.mjs for the real examples used.
//
// Each matcher returns null, or { place, kind } where kind is 'eyewitness' or 'report'.

export const normalize = (s) =>
  s.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\u200c\u200d\u200f]/g, ' ').replace(/\s+/g, ' ');

// ---------- Places and actors ----------
const PLACES_EN = [
  'iran', 'iranian', 'tehran', 'isfahan', 'esfahan', 'natanz', 'fordow', 'fordo', 'tabriz', 'shiraz',
  'bushehr', 'kermanshah', 'qeshm', 'jask', 'chabahar', 'bandar abbas', 'kharg', 'kish', 'ahvaz', 'ahwaz',
  'abadan', 'khorramshahr', 'mashhad', 'qom', 'yazd', 'kerman', 'zahedan', 'sanandaj', 'urmia', 'hamadan',
  'arak', 'dezful', 'karaj', 'parchin', 'khondab', 'semnan', 'lavasan', 'damavand', 'rasht', 'sirik',
  'mahshahr', 'minab', 'khuzestan', 'hormozgan',
].join('|');
const PLACES_FA = [
  'ایران', // must stay first: FA_PLACE drops it (too generic on its own)
  'تهران', 'اصفهان', 'نطنز', 'فردو', 'تبریز', 'شیراز', 'بوشهر', 'کرمانشاه', 'قشم', 'جاسک', 'چابهار',
  'بندرعباس', 'بندر عباس', 'خارک', 'کیش', 'اهواز', 'آبادان', 'خرمشهر', 'مشهد', 'قم', 'یزد', 'کرمان',
  'زاهدان', 'سنندج', 'ارومیه', 'همدان', 'اراک', 'دزفول', 'کرج', 'پارچین', 'خنداب', 'سمنان', 'لواسان',
  'دماوند', 'رشت', 'سیریک', 'صفادشت', 'ملارد', 'پرند', 'بیدگنه', 'شهریار', 'اسلامشهر', 'پاکدشت',
  'ورامین', 'میناب', 'کنارک', 'بندر لنگه', 'لار', 'ماهشهر', 'بندر امام', 'خوزستان', 'هرمزگان',
  'کردستان', 'سیستان', 'بلوچستان', 'لرستان', 'ایلام', 'گیلان', 'مازندران', 'البرز', 'نوشهر', 'بابلسر',
  'گرگان', 'بیرجند', 'سبزوار', 'نیشابور',
].join('|');
const ACTORS_EN = 'israel|israeli|idf|u\\.s\\.|us|usa|united states|american|america|pentagon|centcom|trump';
const ACTORS_FA = 'آمریکا|امریکا|اسرائیل|اسراییل|ایالات متحده|سنتکام|ارتش اسرائیل|جنگنده';

// Persian has no \b in JS regex: a name must not touch other letters ("قم" inside "رقم").
const B = (alt) => `(?<!\\p{L})(?:${alt})(?!\\p{L})`;

// ---------- English headlines ----------
// Talk, hypotheticals, analysis and market news. Any of these and the headline is skipped.
const EN_TALK = new RegExp('\\b(' + [
  'could', 'would', 'may', 'might', 'should', 'shouldn.t', 'can', 'must', 'if', 'whether',
  'plans?', 'planned', 'planning', 'prepar\\w*', 'ready', 'readiness', 'options?', 'scenarios?',
  'threat\\w*', 'warns?', 'warned', 'warning', 'vows?', 'hints?', 'teases?', 'signals?',
  'consider\\w*', 'weigh\\w*', 'mulls?', 'discuss\\w*', 'debat\\w*', 'inclined', 'open to',
  'possible', 'possibility', 'potential', 'likel\\w*', 'unlikely', 'odds', 'risk', 'fears?', 'worr\\w*', 'concerns?',
  'press\\w*', 'lobb\\w*', 'urg\\w*', 'push\\w*', 'seeks?', 'calls? for', 'wants?', 'asks?', 'backs?', 'backed',
  'green light', 'blocks?', 'blocked', 'rejects?', 'delays?', 'rules? out', 'ruled out', 'need not', 'dare',
  'no (?:immediate|new|need|plans?|reason)', 'sees no', 'plays? down', 'downplays?', 'says he', 'choice',
  'den(?:y|ies|ied)', 'not true', 'claims? (?:us|u\\.s\\.|israel)', 'accuses?', 'condemns?',
  'miscalculation', 'mistake', 'unlawful', 'illegal', 'legality', 'promise\\w*', 'renewed', 'nuclear strike',
  'analysis', 'opinion', 'explainer', 'how', 'why', 'what', 'poll', 'anniversary', 'story of', 'picked',
  'caused', 'since', 'last (?:year|month|june)', 'in june', '12-day', 'laid to rest', 'paying', 'price',
  'tells? (?:cnn|fox|nbc|abc|cbs)', 'oil', 'crude', 'brent', 'stocks?', 'markets?', 'video', 'watch',
].join('|') + ')\\b|\\bin (iraq|syria|lebanon|yemen|gaza|the gulf of oman)\\b|clip:|live blog|\\?', 'i');
const EN_SEA = /\b(sea drone|boats?|vessels?|ships?|tankers?|mines?|minelayer|drone boat|fast attack craft)\b/i;
// Actor -> attack verb -> Iranian place, in that order ("US strikes Iran's Qeshm Island").
const EN_DIRECTED = new RegExp(
  `\\b(${ACTORS_EN})\\b[^.;:|]{0,40}?\\b(strikes?|struck|hits?|attacks?|attacked|bombs?|bombed|bombing|` +
  `launch(?:es|ed)? (?:air ?strikes?|strikes?|attacks?|missiles?)|carr(?:y|ies|ied) out (?:air ?)?strikes?|` +
  `conducts? (?:air ?)?strikes?|pound(?:s|ed)?|target(?:s|ed)?|resumes? (?:air ?)?strikes?)\\b` +
  `[^.;:|]{0,30}?\\b(?:on |in |against )?(${PLACES_EN})\\b`, 'i');
// "Explosions heard in Qeshm", "Air defence activated over Tehran".
const EN_EVENT = new RegExp(
  `\\b(explosions?|blasts?|air ?strikes?|air defen[cs]es?)\\b[^.;:|]{0,25}?` +
  `\\b(heard|reported|rock\\w*|hits?|shake\\w*|in|near|at|over|across|on|activated)\\b[^.;:|]{0,15}?\\b(${PLACES_EN})\\b`, 'i');

export function newsMatch(title) {
  const t = normalize(title);
  if (EN_TALK.test(t)) return null;
  const m = t.match(EN_DIRECTED);
  if (m) {
    // "US strikes Iranian boat" is a naval clash, not an attack on Iranian soil.
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 25);
    if (EN_SEA.test(after)) return null;
    // Lower-case "us" is the pronoun, not the country.
    if (m[1] === 'us') return null;
    return { place: m[3].toLowerCase(), kind: 'report' };
  }
  const e = t.match(EN_EVENT);
  return e ? { place: e[3].toLowerCase(), kind: /explosion|blast/i.test(e[1]) ? 'eyewitness' : 'report' } : null;
}

// ---------- Persian channel posts ----------
// Sounds of blasts, air defence firing, sirens: the fastest signal, usually readers' messages.
const FA_EYEWITNESS = /صدای (?:چند |یک |دو |سه |چندین )?(?:انفجار|مهیب|بمب|شلیک|پدافند|جنگنده)|انفجار(?:ها|های)? ?(?:مهیب|شدید|بزرگ)|(?:فعال شدن|فعالیت|شلیک) پدافند|پدافند (?:هوایی )?(?:فعال|شلیک)|آژیر خطر/g;
const FA_DIRECTED = new RegExp(
  `${B(ACTORS_FA)}[^.!؟\\n]{0,70}?(?:حمله|حملات|بمباران|هدف قرار|اصابت|موشک)[^.!؟\\n]{0,50}?(${PLACES_FA})(?!\\p{L})`, 'u');
const FA_TARGETED = new RegExp(
  `${B(`(${PLACES_FA})`)}[^.!؟\\n]{0,50}?(?:هدف حمله|مورد حمله|بمباران شد|هدف حملات|اصابت (?:کرد|موشک)|حمله هوایی|حمله موشکی|حمله پهپادی)`, 'u');
const FA_PLACE = new RegExp(B(`(${PLACES_FA.replace(/^ایران\|/, '')})`), 'u'); // a specific place, not just "Iran"
const FA_IRAN_ATTACKER = /(?:حمله|حملات|حملهٔ) ?(?:ایران|سپاه|جمهوری اسلامی|حوثی)[^.]{0,10} به|^[^.]{0,20}(?:سپاه|نیروی هوافضا|ارتش جمهوری اسلامی)[^.]{0,150}(?:هدف قرار|حمله کرد|حمله کرده)/;
const FA_TALK = /گفت|گفته|می گوید|اظهارات|سخنان|مصاحبه|گفت وگو|هشدار|تهدید|در صورت|اگر |احتمال|ممکن است|قصد|برنامه|آماده|ترجمه ماشین|تکذیب|مدعی|ادعا|پیش بینی|مذاکر|توافق|بیانیه|نشست|تحلیل|کارشناس/;
const FA_IGNORE = /زمین ?لرزه|زلزله|حمله قلبی|سایبری|کپسول گاز|نشت گاز|انفجار گاز|مانور|رزمایش/;

export function tgMatch(text) {
  const t = normalize(text);
  if (FA_IGNORE.test(t)) return null;
  const lead = t.slice(0, 220);
  // Eyewitness cue near a named Iranian place (so a blast in Kuwait isn't pinned on a city
  // mentioned further down the post).
  for (const m of t.matchAll(FA_EYEWITNESS)) {
    const p = t.slice(Math.max(0, m.index - 100), m.index + m[0].length + 100).match(FA_PLACE);
    if (p) return { place: p[1], kind: 'eyewitness' };
  }
  // Iran / the IRGC as the attacker: "حمله ایران به بحرین", "سپاه ... هدف قرار داد".
  if (FA_IRAN_ATTACKER.test(lead)) return null;
  if (!FA_TALK.test(lead)) {
    // "US/Israel attacked <place>" or "<place> was attacked", reported as news.
    const d = lead.match(FA_DIRECTED) || lead.match(FA_TARGETED);
    if (d) return { place: d[1], kind: 'report' };
    // A blast in a named place.
    const p = /انفجار/.test(lead) && lead.match(FA_PLACE);
    if (p) return { place: p[1], kind: 'report' };
  }
  // The channel sometimes posts English headlines.
  return newsMatch(lead);
}
