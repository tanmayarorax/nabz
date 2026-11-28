// Spoken-answer parsers (ta/hi/en first-class + core bn/te/kn/mr). Pure, no DOM.
// Everything runs on the phone with no tokens (SPEC §9): tables + a small number grammar.
import type { BP, Condition, Lang, Sex, Sugar } from './types.js';

type Cmp = NonNullable<Sugar['cmp']>;

// =====================================================================================
// 1. Text -> tokens
// =====================================================================================
export interface Tok { raw: string; low: string; key: string }

const DIGIT_RE = /[०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]/g;
const asciiDigits = (s: string) => s.replace(DIGIT_RE, (c) => String((c.codePointAt(0)! & 0x7f) - 0x66));

/** Script-level clean-up shared by the lexicons and the input, so both sides compare equal. */
function nativeNorm(s: string): string {
  return s.normalize('NFC')
    .replace(/[‌‍़়਼઼଼಼]/g, '') // ZWJ/ZWNJ, nukta (ड़ -> ड)
    .replace(/ँ/g, 'ं').replace(/ঁ/g, 'ং');      // candrabindu -> anusvara
}

/** Romanised spelling skeleton: "nooththi"/"noothi" -> "nuthi", "assi"/"asi" -> "asi", "ezhu" -> "elu". */
function skel(w: string): string {
  return w.replace(/ph/g, 'f').replace(/w/g, 'v').replace(/zh/g, 'l')
    .replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a')
    .replace(/([kgcjtdpbs])\1h/g, '$1h').replace(/([kgcjtdpbs]h)\1+/g, '$1').replace(/(.)\1+/g, '$1')
    .replace(/([aeiou])h$/, '$1');
}

const isLatin = (w: string) => /^[a-z]+$/.test(w);
export function wordKey(word: string): string {
  const low = nativeNorm(word.toLowerCase());
  return isLatin(low) ? skel(low) : low;
}

/** Split an utterance into tokens. "/" and "-" become their own tokens (BP separators). */
export function tokenize(text: string): Tok[] {
  const t = asciiDigits(nativeNorm(text ?? ''))
    .replace(/['’‘`]/g, '')
    .replace(/(?<!\d)\.|\.(?!\d)/g, ' ')
    .replace(/(\d)(?=[^\d.\s])/g, '$1 ').replace(/([^\d.\s])(?=\d)/g, '$1 ')
    .replace(/(?<=\p{L})-(?=\p{L})/gu, ' ') // typed "twenty-one": a hyphen between letters is a word break, not a BP separator
    .replace(/[/\-–—]/g, ' $& ')
    .split(/[\s,;:!?।॥"“”()[\]{}…*_=+<>|\\&]+/)
    .filter(Boolean);
  return t.map((raw) => ({ raw, low: raw.toLowerCase(), key: wordKey(raw) }));
}

// =====================================================================================
// 2. Number lexicon
// =====================================================================================
// z zero · u unit 1-9 · t tens (>=20 absorbs a following unit) · n other complete 1-99 · h hundred word
// (multiplier or 100 alone) · hc complete hundreds that absorb a following 1-99 (nooththi, irunooru)
// f fractional multiplier before h (dedh 1.5) · m modifier (sava +.25, saadhe +.5, paune -.25) · pt "point"
type NK = 'z' | 'u' | 't' | 'n' | 'h' | 'hc' | 'f' | 'm' | 'pt';
interface NumE { v: number; k: NK; en?: boolean; weak?: boolean }
const NUM = new Map<string, NumE>();
/** Same spelling mapped to two different numbers: must stay empty (tested). */
export const LEXICON_CONFLICTS: string[] = [];

function add(words: string | string[], v: number, k: NK, opt: { en?: boolean; weak?: boolean } = {}) {
  for (const w of typeof words === 'string' ? words.split(',') : words) {
    const key = wordKey(w.trim());
    if (!key) continue;
    const prev = NUM.get(key);
    if (prev && (prev.v !== v || prev.k !== k)) { LEXICON_CONFLICTS.push(`${w}: ${prev.v}/${prev.k} vs ${v}/${k}`); continue; }
    NUM.set(key, { v, k, ...opt });
  }
}
const kindOf = (n: number): NK => (n === 0 ? 'z' : n < 10 ? 'u' : 'n');
/** Tamil romanisations swap dh/th and b/p freely: enbadhu, enbathu, enpathu. */
const taVariants = (w: string) => {
  const out = new Set([w]);
  for (const x of [...out]) { out.add(x.replace(/dh/g, 'th')); out.add(x.replace(/th/g, 'dh')); }
  for (const x of [...out]) { out.add(x.replace(/b/g, 'p')); }
  return [...out];
};
const addTa = (csv: string, v: number, k: NK) => csv.split(',').forEach((w) => add(taVariants(w.trim()), v, k));

// ---- English (Latin, plus as Tamil and Hindi ASR writes it) ----
const EN_U = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const EN_TEEN = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const EN_T = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
EN_U.forEach((w, i) => add(w, i, kindOf(i), { en: true }));
EN_TEEN.forEach((w, i) => add(w, 10 + i, i === 0 ? 't' : 'n', { en: true }));
EN_T.forEach((w, i) => w && add(w, i * 10, 't', { en: true }));
add('fourty', 40, 't', { en: true });
add('hundred,hundreds', 100, 'h', { en: true });
const EN_TA: [string, number][] = [['ஜீரோ', 0], ['ஒன்', 1], ['டூ', 2], ['த்ரீ', 3], ['ஃபோர்', 4], ['போர்', 4], ['ஃபைவ்', 5], ['பைவ்', 5],
  ['சிக்ஸ்', 6], ['செவன்', 7], ['எய்ட்', 8], ['எயிட்', 8], ['நைன்', 9], ['டென்', 10], ['லெவன்', 11], ['ட்வெல்வ்', 12], ['தர்டீன்', 13],
  ['ஃபோர்டீன்', 14], ['ஃபிஃப்டீன்', 15], ['சிக்ஸ்டீன்', 16], ['செவன்டீன்', 17], ['எய்ட்டீன்', 18], ['நைன்டீன்', 19], ['ட்வென்டி', 20],
  ['தர்ட்டி', 30], ['ஃபார்ட்டி', 40], ['ஃபோர்ட்டி', 40], ['ஃபிஃப்டி', 50], ['சிக்ஸ்டி', 60], ['செவன்டி', 70], ['எய்ட்டி', 80], ['நைன்டி', 90]];
const EN_HI: [string, number][] = [['जीरो', 0], ['वन', 1], ['टू', 2], ['थ्री', 3], ['फोर', 4], ['फाइव', 5], ['फाइव्', 5], ['सिक्स', 6], ['सेवन', 7],
  ['एट', 8], ['नाइन', 9], ['टेन', 10], ['इलेवन', 11], ['ट्वेल्व', 12], ['थर्टीन', 13], ['फोर्टीन', 14], ['फिफ्टीन', 15], ['सिक्सटीन', 16],
  ['सेवनटीन', 17], ['एटीन', 18], ['नाइनटीन', 19], ['ट्वेंटी', 20], ['थर्टी', 30], ['फोर्टी', 40], ['फिफ्टी', 50], ['सिक्सटी', 60],
  ['सेवेंटी', 70], ['सेवंटी', 70], ['एटी', 80], ['नाइंटी', 90], ['नाइन्टी', 90]];
for (const [w, n] of [...EN_TA, ...EN_HI]) add(w, n, n < 10 ? kindOf(n) : n % 10 === 0 && n >= 10 ? 't' : 'n', { en: true });
add('ஹண்ட்ரட்,ஹன்ட்ரட்,ஹண்ட்ரெட்,हंड्रेड,हन्ड्रेड', 100, 'h', { en: true });
add('point,பாயிண்ட்,பாய்ண்ட்,पॉइंट,पॉइन्ट,पोइंट,दशमलव,dashamlav,dashamalav,pulli,புள்ளி,দশমিক,পয়েন্ট,పాయింట్,ಪಾಯಿಂಟ್', 0, 'pt');

// ---- Tamil ----
const TA_U = ['பூஜ்ஜியம்', 'ஒன்று', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது'];
const TA_TEEN = ['பத்து', 'பதினொன்று', 'பன்னிரண்டு', 'பதிமூன்று', 'பதினான்கு', 'பதினைந்து', 'பதினாறு', 'பதினேழு', 'பதினெட்டு', 'பத்தொன்பது'];
const TA_T = ['', '', 'இருபது', 'முப்பது', 'நாற்பது', 'ஐம்பது', 'அறுபது', 'எழுபது', 'எண்பது', 'தொண்ணூறு'];
const TA_TC = ['', '', 'இருபத்தி', 'முப்பத்தி', 'நாற்பத்தி', 'ஐம்பத்தி', 'அறுபத்தி', 'எழுபத்தி', 'எண்பத்தி', 'தொண்ணூற்றி'];
const TA_H = ['', 'நூறு', 'இருநூறு', 'முன்னூறு', 'நானூறு', 'ஐநூறு', 'அறுநூறு', 'எழுநூறு', 'எண்ணூறு', 'தொள்ளாயிரம்'];
const TA_HC = ['', 'நூற்றி', 'இருநூற்றி', 'முன்னூற்றி', 'நானூற்றி', 'ஐநூற்றி', 'அறுநூற்றி', 'எழுநூற்றி', 'எண்ணூற்றி', 'தொள்ளாயிரத்தி'];
TA_U.forEach((w, i) => add(w, i, kindOf(i)));
TA_TEEN.forEach((w, i) => add(w, 10 + i, i === 0 ? 't' : 'n'));
TA_T.forEach((w, i) => w && add(w, i * 10, 't'));
TA_TC.forEach((w, i) => w && add([w, w.replace(/தி$/, 'து'), w.replace(/ற்றி$/, 'த்தி')], i * 10, 't'));
TA_H.forEach((w, i) => w && add(w, i * 100, i === 1 ? 'h' : 'hc'));
TA_HC.forEach((w, i) => w && add([w, w.replace(/றி$/, 'று'), w.replace(/ற்றி$/, 'த்தி')], i * 100, 'hc'));
// colloquial Tamil script
add('ஒண்ணு,ஒன்னு,ஒரு', 1, 'u'); add('ரெண்டு,ரண்டு', 2, 'u'); add('மூணு', 3, 'u'); add('நாலு', 4, 'u'); add('அஞ்சு', 5, 'u');
add('ஒம்பது', 9, 'u'); add('பதினொண்ணு', 11, 'n'); add('பன்னெண்டு', 12, 'n'); add('பதிமூணு', 13, 'n'); add('பதினாலு', 14, 'n');
add('பதினஞ்சு', 15, 'n'); add('பத்தொம்பது', 19, 'n'); add('நாப்பது', 40, 't'); add('அம்பது', 50, 't'); add('எம்பது', 80, 't');
add('நாப்பத்தி,நாப்பத்து', 40, 't'); add('அம்பத்தி,அம்பத்து', 50, 't'); add('எம்பத்தி,எம்பத்து', 80, 't');
add('தொண்ணூத்தி', 90, 't'); add('நூத்தி,நூத்து', 100, 'hc');
add('அறுவது,அறுவத்தி,அறுவத்து', 60, 't'); add('எழுவது,எழுவத்தி,எழுவத்து', 70, 't');   // spoken -vadhu tens: நானூத்தி அறுவது = 460 add('பூஜ்யம்,சைபர்', 0, 'z');
// Tanglish
addTa('onnu,onru,ondru,oru', 1, 'u'); addTa('rendu,irandu,randu', 2, 'u'); addTa('moonu,moondru,moonru', 3, 'u');
addTa('naalu,naangu', 4, 'u'); addTa('anju,aindhu,ainju', 5, 'u'); addTa('aaru', 6, 'u'); addTa('ezhu,yezhu', 7, 'u');
addTa('ettu,yettu', 8, 'u'); addTa('ombodhu,ombadhu,onbadhu,ombothu', 9, 'u'); addTa('pathu,patthu', 10, 't');
addTa('padhinonnu,padhinondru', 11, 'n'); addTa('pannendu,pannirandu', 12, 'n'); addTa('padhimoonu,padhimoondru', 13, 'n');
addTa('padhinaalu,padhinaangu', 14, 'n'); addTa('padhinanju,padhinaindhu', 15, 'n'); addTa('padhinaaru', 16, 'n');
addTa('padhinezhu', 17, 'n'); addTa('padhinettu', 18, 'n'); addTa('patthombodhu,patthonbadhu', 19, 'n');
addTa('irubadhu,iruvadhu,irubaththi,irubaththu', 20, 't'); addTa('muppadhu,muppaththi', 30, 't');
addTa('naarpadhu,naappadhu,naapadhu,naarpaththi,naappaththi', 40, 't'); addTa('aimbadhu,ambadhu,aimbaththi,ambaththi', 50, 't');
addTa('arubadhu,arubaththi,aruvadhu,aruvaththi,aruvaththu', 60, 't'); addTa('ezhubadhu,ezhubaththi,ezhuvadhu,ezhuvaththi,ezhuvaththu', 70, 't');
addTa('nalpadhu,naalpadhu', 40, 't'); addTa('enbadhu,embadhu,enbaththi,embaththi', 80, 't');
addTa('thonnooru,tonnooru,thonnootri,thonnooththi,thonnoothi', 90, 't');
addTa('nooru', 100, 'h');
addTa('nooththi,noothi,nootri,nootru,nootram,nootra,nootrap', 100, 'hc');
addTa('irunooru,irunootri,irunooththi', 200, 'hc'); addTa('munnooru,munnootri,munnooththi', 300, 'hc');
addTa('naanooru,naanootri,naanooththi', 400, 'hc'); addTa('ainooru,ainootri,ainooththi', 500, 'hc');
addTa('arunooru,arunootri', 600, 'hc'); addTa('ezhunooru,ezhunootri', 700, 'hc'); addTa('ennooru,ennootri', 800, 'hc');
addTa('thollaayiram', 900, 'hc'); addTa('poojyam,poojiyam,saibar', 0, 'z');

// ---- Hindi (complete 0-99 table, Devanagari) ----
const HI = ('शून्य एक दो तीन चार पांच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस ' +
  'छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस ' +
  'चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ ' +
  'तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी अस्सी ' +
  'इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानबे बानबे तिरानबे चौरानबे पचानबे छियानबे सत्तानबे अट्ठानबे निन्यानबे').split(' ');
HI.forEach((w, i) => add(w, i, kindOf(i)));
add('पाँच', 5, 'u'); add('छः,छे', 6, 'u'); add('पन्द्रह', 15, 'n'); add('इक्यानवे', 91, 'n'); add('बानवे', 92, 'n'); add('तिरानवे', 93, 'n');
add('चौरानवे', 94, 'n'); add('पचानवे,पंचानबे,पंचानवे', 95, 'n'); add('छियानवे', 96, 'n'); add('सत्तानवे', 97, 'n'); add('अट्ठानवे', 98, 'n');
add('निन्यानवे', 99, 'n'); add('अठ्ठाईस', 28, 'n'); add('अठ्ठावन', 58, 'n'); add('अठ्ठासी', 88, 'n');
add('सौ', 100, 'h'); add('डेढ़', 1.5, 'f'); add('ढाई', 2.5, 'f'); add('सवा', 0.25, 'm'); add('साढ़े', 0.5, 'm'); add('पौने', -0.25, 'm');
const HI_ROM = ('shunya,sunya|ek,ik|do|teen,tin|char,chaar|panch,paanch,paach|chhah,chhe,che,chah,chhai|saat|aath,aat|nau,nao|das,dus|' +
  'gyarah,gyara,igyara|barah,baarah|terah|chaudah,chodah|pandrah,pandra|solah|satrah,sattrah|atharah,attharah|unnis,unees|bees,bis|' +
  'ikkis,ekkis|bais,baees|teis,teyis|chaubis,chaubees|pachchis,pachis,pachees|chhabbis,chabbis|sattais|atthais,athais|untis|tees,tis|' +
  'iktis,ikattis|battis|taintis,tetis|chauntis,chontis|paintis,pentis|chhattis,chattis|saintis,sentis|adtis,artis|untalis|chalis,chaalis,chalees|' +
  'iktalis|bayalis,byalis|taintalis,tetalis|chauvalis,chavalis|paintalis,pentalis|chhiyalis,chiyalis|saintalis|adtalis,artalis|unchas|' +
  'pachas,pachaas|ikyavan,ikkyavan|bavan|tirpan|chauvan|pachpan|chhappan,chappan|sattavan|atthavan,athavan|unsath|saath|iksath|basath|' +
  'tirsath|chaunsath,chausath|painsath,pensath|chhiyasath,chiyasath|sadsath,sarsath|adsath,arsath|unhattar|sattar|ikhattar,ikahattar|' +
  'bahattar|tihattar|chauhattar|pachhattar,pachattar|chhihattar,chihattar|sathattar,satattar|athhattar,athattar|unyasi,unasi|assi,ussi|' +
  'ikyasi|bayasi|tirasi|chaurasi|pachasi,pachchasi|chhiyasi,chiyasi|sattasi|atthasi,athasi|navasi,nawasi|nabbe,nabbey,navve|' +
  'ikyanabe,ikyanve|banabe,banve,baanve|tiranabe,tiranve|chauranabe,chauranve|pachanabe,pachanve|chhiyanabe,chhiyanve|sattanabe,sattanve|' +
  'atthanabe,atthanve|ninyanabe,ninyanve').split('|');
const WEAK = new Set(['do']); // English 'do'; counts only beside a number or a unit word (do din, do sau)
const WEAK_OK_NEXT = new Set(['din', 'dino', 'saal', 'sal', 'hafte', 'hafta', 'mahine', 'mahina', 'baar', 'goli', 'tablet', 'divas'].map((w) => skel(w)));
HI_ROM.forEach((csv, i) => csv.split(',').forEach((w) => add(w, i, kindOf(i), { weak: WEAK.has(w) })));
add('sau', 100, 'h'); add('dedh,derh,deedh', 1.5, 'f'); add('dhai,dhaai', 2.5, 'f');
add('sava,savaa', 0.25, 'm'); add('saadhe,sadhe,saade,sade', 0.5, 'm'); add('paune,pone', -0.25, 'm');

// ---- Marathi (complete 0-99 table) ----
const MR = ('शून्य एक दोन तीन चार पाच सहा सात आठ नऊ दहा अकरा बारा तेरा चौदा पंधरा सोळा सतरा अठरा एकोणीस वीस एकवीस बावीस तेवीस चोवीस पंचवीस ' +
  'सव्वीस सत्तावीस अठ्ठावीस एकोणतीस तीस एकतीस बत्तीस तेहेतीस चौतीस पस्तीस छत्तीस सदतीस अडतीस एकोणचाळीस चाळीस एक्केचाळीस बेचाळीस ' +
  'त्रेचाळीस चव्वेचाळीस पंचेचाळीस सेहेचाळीस सत्तेचाळीस अठ्ठेचाळीस एकोणपन्नास पन्नास एक्कावन्न बावन्न त्रेपन्न चोपन्न पंचावन्न छप्पन्न ' +
  'सत्तावन्न अठ्ठावन्न एकोणसाठ साठ एकसष्ट बासष्ट त्रेसष्ट चौसष्ट पासष्ट सहासष्ट सदुसष्ट अडुसष्ट एकोणसत्तर सत्तर एकाहत्तर बाहत्तर ' +
  'त्र्याहत्तर चौऱ्याहत्तर पंचाहत्तर शहात्तर सत्याहत्तर अठ्ठ्याहत्तर एकोणऐंशी ऐंशी एक्याऐंशी ब्याऐंशी त्र्याऐंशी चौऱ्याऐंशी पंच्याऐंशी शहाऐंशी ' +
  'सत्त्याऐंशी अठ्ठ्याऐंशी एकोणनव्वद नव्वद एक्याण्णव ब्याण्णव त्र्याण्णव चौऱ्याण्णव पंच्याण्णव शहाण्णव सत्त्याण्णव अठ्ठ्याण्णव नव्व्याण्णव').split(' ');
MR.forEach((w, i) => add(w, i, kindOf(i)));
add('शंभर', 100, 'hc'); add('शे', 100, 'h'); add('एकशे', 100, 'hc'); add('दीड', 1.5, 'f'); add('अडीच', 2.5, 'f');
add('सव्वा', 0.25, 'm'); add('साडे', 0.5, 'm'); add('पावणे', -0.25, 'm');
add('don', 2, 'u', { weak: true }); add('pach', 5, 'u'); add('saha', 6, 'u'); add('daha', 10, 'n'); add('akra', 11, 'n'); add('bara', 12, 'n');
add('tera', 13, 'n'); add('chauda', 14, 'n'); add('pandhra', 15, 'n'); add('sola', 16, 'n'); add('satra', 17, 'n'); add('athra', 18, 'n');
add('ekonis', 19, 'n'); add('vees', 20, 'n'); add('pannas', 50, 'n'); add('ainshi,aainshi,aiinshi', 80, 'n'); add('navvad,navad', 90, 'n');
add('shambhar', 100, 'hc'); add('ekshe', 100, 'hc'); add('donshe', 200, 'hc'); add('didshe,deedshe', 150, 'hc');

// ---- Bengali (complete 0-99 table) ----
const BN = ('শূন্য এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো তেরো চোদ্দ পনেরো ষোলো সতেরো আঠারো উনিশ কুড়ি একুশ বাইশ তেইশ চব্বিশ পঁচিশ ' +
  'ছাব্বিশ সাতাশ আটাশ ঊনত্রিশ ত্রিশ একত্রিশ বত্রিশ তেত্রিশ চৌত্রিশ পঁয়ত্রিশ ছত্রিশ সাঁইত্রিশ আটত্রিশ ঊনচল্লিশ চল্লিশ একচল্লিশ বিয়াল্লিশ ' +
  'তেতাল্লিশ চুয়াল্লিশ পঁয়তাল্লিশ ছেচল্লিশ সাতচল্লিশ আটচল্লিশ ঊনপঞ্চাশ পঞ্চাশ একান্ন বাহান্ন তিপ্পান্ন চুয়ান্ন পঞ্চান্ন ছাপ্পান্ন সাতান্ন ' +
  'আটান্ন ঊনষাট ষাট একষট্টি বাষট্টি তেষট্টি চৌষট্টি পঁয়ষট্টি ছেষট্টি সাতষট্টি আটষট্টি ঊনসত্তর সত্তর একাত্তর বাহাত্তর তিয়াত্তর চুয়াত্তর ' +
  'পঁচাত্তর ছিয়াত্তর সাতাত্তর আটাত্তর ঊনআশি আশি একাশি বিরাশি তিরাশি চুরাশি পঁচাশি ছিয়াশি সাতাশি আটাশি ঊননব্বই নব্বই একানব্বই ' +
  'বিরানব্বই তিরানব্বই চুরানব্বই পঁচানব্বই ছিয়ানব্বই সাতানব্বই আটানব্বই নিরানব্বই').split(' ');
const BN_H = ['', 'একশো', 'দুশো', 'তিনশো', 'চারশো', 'পাঁচশো', 'ছশো', 'সাতশো', 'আটশো', 'নশো'];
BN.forEach((w, i) => add(w, i, kindOf(i)));
BN_H.forEach((w, i) => w && add([w, w.replace(/ো$/, '')], i * 100, 'hc'));
add('শো', 100, 'h'); add('দেড়', 1.5, 'f'); add('আড়াই', 2.5, 'f'); add('দেড়শো', 150, 'hc'); add('আড়াইশো', 250, 'hc'); add('দু', 2, 'u');
add('dui', 2, 'u'); add('choy,chhoy', 6, 'u'); add('noy', 9, 'u'); add('dosh', 10, 'n'); add('egaro', 11, 'n'); add('baro', 12, 'n');
add('tero', 13, 'n'); add('choddo', 14, 'n'); add('ponero', 15, 'n'); add('sholo', 16, 'n'); add('sotero', 17, 'n'); add('atharo', 18, 'n');
add('unish', 19, 'n'); add('kuri', 20, 'n'); add('trish,tirish', 30, 'n'); add('chollish', 40, 'n'); add('ponchash', 50, 'n'); add('shat,shaat', 60, 'n');
add('sottor', 70, 'n'); add('ashi', 80, 'n'); add('nobboi,nobbui', 90, 'n');
add('eksho', 100, 'hc'); add('dusho', 200, 'hc'); add('tinsho', 300, 'hc'); add('charsho', 400, 'hc'); add('panchsho', 500, 'hc');

// ---- Telugu ----
const TE_U = ['సున్నా', 'ఒకటి', 'రెండు', 'మూడు', 'నాలుగు', 'ఐదు', 'ఆరు', 'ఏడు', 'ఎనిమిది', 'తొమ్మిది'];
const TE_TEEN = ['పది', 'పదకొండు', 'పన్నెండు', 'పదమూడు', 'పద్నాలుగు', 'పదిహేను', 'పదహారు', 'పదిహేడు', 'పద్దెనిమిది', 'పందొమ్మిది'];
const TE_T = ['', '', 'ఇరవై', 'ముప్పై', 'నలభై', 'యాభై', 'అరవై', 'డెబ్బై', 'ఎనభై', 'తొంభై'];
TE_U.forEach((w, i) => add(w, i, kindOf(i)));
TE_TEEN.forEach((w, i) => add(w, 10 + i, i === 0 ? 't' : 'n'));
TE_T.forEach((w, i) => w && add(w, i * 10, 't'));
add('ఒక', 1, 'u'); add('అయిదు', 5, 'u'); add('వంద', 100, 'h'); add('వందలు,వందల', 100, 'h'); add('నూట,నూరు', 100, 'hc');
add('okati,oka', 1, 'u'); add('moodu', 3, 'u'); add('naalugu', 4, 'u'); add('aidu,ayidu', 5, 'u'); add('edu,yedu', 7, 'u');
add('enimidi,yenimidi', 8, 'u'); add('tommidi', 9, 'u'); add('padi', 10, 't'); add('padakondu', 11, 'n'); add('padamoodu', 13, 'n');
add('padnaalugu', 14, 'n'); add('padihenu', 15, 'n'); add('padahaaru', 16, 'n'); add('padihedu', 17, 'n'); add('paddenimidi', 18, 'n');
add('pandommidi', 19, 'n'); add('iravai', 20, 't'); add('muppai', 30, 't'); add('nalabhai,nalabai', 40, 't'); add('yaabhai,yabai,yabhai', 50, 't');
add('aravai', 60, 't'); add('debbai', 70, 't'); add('enabhai,enabai,yenabhai', 80, 't'); add('tombhai,tombai,thombhai', 90, 't');
add('vanda,vandalu,vandala', 100, 'h'); add('nuta,noota,nooti', 100, 'hc');

// ---- Kannada (tens glue onto units: ಇಪ್ಪತ್ತು + ಒಂದು = ಇಪ್ಪತ್ತೊಂದು) ----
const KN_U = ['ಸೊನ್ನೆ', 'ಒಂದು', 'ಎರಡು', 'ಮೂರು', 'ನಾಲ್ಕು', 'ಐದು', 'ಆರು', 'ಏಳು', 'ಎಂಟು', 'ಒಂಬತ್ತು'];
const KN_TEEN = ['ಹತ್ತು', 'ಹನ್ನೊಂದು', 'ಹನ್ನೆರಡು', 'ಹದಿಮೂರು', 'ಹದಿನಾಲ್ಕು', 'ಹದಿನೈದು', 'ಹದಿನಾರು', 'ಹದಿನೇಳು', 'ಹದಿನೆಂಟು', 'ಹತ್ತೊಂಬತ್ತು'];
const KN_T = ['', '', 'ಇಪ್ಪತ್ತು', 'ಮೂವತ್ತು', 'ನಲವತ್ತು', 'ಐವತ್ತು', 'ಅರವತ್ತು', 'ಎಪ್ಪತ್ತು', 'ಎಂಬತ್ತು', 'ತೊಂಬತ್ತು'];
const KN_H = ['', 'ನೂರು', 'ಇನ್ನೂರು', 'ಮುನ್ನೂರು', 'ನಾನೂರು', 'ಐನೂರು', 'ಆರುನೂರು', 'ಏಳುನೂರು', 'ಎಂಟುನೂರು', 'ಒಂಬೈನೂರು'];
KN_U.forEach((w, i) => add(w, i, kindOf(i)));
KN_TEEN.forEach((w, i) => add(w, 10 + i, i === 0 ? 't' : 'n'));
KN_T.forEach((w, i) => w && add(w, i * 10, 't'));
KN_H.forEach((w, i) => w && add(w, i * 100, i === 1 ? 'h' : 'hc'));
KN_H.forEach((w, i) => w && add(w.slice(0, -1), i * 100, 'hc')); // ನೂರ, ಇನ್ನೂರ (combining)
add('ondu', 1, 'u'); add('eradu', 2, 'u'); add('mooru', 3, 'u'); add('naalku', 4, 'u'); add('elu,yelu', 7, 'u'); add('entu,yentu', 8, 'u');
add('ombattu', 9, 'u'); add('hattu', 10, 't'); add('hannondu', 11, 'n'); add('hanneradu', 12, 'n'); add('hadimooru', 13, 'n');
add('hadinaalku', 14, 'n'); add('hadinaidu', 15, 'n'); add('hadinaaru', 16, 'n'); add('hadinelu', 17, 'n'); add('hadinentu', 18, 'n');
add('hattombattu', 19, 'n'); add('ippattu', 20, 't'); add('moovattu', 30, 't'); add('nalavattu', 40, 't'); add('aivattu', 50, 't');
add('aravattu', 60, 't'); add('eppattu', 70, 't'); add('embattu', 80, 't'); add('tombattu', 90, 't');
add('noora', 100, 'hc'); add('innooru', 200, 'hc'); add('munnooru', 300, 'hc');

/** Words that only count as numbers when something numeric is next to them ("do" is also English). */
const LATIN_STOP = new Set(['a', 'an', 'at', 'so', 'to', 'no', 'on', 'in', 'is', 'it', 'the', 'of', 'or', 'i', 'me', 'be', 'she', 'he', 'we', 'oh', 'o']);

// ---- vowel-sign <-> independent vowel, for splitting glued Indic numbers (நூற்றியெண்பது, ನೂರೆಂಬತ್ತು) ----
const SIGN_TO_VOWEL: Record<number, number> = { 0x3e: 0x06, 0x3f: 0x07, 0x40: 0x08, 0x41: 0x09, 0x42: 0x0a, 0x46: 0x0e, 0x47: 0x0f, 0x48: 0x10, 0x4a: 0x12, 0x4b: 0x13, 0x4c: 0x14 };
const blockOf = (ch: string) => { const c = ch.codePointAt(0)!; return c >= 0x0900 && c < 0x0d80 ? c & ~0x7f : -1; };
const off = (ch: string) => ch.codePointAt(0)! & 0x7f;
function leftForms(L: string): string[] {
  if (isLatin(L)) return [L, L + 'u', L + 'i'];
  const b = blockOf(L[L.length - 1]);
  return b < 0 ? [L] : [L, L + String.fromCodePoint(b + 0x41)];
}
function rightForms(R: string): string[] {
  if (isLatin(R)) return /^[yv]/.test(R) ? [R, R.slice(1)] : [R];
  const b = blockOf(R[0]);
  if (b < 0) return [R];
  const o0 = off(R[0]);
  if (SIGN_TO_VOWEL[o0]) return [String.fromCodePoint(b + SIGN_TO_VOWEL[o0]) + R.slice(1)];
  // the inherent 'a' of the left part was an initial அ/अ: நூத்த|ம்பது -> நூத்து + அம்பது
  if (o0 >= 0x15 && o0 <= 0x39 && off(R[1] ?? 'a') === 0x4d) return [R, String.fromCodePoint(b + 0x05) + R];
  if (o0 === 0x2f || o0 === 0x35) { // glide ய / வ before the vowel
    const o1 = R.length > 1 ? off(R[1]) : -1;
    const out = [R];
    if (SIGN_TO_VOWEL[o1]) out.push(String.fromCodePoint(b + SIGN_TO_VOWEL[o1]) + R.slice(2));
    else if (blockOf(R[1] ?? '') === b && o1 >= 0x15 && o1 <= 0x39) out.push(String.fromCodePoint(b + 0x05) + R.slice(1));
    return out;
  }
  return [R];
}
const numTok = (key: string): NumTok | null => { const e = NUM.get(key); return e ? { ...e, ti: 0 } : null; };
/** Split one glued word into 2-3 number words that read as exactly one number. */
function segment(key: string, depth = 0): string[] | null {
  if (key.length < 4) return null;
  for (let i = 2; i <= key.length - 2; i++) {
    for (const l of leftForms(key.slice(0, i))) {
      if (!NUM.has(l)) continue;
      for (const r of rightForms(key.slice(i))) {
        const tails = NUM.has(r) ? [[r]] : depth === 0 ? [segment(r, 1)].filter((x): x is string[] => !!x) : [];
        for (const tail of tails) {
          const parts = [l, ...tail];
          const toks = parts.map((p) => numTok(p)!);
          const got = readNumber(toks, 0);
          if (got && got.end === toks.length) return parts;
        }
      }
    }
  }
  return null;
}

// =====================================================================================
// 3. Number grammar
// =====================================================================================
interface NumTok extends NumE { ti: number; digits?: string; a?: boolean; oh?: boolean; and?: boolean }
type Slot = NumTok | null; // null = an ordinary word
export interface NumHit { v: number; i0: number; i1: number; dec: boolean } // token range [i0, i1)

function readTwo(s: Slot[], i: number): { v: number; end: number } | null {
  const t = s[i];
  if (!t || t.digits !== undefined) return null;
  const nx = s[i + 1];
  if (t.k === 't' && t.v >= 20 && nx && nx.k === 'u' && nx.digits === undefined) return { v: t.v + nx.v, end: i + 2 };
  if (t.k === 't' || t.k === 'n' || t.k === 'u' || t.k === 'z') return { v: t.v, end: i + 1 };
  return null;
}

/** The 1-99 after a hundreds part ("[and] fifty", "50"): words via readTwo, or one plain integer token. */
function readTail(s: Slot[], j: number): { v: number; end: number } | null {
  const k = s[j]?.and && s[j + 1] ? j + 1 : j;
  const d = s[k];
  if (d?.digits !== undefined) return /^\d{1,2}$/.test(d.digits) && d.v >= 1 ? { v: d.v, end: k + 1 } : null;
  return readTwo(s, k);
}

function readNumber(s: Slot[], i: number): { v: number; end: number } | null {
  const t = s[i];
  if (!t) return null;
  if (t.digits !== undefined) {
    const nx = s[i + 1];
    if (t.v >= 1 && t.v <= 9 && !t.digits.includes('.') && nx?.k === 'h') { // "2 sau", "3 hundred 50"
      const r = readTail(s, i + 2);
      return r ? { v: t.v * 100 + r.v, end: r.end } : { v: t.v * 100, end: i + 2 };
    }
    return { v: t.v, end: i + 1 };
  }
  let hundreds: number | undefined; let j = i;
  const n1 = s[i + 1], n2 = s[i + 2];
  if (t.k === 'm') {
    if (n1?.k === 'u' && n2?.k === 'h') { hundreds = (n1.v + t.v) * 100; j = i + 3; }
    else if (n1?.k === 'h') { hundreds = (1 + t.v) * 100; j = i + 2; }
    else return null;
  } else if (t.k === 'f') {
    if (n1?.k !== 'h') return null;
    hundreds = t.v * 100; j = i + 2;
  } else if ((t.k === 'u' || t.a) && n1?.k === 'h' && n1.digits === undefined) {
    hundreds = (t.a ? 1 : t.v) * 100; j = i + 2;
  } else if (t.k === 'h') { hundreds = 100; j = i + 1; }
  else if (t.k === 'hc') { hundreds = t.v; j = i + 1; }
  if (hundreds !== undefined) {
    const r = readTail(s, j);
    return r ? { v: hundreds + r.v, end: r.end } : { v: hundreds, end: j };
  }
  if (t.a || t.and || t.k === 'pt') return null;
  if (t.k === 'u' && t.en) { // English style: "one eighty", "two ten", "one oh five"
    if (n1?.oh && n2?.k === 'u') return { v: t.v * 100 + n2.v, end: i + 3 };
    const r = n1?.en ? readTwo(s, i + 1) : null;
    if (r && r.v >= 10) return { v: t.v * 100 + r.v, end: r.end };
  }
  if (t.oh) return null;
  return readTwo(s, i);
}

/** Tokens -> slots (number tokens or null), splitting glued number words into extra tokens. */
function toSlots(toks: Tok[]): { toks: Tok[]; slots: Slot[] } {
  const outT: Tok[] = []; const slots: Slot[] = [];
  for (const tk of toks) {
    if (/^\d+(\.\d+)?$/.test(tk.low)) { outT.push(tk); slots.push({ v: Number(tk.low), k: 'n', ti: 0, digits: tk.low }); continue; }
    const e = LATIN_STOP.has(tk.low) ? undefined : NUM.get(tk.key);
    if (e) { outT.push(tk); slots.push({ ...e, ti: 0 }); continue; }
    const parts = !LATIN_STOP.has(tk.low) && tk.key.length >= 4 ? segment(tk.key) : null;
    if (parts) { for (const p of parts) { outT.push({ raw: p, low: p, key: p }); slots.push({ ...NUM.get(p)!, ti: 0 }); } continue; }
    outT.push(tk);
    slots.push(tk.low === 'a' || tk.low === 'an' ? { v: 1, k: 'n', ti: 0, a: true }
      : tk.low === 'and' ? { v: 0, k: 'n', ti: 0, and: true }
        : tk.low === 'oh' || tk.low === 'o' ? { v: 0, k: 'z', ti: 0, oh: true, en: true } : null);
  }
  // weak words ("do", "teen") only count next to another number
  const real = (x: Slot) => !!x && !x.a && !x.and && !x.oh && !x.weak;
  slots.forEach((x, i) => { if (x?.weak && !real(slots[i - 1]) && !real(slots[i + 1]) && !WEAK_OK_NEXT.has(outT[i + 1]?.key ?? '')) slots[i] = null; });
  return { toks: outT, slots };
}

/** Looks like a Tamil tens word (-padhu / -vadhu / -paththi) the lexicon does not know. */
const TENS_SHAPE = /(?:[pbv]a(?:dh|th|d|t)u|[pbv]a(?:tth|th|t)i|பது|வது|பத்தி|வத்தி|பத்து|வத்து)$/;
function scanNumbers(toks: Tok[]): { toks: Tok[]; nums: NumHit[] } {
  const { toks: tt, slots } = toSlots(toks);
  const nums: NumHit[] = [];
  for (let i = 0; i < slots.length;) {
    const r = readNumber(slots, i);
    if (!r) { i++; continue; }
    // "naanooththi <unknown tens word>": never read 460 as 400; drop the number so the app asks again
    if ((slots[r.end - 1]?.k === 'h' || slots[r.end - 1]?.k === 'hc') && !slots[r.end] && TENS_SHAPE.test(tt[r.end]?.low ?? '')) { i = r.end + 1; continue; }
    let v = r.v; let end = r.end; let dec = /\./.test(slots[i]?.digits ?? '');
    if (slots[end]?.k === 'pt') { // "five point six"
      let d = ''; let k = end + 1;
      while (slots[k] && (slots[k]!.k === 'u' || slots[k]!.k === 'z') && slots[k]!.digits === undefined) d += String(slots[k++]!.v);
      if (!d && /^\d+$/.test(slots[k]?.digits ?? '')) d = slots[k++]!.digits!;   // ASR writes "2 point 5"
      if (d) { v = Number(`${v}.${d}`); end = k; dec = true; }
    }
    nums.push({ v, i0: i, i1: end, dec });
    i = end;
  }
  return { toks: tt, nums };
}

/** A number at the very start of these tokens ("amlong | anju, ..."): its value and how many tokens it used. */
export function leadingNumber(toks: Tok[]): { v: number; used: number } | undefined {
  for (let k = Math.min(3, toks.length); k >= 1; k--) {
    const { toks: tt, nums } = scanNumbers(toks.slice(0, k));
    if (nums.length === 1 && nums[0].i0 === 0 && nums[0].i1 === tt.length) return { v: nums[0].v, used: k };
  }
  return undefined;
}

/** First number in the text, in any supported language or script: "nooththi enbadhu" -> 180, "ek sau assi" -> 180. */
export function parseNumber(text: string): number | undefined {
  return scanNumbers(tokenize(text)).nums[0]?.v;
}

// =====================================================================================
// 4. Cue phrases (keywords) matched on tokens
// =====================================================================================
interface Cue { parts: { key: string; prefix: boolean }[]; tag: string; first?: boolean }
const CUE_EXACT = new Set<string>(); const CUE_PREFIX = new Set<string>();
const VIRAMA = /[्্்్್]$/;
function cues(tag: string, list: string, opt: { first?: boolean } = {}): Cue[] {
  return list.split('|').map((p) => p.trim()).filter(Boolean).map((phrase) => ({
    tag, first: opt.first,
    parts: phrase.split(/\s+/).map((w) => {
      const star = w.endsWith('*'); const base = star ? w.slice(0, -1) : w;
      const key = wordKey(base);
      // native-script words also match with suffixes glued on (சுகர் / சுகருக்கு), if long enough
      if (!star && !isLatin(key) && [...key.replace(VIRAMA, '')].length >= 3) { CUE_PREFIX.add(key.replace(VIRAMA, '')); return { key: key.replace(VIRAMA, ''), prefix: true }; }
      (star ? CUE_PREFIX : CUE_EXACT).add(key);
      return { key, prefix: star };
    }),
  }));
}
interface CueHit { tag: string; i0: number; i1: number }
function findCues(toks: Tok[], list: Cue[]): CueHit[] {
  const sorted = [...list].sort((a, b) => b.parts.length - a.parts.length);
  const out: CueHit[] = [];
  for (let i = 0; i < toks.length;) {
    const c = sorted.find((cu) => (!cu.first || i === 0) && cu.parts.every((p, j) => {
      const k = toks[i + j]?.key;
      return k !== undefined && (p.prefix ? k.startsWith(p.key) : k === p.key);
    }));
    if (c) { out.push({ tag: c.tag, i0: i, i1: i + c.parts.length }); i += c.parts.length; } else i++;
  }
  return out;
}

/** True for any word the number tables or keyword lists already know (so it is never fuzzy-matched to a drug). */
export function isKnownWord(key: string): boolean {
  if (NUM.has(key) || CUE_EXACT.has(key)) return true;
  for (const p of CUE_PREFIX) if (key.startsWith(p)) return true;
  return false;
}

const SUGAR_KW = cues('sugar', 'sugar|shugar|suger|sugur|glucose|sakkarai|sakarai|fbs|rbs|ppbs|grbs|blood sugar|சுகர்|ஷுகர்|சர்க்கரை|' +
  'शुगर|सुगर|ग्लूकोज|ग्लूकोस|সুগার|শর্করা|షుగర్|చక్కెర|ಶುಗರ್|ಸಕ್ಕರೆ|साखर');
const FASTING = cues('fasting', 'fasting|fast|fbs|empty stomach|before food|before breakfast|before eating|before meal|morning empty|' +
  'verum vayi*|verum vaithu*|sap* mun*|sapad* mun*|காலி வயி*|வெறும் வயி*|சாப்பிடுற* முன்*|சாப்பிட* முன்*|சாப்பாட்டுக்கு முன்*|ஃபாஸ்டிங்|பாஸ்டிங்|' +
  'khali pet|khaali pet|khane se pehle|khaane se pehle|khane se pahle|nashte se pehle|खाली पेट|खाने से पहले|नाश्ते से पहले|फास्टिंग|' +
  'খালি পেট*|খাওয়ার আগে|পরగడుపు*|పరగడుపున|తినక ముందు|ఖాళీ కడుపు*|ಖಾಲಿ ಹೊಟ್ಟೆ*|ಊಟದ ಮುಂಚೆ|ಊಟಕ್ಕೆ ಮುಂಚೆ|उपाशी पोटी|उपाशीपोटी|जेवणाआधी|जेवणापूर्वी');
const POST = cues('post_meal', 'pp|ppbs|post meal|postmeal|post prandial|postprandial|after food|after eating|after lunch|after breakfast|after dinner|' +
  'after meal|after meals|sapta apram|sapta apuram|sap* apram|sap* apuram|sap* pinadi|sap* piragu|சாப்பிட்ட* அப்புறம்|சாப்பிட்ட* பிறகு|சாப்பாட்டுக்கு பின்*|' +
  'சாப்பிட்டு|khane ke baad|khaane ke baad|khana khane ke baad|nashte ke baad|खाने के बाद|खाना खाने के बाद|नाश्ते के बाद|পিপি|পিপি|' +
  'খাওয়ার পর*|తిన్న తర్వాత|భోజనం తర్వాత|ಊಟದ ನಂತರ|ಊಟ ಆದ ಮೇಲೆ|जेवणानंतर|जेवल्यावर|पीपी|பிபி சுகர்');
const RANDOM = cues('random', 'random|rbs|grbs');
const MMOL = cues('mmol', 'mmol|millimole|millimoles|mmol l');
const BP_KW = cues('bp', 'bp|b p|pressure|blood pressure|bp reading|பிபி|பீபி|பி பி|ப்ரஷர்|பிரஷர்|ப்ரெஷர்|बीपी|बी पी|प्रेशर|ब्लड प्रेशर|' +
  'বিপি|প্রেশার|প্রেসার|బీపీ|ప్రెషర్|ಬಿಪಿ|ಪ್ರೆಶರ್|रक्तदाब');
const PULSE_KW = cues('pulse', 'pulse|pulse rate|heart rate|hr|nabz|nabj|nadi|naadi|பல்ஸ்|நாடி|नब्ज|नाडी|नाड़ी|पल्स|পালস|నాడి|పల్స్|ಪಲ್ಸ್|ನಾಡಿ');
const TOP_KW = cues('top', 'upar|oopar|upper|top|systolic|sys|mela|mele|melae|meley|mel|mael|meel|ऊपर|उपर|ऊपर वाला|மேல|மேலே|উপরে|উপর|పైన|ಮೇಲೆ|वर');
const BOTTOM_KW = cues('bottom', 'neeche|niche|nichhe|lower|bottom|diastolic|dia|keezha|keezhe|keela|kila|kizha|keezh|keel|kizh|नीचे|निचे|கீழ|கீழே|নিচে|నిచ|కింద|ಕೆಳಗೆ|खाली');
// "first 200 second 120", "pehla number 200 doosra 120": only when no plain "X by Y" pair is there ("first reading 150 by 90, second 200 by 120")
const ORD_TOP = cues('top', 'first|pehla|pahla|pehli|pahli|modhal|mudhal|modhalla|mudhalla|பர்ஸ்ட்|पहला');
const ORD_BOTTOM = cues('bottom', 'second|doosra|dusra|doosri|dusri|rendaavadhu|irandaavadhu|randaavadhu|ரெண்டாவது|இரண்டாவது|दूसरा');
// 'on': "180 on 120" is Indian English for 180/120 (validBP still checks both numbers' ranges)
const SEPARATORS = new Set(['/', '-', '–', '—', 'by', 'bye', 'bai', 'over', 'upon', 'on', 'and', 'aur', 'और', 'slash', 'to', 'x', 'bata', 'batta', 'बटा', 'बाय', 'बाई', 'बै',
  'பை', 'பய்', 'বাই', 'బై', 'ಬೈ', 'ku', 'kku'].map(wordKey));
/** Separators that also join two sugars or a range ("180 and 48", "300-450"): at the sugar step they make a BP only beside a BP word. */
const WEAK_SEP = new Set(['-', '–', '—', 'and', 'aur', 'और', 'to', 'ku', 'kku'].map(wordKey));

// =====================================================================================
// 5. Readings
// =====================================================================================
const validBP = (s: number, d: number) => Number.isInteger(s) && Number.isInteger(d) && s >= 60 && s <= 260 && d >= 30 && d <= 160 && s > d;
/** ASR spells digits one by one: "2 0 0 by 1 2 0" -> "200 by 120" (runs of 2-3 single digits only; longer runs are phone numbers). */
const joinDigits = (text: string) => text.replace(/(?<!\d\s*)(?<![\d.])\b\d(?:\s+\d){1,2}\b(?![.\d]|\s+\d)/g, (m) => m.replace(/\s+/g, ''));

/** "180 by 90", "180/90", "upar 150 neeche 90", "nooththi enbadhu by thonnooru", "BP 140 90 pulse 82". Rejects implausible (sys 60-260, dia 30-160, sys>dia). */
export function parseBP(text: string, strict = false): BP | undefined {
  const { toks, nums } = scanNumbers(tokenize(joinDigits(text)));
  if (!nums.length) return undefined;
  const weakOk = !strict || findCues(toks, BP_KW).length > 0;
  const used = new Set<number>();
  const after = (ti: number, gap: number) => nums.findIndex((n, k) => !used.has(k) && n.i0 >= ti && n.i0 - ti <= gap);
  const beforeAdj = (ti: number) => { // the nearest free number ending at most one token before ti
    for (let k = nums.length - 1; k >= 0; k--) if (!used.has(k) && nums[k].i1 <= ti) return ti - nums[k].i1 <= 1 ? k : -1;
    return -1;
  };
  const sepOnly = (a: number, b: number) => b - a <= 2 && toks.slice(a, b).every((t) => SEPARATORS.has(t.key) && (weakOk || !WEAK_SEP.has(t.key)));
  // second halves of "X by Y" pairs, left to right: "150 by 95, fasting sugar 45" must not hand 95 to "fasting"
  const pairEnd = new Set<number>();
  for (let k = 1; k < nums.length; k++) {
    if (!pairEnd.has(k - 1) && sepOnly(nums[k - 1].i1, nums[k].i0) && validBP(nums[k - 1].v, nums[k].v)) pairEnd.add(k);
  }
  // numbers that belong to sugar or pulse are not BP
  for (const c of findCues(toks, [...SUGAR_KW, ...FASTING, ...POST])) {
    const b = beforeAdj(c.i0);
    const k = after(c.i1, 3) >= 0 ? after(c.i1, 3) : pairEnd.has(b) ? -1 : b;
    if (k >= 0) used.add(k);
  }
  let pulse: number | undefined;
  for (const c of findCues(toks, PULSE_KW)) {
    // "88 pulse 190 by 120": the number before the pulse word is the pulse when the one after it starts a BP pair
    const ka = after(c.i1, 2), kb = beforeAdj(c.i0);
    const k = ka >= 0 && !(kb >= 0 && pairEnd.has(ka + 1)) ? ka : kb;
    if (k >= 0) { used.add(k); if (nums[k].v >= 30 && nums[k].v <= 220 && Number.isInteger(nums[k].v)) pulse = nums[k].v; }
  }
  const out = (sys: number, dia: number): BP => (pulse !== undefined ? { sys, dia, pulse } : { sys, dia });
  // explicit "top / bottom" words
  const top = findCues(toks, TOP_KW)[0], bot = findCues(toks, BOTTOM_KW)[0];
  if (top || bot) {
    const sk = top ? after(top.i1, 2) : -1;
    const dk = bot ? after(bot.i1, 2) : -1;
    const sys = sk >= 0 ? nums[sk].v : top ? undefined : nums.find((n, k) => !used.has(k) && k !== dk)?.v;
    const dia = dk >= 0 ? nums[dk].v : bot ? undefined : nums.find((n, k) => !used.has(k) && k > sk)?.v;
    if (sys !== undefined && dia !== undefined && validBP(sys, dia)) return out(sys, dia);
    // number before its word: "160 upar 100 neeche", "ek sau saath upar, neeche sau"
    if (top && bot) {
      const ps = beforeAdj(top.i0);
      const pd = after(bot.i1, 2) >= 0 ? after(bot.i1, 2) : beforeAdj(bot.i0);
      if (ps >= 0 && pd >= 0 && ps !== pd && validBP(nums[ps].v, nums[pd].v)) return out(nums[ps].v, nums[pd].v);
    }
    if (sk >= 0) used.add(sk);
    if (dk >= 0) used.add(dk);
  }
  // adjacent pair "180 [by|/|-] 90", optional third number = pulse
  const free = nums.map((n, k) => ({ ...n, k })).filter((n) => !used.has(n.k));
  for (let x = 0; x + 1 < free.length; x++) {
    const a = free[x], b = free[x + 1];
    if (b.k !== a.k + 1 || !sepOnly(a.i1, b.i0) || a.dec || b.dec || !validBP(a.v, b.v)) continue;
    const c = free[x + 2];
    if (pulse === undefined && c && c.k === b.k + 1 && sepOnly(b.i1, c.i0) && Number.isInteger(c.v) && c.v >= 30 && c.v <= 220) pulse = c.v;
    return out(a.v, b.v);
  }
  const ot = findCues(toks, ORD_TOP)[0], ob = findCues(toks, ORD_BOTTOM)[0];
  if (ot && ob) {
    const sk = after(ot.i1, 2), dk = after(ob.i1, 2);
    if (sk >= 0 && dk >= 0 && sk !== dk && validBP(nums[sk].v, nums[dk].v)) return out(nums[sk].v, nums[dk].v);
  }
  // ASR merge "18090" -> 180/90, only when exactly one split is plausible
  for (const n of free) {
    const tk = toks[n.i0];
    if (n.i1 - n.i0 !== 1 || !/^\d{4,6}$/.test(tk.low)) continue;
    const splits: [number, number][] = [];
    for (let i = 2; i <= tk.low.length - 2; i++) {
      const a = tk.low.slice(0, i), b = tk.low.slice(i);
      if (b[0] !== '0' && validBP(+a, +b)) splits.push([+a, +b]);
    }
    if (splits.length === 1) return out(...splits[0]);
  }
  return undefined;
}

/** Every reading in one clause: parseBP's, plus any later "X by Y" pair ("morning 150 by 90 evening 200 by 120", "pehle 150 by 90 tha ab 200 by 120"). */
export function parseBPs(text: string, strict = false): BP[] {
  const first = parseBP(text, strict);
  if (!first) return [];
  const { toks, nums } = scanNumbers(tokenize(joinDigits(text)));
  const out = [first];
  for (let k = 0; k + 1 < nums.length; k++) {
    const a = nums[k], b = nums[k + 1], gap = toks.slice(a.i1, b.i0);
    if (gap.length === 1 && SEPARATORS.has(gap[0].key) && !WEAK_SEP.has(gap[0].key) && !a.dec && !b.dec && validBP(a.v, b.v)) { out.push({ sys: a.v, dia: b.v }); k++; }
  }
  return out;
}

/** Numbers that belong to another reading or quantity: "pulse 60", "weight 65", "age 70", "insulin 10". */
const NOT_GLUCOSE = cues('other', 'weight|vajan|wajan|wazan|vazan|எடை|वजन|age|umar|umr|उम्र|vayasu|வயசு|insulin|units|unit|dose');
const nearCue = (cs: CueHit[], n: NumHit) => cs.some((c) => (n.i0 >= c.i1 && n.i0 - c.i1 <= 2) || (n.i1 <= c.i0 && c.i0 - n.i1 <= 1));

/** "BP 200", "upar wala 210", "top is 200 bottom i dont know": a systolic with no diastolic (90-260), when no full reading is there. */
export function parseSystolic(text: string): number | undefined {
  if (parseBP(text)) return undefined;
  const { toks, nums } = scanNumbers(tokenize(joinDigits(text)));
  const other = findCues(toks, [...PULSE_KW, ...SUGAR_KW, ...FASTING, ...POST, ...NOT_GLUCOSE]);
  const ok = nums.filter((n) => !nearCue(other, n) && !n.dec && Number.isInteger(n.v) && n.v >= 90 && n.v <= 260 && !isUnit(toks[n.i1]));
  const top = findCues(toks, TOP_KW)[0];
  const t = top && ok.find((n) => n.i0 >= top.i1 && n.i0 - top.i1 <= 2);
  return t ? t.v : ok.length ? Math.max(...ok.map((n) => n.v)) : undefined;   // two numbers that make no BP ("120 by 200", reversed): the larger feeds the systolic rules
}

// "sugar 210 at 10 am", "checked at 6:30", "on the 25th": a clock time or a date is not a reading
const CLOCK = /\d{1,2}\s*[:.]\s*\d{2}(?!\d)|\d{1,2}\s*(?:am|pm|a\.m|p\.m|o\s*clock|baje|बजे)(?![\p{L}\d])|\d+(?:st|nd|rd|th)(?![\p{L}\d])/giu;
/** Every plausible glucose number in a sugar answer, meal word or not: "fasting 350 now 45", "checked twice 180 and 48". 20-1000 mg/dL. */
export function sugarNumbers(text: string): Sugar[] {
  const { toks, nums } = scanNumbers(tokenize(text.replace(CLOCK, ' ')));
  const other = findCues(toks, [...PULSE_KW, ...NOT_GLUCOSE]);
  return nums.filter((n) => !n.dec && Number.isInteger(n.v) && n.v >= 20 && n.v <= 1000 && !isUnit(toks[n.i1]) && !nearCue(other, n)
    && !(n.i1 - n.i0 === 1 && toks[n.i0].key === SAATH && SAATH_NEXT.has(toks[n.i1]?.key ?? '')))
    .map((n): Sugar => { const cmp = cmpOf(toks, n); return cmp ? { mgdl: n.v, kind: 'random', cmp } : { mgdl: n.v, kind: 'random' }; });
}

// Glucometer screen words: "LO" (below the meter's range, about 20 mg/dL) and "HI" (above about 600). Only with a meter word, or said alone:
// the English word "low" is never a reading ("sugar is a bit low").
const METER = /^(?:machine|meter|glucometer|show|says|say|saying|reading|display|screen|kaatt|kaat|காட்ட|dikh|दिख|मशीन|மெஷின்)/;
const LO_WORD = new Set(['lo', 'லோ', 'लो']), HI_WORD = new Set(['hi', 'ஹை', 'हाई']);
export function parseMeterFlag(text: string): Sugar | undefined {
  const toks = tokenize(text);
  if (toks.length !== 1 && !toks.some((t) => METER.test(t.low))) return undefined;
  if (toks.some((t) => LO_WORD.has(t.low))) return { mgdl: 20, kind: 'random', cmp: 'below' };
  if (toks.some((t) => HI_WORD.has(t.low))) return { mgdl: 600, kind: 'random', cmp: 'above' };
  return undefined;
}

/** "sugar 210 fasting", "saapdradhukku munnaadi 210", "khaane ke baad 250", "PP 180". 20-700 mg/dL; kind default 'random'. */
export function parseSugar(text: string): Sugar | undefined {
  return sugarsOf(text)[0];
}

// "saapttu rendu mani kazhichu 45", "walked 30 minutes", "10 naala punnu", "weight 62 kilo": a number right before a unit word is not the reading
const UNITS = new Set(['mani', 'மணி', 'ghante', 'ghanta', 'ghanton', 'घंटे', 'घंटा', 'घंटों', 'hour', 'hours', 'hr', 'hrs',
  'minute', 'minutes', 'min', 'mins', 'nimisham', 'நிமிஷம்', 'मिनट', 'din', 'dino', 'दिन', 'day', 'days', 'naal', 'naala', 'naalaa', 'நாள்',
  'saal', 'साल', 'year', 'years', 'vayasu', 'kilo', 'kg', 'किलो', 'baje', 'बजे', 'times', 'baar', 'बार', 'thadava'].map(wordKey));
const TA_UNIT_STEMS = ['மணி', 'நிமிஷ', 'நிமிட', 'நாள'];   // Tamil agglutinates: நாளா, நிமிஷத்துல
const isUnit = (t: Tok | undefined) => !!t && (UNITS.has(t.key) || (!isLatin(t.key) && TA_UNIT_STEMS.some((u) => t.key.startsWith(u))));
// Hindi "saath mein" (with) is not 60
const SAATH = wordKey('saath'), SAATH_NEXT = new Set(['mein', 'me', 'main', 'में'].map(wordKey));
// "more than 400", "sugar 70 se kam", "400 ku mela": the spoken value is a bound. The reading keeps the number she said plus cmp.
// upar/mela/keezha are also BP top/bottom words, so after a number they count only with se/ku.
const CMP_BEFORE: [string[], Cmp][] = [
  ...['above', 'over', 'more than', 'greater than', 'higher than'].map((p): [string[], Cmp] => [p.split(' '), 'above']),
  ...['below', 'under', 'less than', 'lower than'].map((p): [string[], Cmp] => [p.split(' '), 'below'])];
const CMP_AFTER: [string[], Cmp][] = [
  ...['se zyada', 'se jyada', 'se upar', 'se oopar', 'से ज़्यादा', 'से ज्यादा', 'से ऊपर', 'ku mela', 'ku mele', 'kku mela', 'kku mele', 'க்கு மேல', 'க்கு மேலே', 'plus']
    .map((p): [string[], Cmp] => [p.split(' '), 'above']),
  ...['se kam', 'se neeche', 'से कम', 'से नीचे', 'ku keezha', 'ku keezhe', 'kku keezha', 'kku keezhe', 'க்கு கீழ', 'க்கு கீழே', 'kammi', 'se kammi']
    .map((p): [string[], Cmp] => [p.split(' '), 'below'])];
const keysAt = (toks: Tok[], i: number, p: string[]) => p.every((w, k) => toks[i + k]?.key === wordKey(w));
function cmpOf(toks: Tok[], n: NumHit): Cmp | undefined {
  for (const [p, c] of CMP_BEFORE) if (keysAt(toks, n.i0 - p.length, p)) return c;
  for (const [p, c] of CMP_AFTER) if (keysAt(toks, n.i1, p)) return c;
  return undefined;
}
// "between 300 and 450", "40 to 50", "300-450", "300 se 450": a range; both ends are returned and the caller keeps the worse one
const RANGE = new Set(['to', '-', '–', 'and', 'or', 'se', 'से', 'ya', 'या', 'aur', 'और'].map(wordKey));

/** The sugar reading in one clause, plus the upper end when it is given as a range. */
function sugarsOf(text: string): Sugar[] {
  const { toks, nums: all } = scanNumbers(tokenize(text));
  const nums = all.filter((n) => !isUnit(toks[n.i1]) && !(n.i1 - n.i0 === 1 && toks[n.i0].key === SAATH && SAATH_NEXT.has(toks[n.i1]?.key ?? '')));
  if (!nums.length) return [];
  const fasting = findCues(toks, FASTING), post = findCues(toks, POST), random = findCues(toks, RANDOM);
  const kinds = [...fasting, ...post, ...random].sort((a, b) => a.i0 - b.i0);
  const kind: Sugar['kind'] = (kinds[0]?.tag as Sugar['kind'] | undefined) ?? 'random';
  const anchors = [...findCues(toks, SUGAR_KW), ...kinds].sort((a, b) => a.i0 - b.i0);
  const bpAt = findCues(toks, BP_KW).map((c) => c.i0);
  let pick: NumHit | undefined;
  if (anchors.length) {
    for (const a of anchors) {   // the first anchor with a number near it ("saappittu 2 mani neram kazhichu sugar 220": the meal word has none)
      const stop = Math.min(...bpAt.filter((i) => i >= a.i1), Infinity);
      pick = nums.find((n) => n.i0 >= a.i1 && n.i0 < stop && n.i0 - a.i1 <= 4)
        ?? [...nums].reverse().find((n) => n.i1 <= a.i0 && a.i0 - n.i1 <= 2 && !bpAt.some((b) => b >= n.i1 && b < a.i0));
      if (pick) break;
    }
  } else {
    if (bpAt.length || parseBP(text)) return [];
    pick = nums[0];
  }
  if (!pick) return [];
  const mmol = findCues(toks, MMOL).length > 0;
  const mg = (n: NumHit): number | undefined => {
    const v = mmol || (n.dec && n.v < 35) ? Math.round(n.v * 18.016) : n.v;
    return Number.isInteger(v) && v >= 10 && v <= 1000 ? v : undefined;   // wide on purpose: lab values past a meter's 20-600 range are real
  };
  const v = mg(pick);
  if (v === undefined) return [];
  const cmp = cmpOf(toks, pick);
  const out: Sugar[] = [cmp ? { mgdl: v, kind, cmp } : { mgdl: v, kind }];
  const nx = nums[nums.indexOf(pick) + 1];
  const gap = nx ? toks.slice(pick.i1, nx.i0) : [];
  const hi = nx && gap.length >= 1 && gap.length <= 2 && gap.every((t) => RANGE.has(t.key)) ? mg(nx) : undefined;
  if (hi !== undefined && hi > v) out.push({ mgdl: hi, kind });
  return out;
}

/** Every sugar reading in one clause: "sugar 95 khane ke baad 320", "fasting 95 PP 200" -> two, each with its own kind.
 *  A meal word starts a new reading only when a number follows it and the text before already has an anchored number. */
export function parseSugars(text: string): Sugar[] {
  const { toks, nums } = scanNumbers(tokenize(text));
  const kinds = [...findCues(toks, FASTING), ...findCues(toks, POST), ...findCues(toks, RANDOM)].sort((a, b) => a.i0 - b.i0);
  const anchors = [...findCues(toks, SUGAR_KW), ...kinds];
  const cuts = [0];
  for (const k of kinds) {
    const from = cuts[cuts.length - 1];
    if (k.i0 <= from) continue;
    const claimed = nums.some((n) => n.i0 >= from && n.i1 <= k.i0 && anchors.some((a) => a.i0 >= from && a.i1 <= n.i0));
    if (claimed && nums.some((n) => n.i0 >= k.i1 && n.i0 - k.i1 <= 2)) cuts.push(k.i0);
  }
  const parts = cuts.length === 1 ? [text] : cuts.map((c, i) => toks.slice(c, cuts[i + 1]).map((t) => t.raw).join(' '));
  return parts.flatMap(sugarsOf);
}

// =====================================================================================
// 6. Yes / no / don't know
// =====================================================================================
const DONT_KNOW = cues('dk', 'theriyadhu|theriyathu|theriyaadhu|theriyala|theriyalai|theriyale|therla|teriyadhu|teriyala|தெரியாது|தெரியல|' +
  'தெரியலை|தெரியவில்லை|paakala|pakala|parkala|paakkala|பாக்கல|பார்க்கல|பார்க்கவில்லை|check pannala|chek pannala|' +
  'pata nahi|pata nahin|pata nai|nahi pata|nahin pata|malum nahi|maloom nahi|maalum nahi|पता नहीं|नहीं पता|मालूम नहीं|नहीं मालूम|' +
  'check nahi kiya|nahi dekha|napa nahi|चेक नहीं किया|नापा नहीं|नहीं देखा|' +
  'dont know|do not know|dunno|not sure|no idea|dont remember|do not remember|cant remember|cannot remember|name not remember|not remember the name|forgot the name|' +
  'naam yaad nahi|naam yaad nahin|naam nahi yaad|naam nahi pata|naam pata nahi|नाम याद नहीं|नाम नहीं याद|नाम नहीं पता|नाम पता नहीं|' +
  'didnt check|did not check|havent checked|have not checked|not checked|skip|later|baad mein|' +
  'জানি না|জানিনা|jani na|తెలియదు|తెలీదు|teliyadu|teledu|ಗೊತ್ತಿಲ್ಲ|gottilla|माहित नाही|माहीत नाही|ठाऊक नाही|mahit nahi');

export function isDontKnow(text: string): boolean {
  return findCues(tokenize(text), DONT_KNOW).length > 0;
}

const YESNO: Cue[] = [
  ...cues('yes', 'aama|aamaa|aamam|aam|ama|sari|seri|pottachu|pota*|pote*|potu*|eduthen|eduthutten|eduthachu|sapten|saptachu|' +
    'ஆமா|ஆமாம்|ஆம்|சரி|போட்டா*|போட்டே*|போட்டு*|எடுத்தே*|எடுத்துட்டே*|எடுத்தா*|சாப்பிட்டே*|சாப்டே*|' +
    'haan|haa|han|haanji|hanji|haan ji|ji haan|sahi|sahi hai|theek hai|thik hai|bilkul|le li|le liya|kha li|kha liya|li hai|ho gaya|kar li|li|liya|liye|li hai|liya hai|' +
    'हां|हा|हांजी|हां जी|जी हां|सही|सही है|ठीक है|बिल्कुल|बिलकुल|ले ली|ले लिया|खा ली|खा लिया|ली है|ले ली है|हो गया|ली|लिया|लिये|लिए|ली है|लिया है|' +
    'yes|yeah|yep|yup|ya|yah|sure|ok|okay|correct|right|done|taken|took|did|i did|yes i did|' +
    'হ্যাঁ|হ্যা|হা|হুম|ঠিক আছে|ঠিক|খেয়েছি|hyan|thik ache|అవును|అవునండి|సరే|వేసుకున్నా*|avunu|aunu|sare|ಹೌದು|ಹೂಂ|ಸರಿ|ತಗೊಂಡೆ|ತೆಗೆದುಕೊಂಡೆ|haudu|hoon|' +
    'होय|बरोबर|घेतली|घेतल*|hoy|barobar|ghetli'),
  ...cues('yes', 'ho|हो|ఆ', { first: true }),
  ...cues('yes', 'ji|jee|जी', { first: true }), // a trailing honorific is politeness, not yes: "nahi ji" is no
  ...cues('no', 'illa|illai|ille|illai illa|podala|podal*|podavil*|maranthu*|marandhu*|marathu*|sari illa|seri illa|' +
    'இல்ல|இல்லை|போடல*|போடவில்*|மறந்து*|மறந்துட்டே*|சரி இல்ல|' +
    'nahi|nahin|nai|nahi li|nahin li|nahi liya|nahi khayi|bhool|bhul|bhool gaya|bhool gayi|bhul gaya|galat|' +
    'नहीं|नही|नई|नहीं ली|नहीं लिया|भूल*|गलत|सही नहीं|' +
    'no|nope|nah|not|never|didnt|did not|dont|do not|havent|have not|forgot|forget|missed|wrong|incorrect|not yet|not taken|not done|' +
    'not right|not correct|not ok|not okay|no i didnt|' +
    'না|নাহ|খাইনি|ভুলে গেছি|ভুল|లేదు|కాదు|వేసుకోలేదు|మర్చిపోయా*|ledu|kaadu|ಇಲ್ಲ|ಬೇಡ|ಮರೆತೆ|marete|नाही|नको|विसरल*|nako|visarlo'),
  ...cues('no', 'na|naa|ना', { first: true }),
];

// "Any trouble today?" -> "nalla irukken" / "theek hoon" / "I'm fine": no trouble (theek hai is a yes elsewhere, so it has its own list)
const FINE = cues('fine', 'nalla irukken|nalla iruken|nallaa irukken|nalla irukkom|nalla irukku|nalla dhaan irukken|sariya irukken|நல்லா இருக்கேன்|நல்லா இருக்கு|சரியா இருக்கேன்|' +
  'theek hoon|thik hoon|theek hu|theek hun|theek hai|thik hai|sab theek|sab thik|badhiya hoon|badiya hoon|accha hoon|achha hoon|ठीक हूं|ठीक है|सब ठीक|बढ़िया हूं|अच्छा हूं|' +
  'fine|im fine|i am fine|all good|all fine|im good|i am good|im ok|im okay|i am ok|i am okay|feeling good|feeling fine|nothing|none|no problem|nothing much');
/** The answer says "no trouble" in so many words. */
export function isFine(text: string): boolean {
  return findCues(tokenize(text), FINE).length > 0;
}

export function parseYesNo(text: string): 'yes' | 'no' | null {
  if (!text || isDontKnow(text)) return null;
  const hits = findCues(tokenize(text), YESNO);
  return hits.length ? (hits[hits.length - 1].tag as 'yes' | 'no') : null; // speakers self-correct: the last cue wins
}

// =====================================================================================
// 7. Profile answers
// =====================================================================================
const COND: Cue[] = [
  ...cues('hypertension', 'bp|b p|pressure|blood pressure|high bp|hypertension|high blood pressure|raktchap|raktachap|' +
    'பிபி|பீபி|பி பி|பிரஷர்|ப்ரஷர்|ப்ரெஷர்|ரத்த அழுத்தம்|இரத்த அழுத்தம்|rath* azhu*|बीपी|बी पी|प्रेशर|ब्लड प्रेशर|रक्तचाप|हाई बीपी|' +
    'প্রেশার|প্রেসার|বিপি|উচ্চ রক্তচাপ|బీపీ|ప్రెషర్|రక్తపోటు|ಬಿಪಿ|ಪ್ರೆಶರ್|ರಕ್ತದೊತ್ತಡ|रक्तदाब'),
  ...cues('diabetes', 'sugar|shugar|suger|diabetes|diabetic|diabetis|madhumeh|sakkarai|sakarai|neerizhivu|sugar noi|' +
    'சுகர்|ஷுகர்|சர்க்கரை|நீரிழிவு|டயாபடீஸ்|शुगर|सुगर|मधुमेह|डायबिटीज|डायबिटीस|সুগার|ডায়াবেটিস|মধুমেহ|షుగర్|మధుమేహం|డయాబెటిస్|' +
    'ಶುಗರ್|ಸಕ್ಕರೆ|ಮಧುಮೇಹ|ಡಯಾಬಿಟೀಸ್|साखर'),
  ...cues('heart_disease', 'heart|heart problem|heart attack|cardiac|angina|stent|bypass|angioplasty|dil|dil ki bimari|' +
    'ஹார்ட்|இதய*|இருதய*|हार्ट|दिल|हृदय|হার্ট|হৃদ*|గుండె|హార్ట్|ಹೃದಯ|ಹಾರ್ಟ್'),
  ...cues('kidney_disease', 'kidney|kidny|kidni|renal|dialysis|gurda|gurde|கிட்னி|சிறுநீரக*|டயாலிசிஸ்|किडनी|गुर्दा|गुर्दे|डायलिसिस|' +
    'কিডনি|కిడ్నీ|మూత్రపిండ*|ಕಿಡ್ನಿ|ಮೂತ್ರಪಿಂಡ*|मूत्रपिंड'),
  ...cues('thyroid', 'thyroid|thairoid|tyroid|தைராய்டு|थायराइड|थायरॉइड|थायरॉयड|थाइरोइड|थायरॉईड|থাইরয়েড|థైరాయిడ్|ಥೈರಾಯ್ಡ್'),
  ...cues('asthma_copd', 'asthma|ashtma|copd|wheezing|dama|damma|saans ki bimari|ஆஸ்துமா|இழுப்பு|दमा|अस्थमा|सांस की बीमारी|' +
    'হাঁপানি|অ্যাজমা|ఉబ్బసం|ఆస్తమా|ಅಸ್ತಮಾ|ಉಬ್ಬಸ'),
  ...cues('stroke_history', 'stroke|paralysis|paralytic|lakwa|lakva|pakkavatham|pakkavadham|பக்கவாத*|ஸ்ட்ரோக்|लकवा|स्ट्रोक|पक्षाघात|' +
    'পক্ষাঘাত|স্ট্রোক|పక్షవాత*|స్ట్రోక్|ಪಾರ್ಶ್ವವಾಯು|ಸ್ಟ್ರೋಕ್|ಲಕ್ವಾ|अर्धांगवायू'),
  ...cues('high_cholesterol', 'cholesterol|colesterol|kolestrol|cholestrol|lipid|lipids|கொலஸ்ட்ரால்|கொழுப்பு|कोलेस्ट्रॉल|कोलेस्ट्रोल|' +
    'कोलेस्टेरॉल|কোলেস্টেরল|కొలెస్ట్రాల్|ಕೊಲೆಸ್ಟ್ರಾಲ್'),
];
const NEG_AFTER = cues('neg', 'illa|illai|ille|இல்ல|இல்லை|nahi|nahin|nai|नहीं|नही|not|ledu|లేదు|ಇಲ್ಲ|নেই|nei|নাই|नाही');
const NEG_BEFORE = new Set(['no', 'not', 'without', 'never', 'low'].map(wordKey));
const NONE = cues('none', 'onnum illa|onnumilla|onnume illa|edhuvum illa|ஒன்னும் இல்ல|ஒன்றும் இல்ல|எதுவும் இல்ல|kuch nahi|kuchh nahi|' +
  'kuch bhi nahi|koi bimari nahi|koi nahi|कुछ नहीं|कुछ भी नहीं|कोई बीमारी नहीं|कोई नहीं|nothing|none|no disease|no problem|nothing like that|' +
  'kichu na|কিছু না|কোনো রোগ নেই|emi ledu|ఏమీ లేదు|ఏమి లేదు|enu illa|ಏನೂ ಇಲ್ಲ|काही नाही|kahi nahi');

/** "sugar irukku, BP irukku", "thyroid", "dil ki bimari", "kidney problem" ; none for "onnum illa"/"kuch nahi" */
export function parseConditions(text: string): { conditions: Condition[]; none: boolean } {
  const toks = tokenize(text);
  const hits = findCues(toks, COND);
  const negs = findCues(toks, NEG_AFTER).map((n) => n.i0);
  const conditions: Condition[] = [];
  hits.forEach((h, x) => {
    const until = Math.min(hits[x + 1]?.i0 ?? Infinity, h.i1 + 3);
    const denied = negs.some((n) => n >= h.i1 && n < until) || (h.i0 > 0 && NEG_BEFORE.has(toks[h.i0 - 1].key));
    if (!denied && !conditions.includes(h.tag as Condition)) conditions.push(h.tag as Condition);
  });
  const none = !conditions.length && (findCues(toks, NONE).length > 0 || parseYesNo(text) === 'no');
  return { conditions, none };
}

const AGE_KW = cues('age', 'vayasu|vayas|vayathu|vayadhu|வயசு|வயது|saal|sal|साल|baras|बरस|varsh|वर्ष|years|year|yrs|yr|age|umar|umr|उम्र|' +
  'বয়স|বছর|సంవత్సరాలు|ఏళ్ళు|వయసు|ವರ್ಷ|ವಯಸ್ಸು|वय|वर्षे');
export function parseAge(text: string): number | undefined {
  const { toks, nums } = scanNumbers(tokenize(text));
  const ok = nums.filter((n) => Number.isInteger(n.v) && n.v >= 1 && n.v <= 120);
  const kw = findCues(toks, AGE_KW);
  const near = ok.find((n) => kw.some((k) => Math.abs(k.i0 - n.i1) <= 1 || Math.abs(n.i0 - k.i1) <= 1));
  if (near) return near.v;
  return nums[0] && ok[0] === nums[0] ? ok[0].v : undefined;
}

const SEX: Cue[] = [
  ...cues('female', 'female|woman|women|lady|ladies|girl|f|aurat|mahila|stree|stri|pombala|pombalai|pombilai|penn|paati|patti|dadi|nani|' +
    'பெண்|பொம்பள*|பாட்டி|महिला|औरत|स्त्री|लेडीज|दादी|नानी|মহিলা|নারী|মেয়ে|స్త్రీ|ఆడ|మహిళ|ಮಹಿಳೆ|ಹೆಣ್ಣು|ಸ್ತ್ರೀ|बाई'),
  ...cues('male', 'male|man|men|gent|gents|boy|m|aadmi|purush|mard|aambala|aambalai|aan|thatha|thaatha|' +
    'ஆண்|ஆம்பள*|தாத்தா|पुरुष|आदमी|मर्द|পুরুষ|ছেলে|పురుషుడు|మగ|ಪುರುಷ|ಗಂಡು'),
  ...cues('other', 'other|transgender|trans|third gender|திருநங்கை|किन्नर|ট্রান্সজেন্ডার'),
];
export function parseSex(text: string): Sex | undefined {
  return findCues(tokenize(text), SEX)[0]?.tag as Sex | undefined;
}

// ---- phone ----
const ZERO = new Set(['zero', 'oh', 'o', 'shunya', 'shoonya', 'sunya', 'sunna', 'poojyam', 'poojiyam', 'saibar', 'siphar', 'jiro', 'ziro',
  'ஜீரோ', 'பூஜ்ஜியம்', 'பூஜ்யம்', 'சைபர்', 'शून्य', 'जीरो', 'ज़ीरो', 'শূন্য', 'జీరో', 'సున్నా', 'ಸೊನ್ನೆ', 'ಜೀರೋ'].map(wordKey));
const REPEAT: Record<string, number> = Object.fromEntries([['double', 2], ['dubble', 2], ['triple', 3], ['tripple', 3],
  ['டபுள்', 2], ['ட்ரிபிள்', 3], ['டிரிபிள்', 3], ['डबल', 2], ['ट्रिपल', 3], ['ডাবল', 2], ['ট্রিপল', 3], ['డబుల్', 2], ['ట్రిపుల్', 3],
  ['ಡಬಲ್', 2], ['ಟ್ರಿಪಲ್', 3]].map(([k, v]) => [wordKey(k as string), v as number]));
const RELATION = cues('rel', 'en paiyan|en magan|en ponnu|en magal|en pullai|en husband|en wife|en thambi|en anna|en akka|en thangachi|' +
  'paiyan|magan|ponnu|magal|mera beta|meri beti|mera bhai|meri behen|mere pati|meri patni|beta|beti|bete|bhai|behen|' +
  'my son|my daughter|my husband|my wife|my brother|my sister|son|daughter|husband|wife|brother|sister|' +
  'பையன்|மகன்|மகள்|பொண்ணு|என் பையன்|என் மகன்|என் மகள்|मेरा बेटा|मेरी बेटी|बेटा|बेटी|पति|पत्नी|भाई|बहन|' +
  'name|naam|peyar|peru|per|पेयर|नाम|பேர்|பெயர்|নাম|ছেলে|মেয়ে|కొడుకు|కూతురు|ಮಗ|ಮಗಳು|मुलगा|मुलगी');
const NAME_STOP = new Set(['is', 'hai', 'oda', 'ka', 'ki', 'ke', 'number', 'nambar', 'no', 'name', 'naam', 'my', 'mera', 'meri', 'en', 'peru',
  'peyar', 'its', 'the', 'phone', 'mobile', 'ph', 'call', 'नंबर', 'का', 'की', 'के', 'है', 'ஓட', 'நம்பர்', 'போன்'].map(wordKey));

/** Indian mobile spoken as digits or words in any language: "nine eight four..." / "தொண்ணூத்தி எட்டு..." -> "98xxxxxxxx"; also a name if said ("en paiyan Karthik"). */
export function parsePhone(text: string): { phone?: string; name?: string } {
  const toks = tokenize(text);
  let digits = ''; let rep = 1;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (/^\d+$/.test(t.low)) { digits += t.low.repeat(rep); rep = 1; continue; }
    if (REPEAT[t.key]) { rep = REPEAT[t.key]; continue; }
    if (ZERO.has(t.key)) { digits += '0'.repeat(rep); rep = 1; continue; }
    const e = NUM.get(t.key);
    if (!e || e.k === 'h' || e.k === 'hc' || e.k === 'f' || e.k === 'm' || e.k === 'pt') continue;
    const nx = NUM.get(toks[i + 1]?.key ?? '');
    let v = e.v;
    if (e.k === 't' && e.v >= 20 && nx?.k === 'u') { v += nx.v; i++; }
    digits += String(v).repeat(rep); rep = 1;
  }
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  const out: { phone?: string; name?: string } = {};
  if (/^[6-9]\d{9}$/.test(digits)) out.phone = digits;
  for (const r of findCues(toks, RELATION)) {
    const n = toks.slice(r.i1).find((t) => !NAME_STOP.has(t.key));
    if (n && !/^\d/.test(n.low) && !NUM.has(n.key) && !ZERO.has(n.key) && !REPEAT[n.key] && !findCues([n], RELATION).length) {
      out.name = isLatin(n.low) ? n.low[0].toUpperCase() + n.low.slice(1) : n.raw;
      break;
    }
  }
  return out;
}

// ---- duration (fever for N days, SPEC §6) ----
const DUR: Cue[] = [
  ...cues('1', 'day|days|din|dino|dinon|naal|nal|naala|naalaa|naalah|roj|roz|roju|rojulu|dina|divas|দিন|நாள்|நாளா|நாளாக|दिन|दिनों|రోజు*|ದಿನ*|दिवस*'),
  ...cues('7', 'week|weeks|hafta|hafte|haftey|vaaram|varam|வாரம்*|हफ्ता|हफ्ते|हफ़्ता|हफ़्ते|सप्ताह|সপ্তাহ|వారం|ವಾರ*|आठवडा|आठवडे'),
  ...cues('30', 'month|months|mahina|mahine|maasam|masam|maatham|மாசம்*|மாதம்*|महीना|महीने|মাস|నెల*|ತಿಂಗಳ*|महिना|महिने'),
];
const YESTERDAY = cues('y', 'yesterday|since yesterday|nethu|nethiku|nethu lerundhu|நேத்து|நேற்று|kal se|कल से|গতকাল|నిన్న|ನಿನ್ನೆ|काल पासून');
/** "3 days", "moonu naala", "teen din se", "two weeks" -> 14. Days, or undefined. */
export function parseDuration(text: string): number | undefined {
  const { toks, nums } = scanNumbers(tokenize(text));
  const u = findCues(toks, DUR)[0];
  if (u) {
    const n = [...nums].reverse().find((x) => x.i1 <= u.i0 && u.i0 - x.i1 <= 1);
    return (n ? n.v : 1) * Number(u.tag);
  }
  return findCues(toks, YESTERDAY).length ? 1 : undefined;
}

// =====================================================================================
// 8. Number -> words (for the Language Nutrition Label's coverage count and read-backs)
// =====================================================================================
function knGlue(stem: string, unit: string): string {
  const b = blockOf(unit[0]); const o = off(unit[0]);
  const sign = Object.entries(SIGN_TO_VOWEL).find(([, v]) => v === o)?.[0];
  return sign && b >= 0 ? stem + String.fromCodePoint(b + Number(sign)) + unit.slice(1) : stem + unit;
}
function two(n: number, U: string[], TEEN: string[], T: string[], join: (t: string, u: string) => string): string {
  if (n < 10) return U[n];
  if (n < 20) return TEEN[n - 10];
  const t = Math.floor(n / 10), u = n % 10;
  return u ? join(t >= 2 ? T[t] : '', U[u]) : T[t];
}
/** The number as a speaker of `lang` would say it, in the native script (0-999). undefined outside that range. */
export function sayNumber(n: number, lang: Lang): string | undefined {
  if (!Number.isInteger(n) || n < 0 || n > 999) return undefined;
  const h = Math.floor(n / 100), r = n % 100;
  switch (lang) {
    case 'en': {
      const t2 = (x: number) => two(x, EN_U, EN_TEEN, EN_T, (t, u) => `${t} ${u}`);
      return h ? `${EN_U[h]} hundred${r ? ` ${t2(r)}` : ''}` : t2(r);
    }
    case 'hi': return h ? `${HI[h]} सौ${r ? ` ${HI[r]}` : ''}` : HI[r];
    case 'mr': return !h ? MR[r] : n === 100 ? 'शंभर' : `${h === 1 ? 'एकशे' : `${MR[h]}शे`}${r ? ` ${MR[r]}` : ''}`;
    case 'bn': return h ? `${BN_H[h]}${r ? ` ${BN[r]}` : ''}` : BN[r];
    case 'ta': {
      const t2 = (x: number) => two(x, TA_U, TA_TEEN, TA_T, (_t, u) => `${TA_TC[Math.floor(x / 10)]} ${u}`);
      return !h ? t2(r) : r ? `${TA_HC[h]} ${t2(r)}` : TA_H[h];
    }
    case 'te': {
      const t2 = (x: number) => two(x, TE_U, TE_TEEN, TE_T, (t, u) => `${t} ${u}`);
      if (!h) return t2(r);
      if (h === 1) return r ? `నూట ${t2(r)}` : 'వంద';
      return r ? `${TE_U[h]} వందల ${t2(r)}` : `${TE_U[h]} వందలు`;
    }
    case 'kn': {
      const t2 = (x: number) => two(x, KN_U, KN_TEEN, KN_T, (t, u) => knGlue(t.slice(0, -1), u));
      return !h ? t2(r) : r ? `${KN_H[h].slice(0, -1)} ${t2(r)}` : KN_H[h];
    }
  }
}
