// Deterministic, token-free symptom extraction for every language (SPEC §3 step 5, §7, §9).
//
// Pipeline for extractSymptoms:
//   1. tokenise; punctuation splits the text into chunks (cues never cross a chunk; negation never leaves one)
//   2. match lexicon cues (suffix rules, Dravidian stems, romanisation fold, intensifiers between cue words); longest wins
//   3. negation per match: agglutinated ("valiyilla"), after ("bukhar nahi"), before ("no headache"), clause-scoped
//   4. context rules over the whole utterance (breathless + "lying down" -> breathless_rest, chest pain + "to the jaw" -> arm_jaw_pain, ...)
//   5. dedupe by id, last mention wins
import type { Family, Lang, SymptomHit } from './types.js';
import { SYMPTOMS, NEGATORS, FILLERS } from './lexicon.js';

// ---------------------------------------------------------------- normalize
const DIGIT_ZERO = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0b66, 0x0be6, 0x0c66, 0x0ce6, 0x0d66];   // Devanagari … Malayalam
const NUKTA = /[़়਼઼଼಼]/g;

/** NFC, lowercase, Indic digits -> ASCII, punctuation -> space, collapse spaces. */
export function normalize(s: string): string {
  return s
    .normalize('NFC')   // composition-excluded letters (क़, ड़, য়) decompose here, so the nukta strip below catches them
    .toLowerCase()
    .replace(/[०-९০-৯੦-੯૦-૯୦-୯௦-௯౦-౯೦-೯൦-൯]/g, (d) => {
      const c = d.charCodeAt(0);
      const z = DIGIT_ZERO.find((b) => c >= b && c <= b + 9)!;
      return String(c - z);
    })
    .replace(NUKTA, '')
    .replace(/ँ/g, 'ं')                                    // chandrabindu -> anusvara: साँस = सांस
    .replace(/[​-‍­﻿'’‘`´]/g, '')  // zero-width joiners, soft hyphen, apostrophes: don't -> dont
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Romanised Indic spelling drifts (bhaari/bhari, kaaichal/kaichal, mayakkam/mayakam, kamzori/kamjori, thalai/thala).
 *  Applied to both sides, only to Latin words, and never to English cues (so "feel" never folds into "fell"). */
export function fold(w: string): string {
  if (!/^[a-z0-9]+$/.test(w)) return w;
  let f = w.replace(/ph/g, 'f').replace(/([bcdgjkt])h+/g, '$1').replace(/sh/g, 's').replace(/zh/g, 'l')
    .replace(/z/g, 'j').replace(/w/g, 'v').replace(/q/g, 'k').replace(/ee/g, 'i').replace(/oo/g, 'u');
  if (f.length >= 5) f = f.replace(/ai$/, 'a');
  return f.replace(/(.)\1+/g, '$1');
}

// ---------------------------------------------------------------- word lists used by the matcher
const words = (xs: string[]) => new Set(xs.map(normalize).map(fold));
const phrases = (xs: string[]) => xs.map(normalize).filter(Boolean).map((x) => x.split(' ').map(fold));   // compared against folded words

/** Words that may sit between the words of a cue: "chest is paining", "seene mein bahut dard", "thalai romba vali", "udambu ellam vali". */
const SKIPPABLE = words(['romba', 'rombo', 'rumba', 'konjam', 'koncham', 'lesa', 'lesaa', 'kooda', 'ellam', 'ellaam', 'um', 'yum', 'oru',
  'bahut', 'bohot', 'bahot', 'thoda', 'thodi', 'thora', 'zyada', 'jyada', 'jada', 'kaafi', 'kafi', 'itna', 'itni', 'tez', 'tej', 'bhi', 'sa', 'si', 'kuch', 'hai', 'ho', 'na', 'hi', 'ek',
  'very', 'so', 'too', 'really', 'little', 'bit', 'a', 'lot', 'of', 'the', 'my', 'is', 'are', 'was', 'were', 'am', 'has', 'have', 'been', 'also', 'slight', 'mild', 'getting', 'coming', 'feel', 'feels',
  'tumba', 'swalpa', 'khup', 'ektu', 'khub', 'chala', 'konchem', 'ekta', 'rendum', 'dono', 'bhaari', 'bhari', 'halka', 'zor', 'jor', 'his', 'her',
  'ரொம்ப', 'ரொம்பவே', 'ரெண்டும்', 'दोनों', 'भारी', 'हल्का', 'जोर', 'கொஞ்சம்', 'லேசா', 'எல்லாம்', 'ஒரு', 'बहुत', 'थोड़ा', 'थोड़ी', 'ज़्यादा', 'काफी', 'इतना', 'तेज़', 'भी', 'सा', 'सी', 'है', 'एक', 'खूप', 'थोडं',
  'ತುಂಬಾ', 'ಸ್ವಲ್ಪ', 'ಒಂದು', 'చాలా', 'కొంచెం', 'విపరీతంగా', 'খুব', 'একটু', 'একটা', 'প্রচণ্ড',
  // severity words: "nenju bayangarama valikkudhu", "seene mein bhayankar dard", "sir mein bahut zor ka dard"
  'payangarama', 'bayangarama', 'payangara', 'bayangara', 'semaya', 'semma', 'adhigama', 'athigama', 'jaasthiya', 'bhayankar', 'bhayanak', 'asahniya', 'asahneeya', 'ka',
  'பயங்கரமா', 'பயங்கர', 'செமயா', 'அதிகமா', 'ஜாஸ்தியா', 'भयंकर', 'भयानक', 'असहनीय', 'का',
  // suddenness: "kannu thideernu theriyala", "kannu sudden ah onnume theriyala"
  'thideernu', 'thidirnu', 'திடீர்னு', 'sudden', 'suddenly', 'ah', 'onnume', 'ஒண்ணுமே', 'achanak', 'अचानक']);

/** Clause splitters inside a sentence (negation never crosses them; a cue may still contain one, e.g. "letne par saans"). */
const SPLITTERS = words(['but', 'however', 'though', 'although', 'aana', 'aanaa', 'aanal', 'aanaal', 'lekin', 'magar', 'par', 'parantu', 'kintu', 'kinto', 'kani', 'kaani', 'aadare', 'adare',
  'ஆனா', 'ஆனால்', 'ஆனாலும்', 'लेकिन', 'मगर', 'पर', 'परंतु', 'কিন্তু', 'కానీ', 'కాని', 'ಆದರೆ', 'पण']);

/** Phrases that confirm presence: they end a negation scan ("thalai vali irukku, mayakkam illa", "mootu vali thaan"). */
const AFFIRMERS = phrases(['is there', 'irukku', 'iruku', 'irukudhu', 'irukkudhu', 'irukkunga', 'இருக்கு', 'இருக்குது', 'இருக்குங்க', 'thaan', 'dhaan', 'தான்',
  'hai', 'है', 'ho raha', 'ho rahi', 'undi', 'ఉంది', 'ide', 'ಇದೆ', 'ache', 'আছে', 'aahe', 'आहे', 'yes', 'haan', 'aama', 'ஆமா']);

/** "or" words: "no headache or dizziness", "bukhar ya khansi nahi" deny both symptoms. Compared in folded form. */
const OR_WORDS = new Set(['or', 'nor', 'ya', 'yaa', 'athava', 'alladhu', 'allathu', 'या', 'அல்லது', 'অথবা', 'లేదా', 'ಅಥವಾ', 'किंवा'].map((w) => fold(normalize(w))));

/** Words that close a negation scope in both directions ("no fever no cough just body pain"). */
const BREAKERS = words(['just', 'only', 'except', 'bas', 'sirf', 'बस', 'सिर्फ', 'mattum', 'மட்டும்', 'thaan', 'dhaan', 'தான்']);

/** Phrases that look negative but don't deny a symptom: "pata nahi" (don't know), "vera onnum illa" (nothing else),
 *  "aarave illa" (not healing), "bharta hi nahi". Negation scans step over them. */
const INERT = phrases(['pata nahi', 'nahi pata', 'maloom nahi', 'malum nahi', 'पता नहीं', 'मालूम नहीं', 'dont know', 'not sure', 'without stopping', 'without rest', 'nothing else', 'no other problem',
  'vera onnum illa', 'vera onnum illai', 'veru onnum illa', 'வேற ஒண்ணும் இல்ல', 'வேற ஒண்ணும் இல்லை', 'aur kuch nahi', 'kuch aur nahi', 'और कुछ नहीं', 'बाकी कुछ नहीं',
  'aarave illa', 'aarave illai', 'aaravae illa', 'aaravillai', 'aarala', 'ஆறவே இல்ல', 'ஆறவே இல்லை', 'ஆறல', 'theriyave illa', 'தெரியவே இல்ல', 'தெரியவே இல்லை',
  'bhar nahi raha', 'bharta hi nahi', 'bharta nahi', 'भर नहीं रहा', 'भरता ही नहीं', 'भरत नाही', 'भरत नाहीये', 'शुकोच्छे ना', 'শুকোচ্ছে না', 'সারছে না', 'మానడం లేదు', 'ವಾಸಿ ಆಗ್ತಿಲ್ಲ', 'not healing',
  // "it won't stop / isn't easing": the negator denies the easing, so the symptom is present ("dard kam nahi ho raha", "vali nikkala", "has not stopped")
  ...['kam', 'ruk', 'ruka', 'ruki', 'band', 'ja', 'jaa', 'gaya', 'gayi', 'utar', 'utra', 'utri', 'thama', 'thami', 'theek', 'thik', 'theek se', 'thik se', 'sehan', 'sahan', 'bardaasht', 'bardasht']
    .flatMap((w) => ['nahi', 'nahin', 'nhi'].flatMap((n) => [`${w} ${n}`, `${w} hi ${n}`])),
  // "pasina nahi ruk raha": the same with the negator first
  ...['ruk', 'ruka', 'ruki', 'rukta', 'rukti', 'thama', 'thami', 'thamta'].flatMap((w) => ['nahi', 'nahin', 'nhi'].map((n) => `${n} ${w}`)),
  'ठीक नहीं', 'ठीक से नहीं', 'सहन नहीं', 'नहीं रुक', 'नहीं रुका', 'नहीं रुकी',
  ...['कम', 'रुक', 'रुका', 'रुकी', 'बंद', 'जा', 'गया', 'गई', 'उतर', 'उतरा', 'उतरी', 'थमा', 'थमी'].flatMap((w) => ['नहीं', 'नही'].flatMap((n) => [`${w} ${n}`, `${w} ही ${n}`])),
  'nikkala', 'nikkave illa', 'nikkavey illa', 'kuraiyala', 'kurayala', 'kuraiyave illa', 'vidala', 'vidave illa', 'vidavey illa', 'pogave illa', 'adangala', 'adangave illa',
  'நிக்கல', 'நிக்கவே இல்ல', 'நிக்கவே இல்லை', 'குறையல', 'குறையவே இல்ல', 'குறையவே இல்லை', 'விடல', 'விடவே இல்ல', 'விடவே இல்லை', 'போகவே இல்ல', 'போகவே இல்லை', 'அடங்கல',
  'not stopped', 'not stopping', 'hasnt stopped', 'havent stopped', 'wont stop', 'will not stop', 'doesnt stop', 'does not stop', 'not going away', 'wont go away', 'not gone',
  'not reducing', 'not reduced', 'not getting less', 'not less', 'not subsided', 'not subsiding', 'not coming down', 'not getting better', 'not improving',
  'pogala', 'pogalai', 'poagala', 'kammi aagala', 'kammi aagalai', 'போகல', 'போகலை', 'கம்மி ஆகல',
  // reassurance tails ("seene mein dard koi baat nahi", "nenju vali paravaayilla"): she minimises, she does not deny
  'koi baat nahi', 'koi baat nahin', 'कोई बात नहीं', 'fikar ki baat nahi', 'fikr ki baat nahi', 'fikar nahi', 'fikr nahi', 'फ़िक्र नहीं', 'फिक्र नहीं', 'फ़िक्र की बात नहीं',
  'ghabrane ki baat nahi', 'घबराने की बात नहीं', 'zyada kuch nahi', 'jyada kuch nahi', 'ज़्यादा कुछ नहीं', 'paravaayilla', 'paravaillai', 'parvaillai', 'paravala', 'paravaayillai',
  'பரவாயில்ல', 'பரவாயில்லை', 'onnum aagala', 'ஒன்னும் ஆகல', 'ஒண்ணும் ஆகல',
  // "nenju vali thaangala": cannot bear it (the -gala ending is not a denial)
  'thaangala', 'thaangalai', 'thaangale', 'thangala', 'தாங்கல', 'தாங்கலை', 'porukkala', 'பொறுக்கல']);
/** A negator after one of these belongs to its own clause ("behosh ho gaye ambulance nahi aayi", "valippu vandhuchu yaarum illa",
 *  "seene mein dard hua dawai nahi li"): the after-scan stops there without denying. */
const OTHER_CLAUSE = words(['koi', 'कोई', 'yaarum', 'yarum', 'யாரும்', 'yaarume', 'doctor', 'daktar', 'डॉक्टर', 'டாக்டர்', 'ambulance', 'एम्बुलेंस', 'ஆம்புலன்ஸ்',
  'dawai', 'dawa', 'davai', 'dava', 'दवाई', 'दवा', 'goli', 'गोली', 'tablet', 'tablets', 'medicine', 'maathirai', 'mathirai', 'மாத்திரை', 'marundhu', 'marunthu', 'மருந்து',
  'khana', 'khaana', 'खाना', 'saapadu', 'saappadu', 'சாப்பாடு', 'inhaler', 'ghar', 'घर', 'veetla', 'veettula', 'veedu', 'வீட்டுல', 'வீடு', 'phone', 'फोन']);
/** Words that may sit between a symptom and an agglutinated negative verb that denies it ("mayakkam ippo varavillai", "vali konjam kooda kuraiyala"). */
const NEG_END_PASS = words(['hai', 'hua', 'hui', 'gaya', 'gaye', 'gayi', 'aa', 'raha', 'rahi', 'pada', 'padi', 'vandhuchu', 'eduthaanga', 'ippo', 'ab', 'bilkul', 'kuch', 'zara', 'onnum', 'onnume',
  'edhuvum', 'ethuvum', 'to', 'toh', 'kooda', 'konjam', 'இப்போ', 'ஒண்ணும்', 'எதுவும்', 'கூட']);
/** Hindi "nai" (ASR / speech spelling of nahi) only when it closes the clause or an auxiliary follows: "nai dawai" is "new medicine". */
const NAI_NEXT = words(['hai', 'hain', 'hua', 'hui', 'hue', 'tha', 'thi', 'the', 'aa', 'aaya', 'aayi', 'ho', 'bhi', 'है', 'हैं', 'हुआ', 'हुई', 'था', 'थी', 'आ', 'हो', 'भी']);

/** English-style negators come BEFORE the symptom. Everything else in NEGATORS follows it. */
const BEFORE = new Set(['no', 'not', 'dont', 'didnt', 'doesnt', 'never', 'without', 'nothing', 'none', 'neither', 'nor', 'havent', 'hasnt', 'isnt', 'wasnt', 'arent', 'bina', 'बिना', 'zero']);
/** An English echo answer: a chunk that is only "no" / "none" / "I said no" ("chest pain? no", "asked about chest pain, I don't have it"). Compared after TAIL_FILLER is dropped. */
const ECHO_NO = phrases(['no', 'none', 'nil', 'nope', 'not at all', 'no no', 'i said no', 'said no', 'i dont have', 'dont have', 'i do not have', 'i dont', 'not really', 'not today', 'no not today']);
/** "nenju vali varave illa" (never came) denies; after a cue with its own negator or a speech/vision cue ("pechu varave illa") it is part of the deficit. */
const VARAVE = phrases(['varave illa', 'varave illai', 'varavey illa', 'வரவே இல்ல', 'வரவே இல்லை']);
const VARAVE_KEEP = new Set(['slurred_speech', 'vision_loss', 'blurred_vision']);
/** A chunk that is only "now gone" / "ab nahi" negates the last symptom of the chunk before it ("fever was there yesterday, now gone"). */
const TAIL_FILLER = words(['now', 'ab', 'ippo', 'ippa', 'ipo', 'இப்போ', 'अब', 'but', 'is', 'it', 'that', 'too', 'also', 'वो', 'wo', 'adhu']);
/** A chunk that is only "now it is there" ("ab ho raha hai", "ippo irukku", "now it hurts") un-denies the last symptom of the chunk before it. */
const NOW_WORDS = words(['now', 'ab', 'ippo', 'ippa', 'ipo', 'இப்போ', 'अब']);
const REAFFIRM = words(['ho', 'raha', 'rahi', 'rahe', 'hai', 'hain', 'irukku', 'iruku', 'irukkudhu', 'varudhu', 'varuthu', 'there', 'is', 'it', 'hurts', 'hurting', 'paining',
  'हो', 'रहा', 'रही', 'रहे', 'है', 'हैं', 'இருக்கு', 'இருக்குது', 'வருது']);
/** "not much chest pain", "sir dard zyada nahi": a negated quantity means present but mild, never absent. */
const QUANT = words(['much', 'zyada', 'jyada', 'jada', 'romba', 'rombo', 'ज़्यादा', 'ரொம்ப']);
/** Hindi "na X, na Y" (neither X nor Y): "na" before the symptom, only when the sentence opens a clause with it and repeats it. */
const NA_PAIR = new Set(['na', 'न', 'ना']);
/** "never had chest pain like this before": "never" compares, it does not deny, when "like this/that" or "before" follows the symptom. */
const comparedNever = (flat: Tok[], e: number) => {
  for (let j = e + 1; j < flat.length && j <= e + 4 && flat[j].chunk === flat[e].chunk; j++) {
    if (flat[j].w === 'before' || (flat[j].w === 'like' && ['this', 'that'].includes(flat[j + 1]?.w))) return true;
  }
  return false;
};
/** "hosh nahi khoya", "நினைவு இல்லாம போகல": a cue that carries its own negator, denied by the verb after it (unconscious only). */
const LOSS_DENIED = new Set(['खोया', 'खोई', 'खोए', 'गया', 'गई', 'गए', 'khoya', 'khoyi', 'khoi', 'gaya', 'gayi', 'gai', 'போகல', 'போகலை', 'pogala', 'pogalai'].map((w) => fold(normalize(w))));
const HI_NEG = new Set(['nahi', 'nahin', 'nhi', 'nehi', 'नहीं', 'नही']);
/** "a fit of coughing", "coughing fits": a coughing bout, not a seizure. */
const FIT = new Set(['fit', 'fits', 'फिट']);
const COUGH = /^(?:coug|kans|kas|irum|இரும|खांस|खास|sneez|chheenk|chink|छींक|laugh|hans|hasi|hasee|हंस|giggl|chuckl|hichk|hicc|hicu|हिचकी|anger|gussa|गुस्सा)/;
/** "hansi ka daura", "gussa ka daura": the bout word is joined to daura by ka/ki/ke. */
const KA = new Set(['ka', 'ki', 'ke', 'का', 'की', 'के']);
const DAURA = /^(?:daur|दौर)/;   // tested on raw and folded words
/** "hichki ke jhatke": hiccup jerks, not a seizure. */
const JHATKE = /^(?:jhatk|jatk|झटक)/;
const HICCUP = /^(?:hichk|hick|हिचकी)/;
/** "jhatke se dard", "bijli ke jhatke": shooting pain or electric-shock feeling, not a seizure. */
const SHOOTING = /^(?:dard|दर्द|pain|vali|வலி|bijli|बिजली|current|karant|करंट)/;
/** Besides SKIPPABLE, words that may sit between a before-negator and its symptom: "dont have any chest pain", "never felt dizzy". */
const NEG_GAP = new Set(['any', 'had', 'having', 'got', 'feeling', 'felt', 'more', 'longer', 'even', 'kind', 'complaints', 'complaint']);
/** "do not get chest pain": get/gets may sit in the gap only right after one of these (never after can't: "can't get rid of"). */
const GET_AFTER = new Set(['not', 'dont', 'doesnt', 'didnt', 'never']);

// Agglutinated negation at the end of a word: "valiyilla", "mayakkamillai", "novilla", "raavatledu", "வாங்கல", "valikkala".
const NEG_END_ANY = /(?:illa|illai|ille|illey|ledh?u|ல்ல|ல்லை|ல்லே|கல|கலை|வரல|வரலை|లేదు|లేవు|ಲ್ಲ)$/;   // on the UNFOLDED word: folding turns illa into ila, and "kaalaila" (in the morning) ends in ila
const NEG_END_TA_LATIN = /(?:k?kala|k?kalai|gala|galai|varala|varalai|pogala|saanjala|saanjalai|sanjala|vizhala|vizhalai|vilala)$/;   // "mugam saanjala", "mayangi vizhala": did not droop / fall   // Tamil negative verbs; only with lang 'ta' ("nikala" is Hindi for "came out")

const INDIC = /[ऀ-෿]/;
const DRAVIDIAN_SCRIPT = /[஀-௿ఀ-౿ಀ-೿]/;
const MARK = /\p{M}/u;
const VIRAMA = /[்్್]/;
// Romanised suffixes allowed after a short (3-4 letter) cue word: "vali" -> "valikkudhu", "pain" -> "paining", "phool" -> "phoolti", "suttu" -> "suttuttide".
const SHORT_SUFFIX = new Set([...[
  's', 'es', 'ed', 'ing', 'y', 'ly', 'ness', 'ful', 'a', 'aa', 'ah', 'e', 'ee', 'i', 'o', 'oo', 'u', 'um', 'la', 'lu', 'le', 'ku', 'kku', 'kudhu', 'kkudhu', 'kuthu', 'kkuthu', 'kum', 'kkum',
  'ka', 'kka', 'chu', 'chudhu', 'chuchu', 'chi', 'ya', 'yaa', 'yum', 'yila', 'yile', 'yo', 'n', 'na', 'nu', 'ne', 'ni', 'wa', 'va', 'laam', 'lam', 'dhu', 'thu', 'gal', 'kal', 'galu', 'ga', 'gaa', 'ma', 'maa',
  'kala', 'kkala', 'kalai', 'illa', 'illai', 'yilla', 'yillai', 'ille', 'yille',
  'ta', 'ti', 'te', 'ke', 'kar', 'ega', 'egi', 'enge', 'ye', 'yi', 've', 'ten', 'ti hai', 'ide', 'tide', 'ttide', 'tte', 'ttu', 'tu', 'tha', 'thi', 'the', 'hai',
]].map(fold));
// After a Dravidian "-u" cue word drops its u ("nenju" -> "nenjila", "kaalu" -> "kaalalli", "novu" -> "novilla", "vaangu" -> "vaangala").
const U_ELISION_REST = new Set(['i', 'il', 'ila', 'ile', 'ilu', 'in', 'ina', 'a', 'al', 'ala', 'ali', 'alli', 'ilai', 'illa', 'illai', 'ilay'].map(fold));

interface Word { t: string; indic: boolean; dstem: string | null; ustem: string | null }   // dstem/ustem: Dravidian stem forms, precomputed
interface Cue { id: string; toks: Word[]; lang: Lang; chars: number; folded: boolean; neg: boolean }   // neg: the cue ends in its own negator ("pechu varala")
const DEF = new Map(SYMPTOMS.map((s) => [s.id, s]));
const INDEX = new Map<string, Cue[]>();   // first two characters of the first (compared) word -> cues
const key2 = (w: string) => w.slice(0, 2);   // a cue word's first two chars always prefix the words it matches (stems drop only the last char, keep >=3)
for (const s of SYMPTOMS) for (const [lang, list] of Object.entries(s.cues) as [Lang, string[]][]) for (const raw of list) {
  const n = normalize(raw);
  if (!n) continue;
  const folded = lang !== 'en';
  const toks = n.split(' ').map((t) => (folded ? fold(t) : t)).map((t): Word => ({
    t,
    indic: INDIC.test(t),
    dstem: DRAVIDIAN_SCRIPT.test(t) && MARK.test(t.slice(-1)) && t.length >= 4 ? t.slice(0, -1) : null,
    ustem: (lang === 'ta' || lang === 'te' || lang === 'kn') && !INDIC.test(t) && t.length >= 4 && t.endsWith('u') ? t.slice(0, -1) : null,
  }));
  const last = n.split(' ').pop()!;
  const cue: Cue = { id: s.id, toks, lang, chars: n.length, folded, neg: NEG_END_ANY.test(last) || (lang === 'ta' && NEG_END_TA_LATIN.test(last)) };
  const k = key2(toks[0].t);
  if (!INDEX.has(k)) INDEX.set(k, []);
  INDEX.get(k)!.push(cue);
}

const NEG_AFTER = {} as Record<Lang, string[][]>;
for (const [l, list] of Object.entries(NEGATORS) as [Lang, string[]][]) NEG_AFTER[l] = phrases(list.filter((w) => !BEFORE.has(normalize(w))));

/** Remainder of a text word after a cue word, or null if it doesn't match. Encodes the suffix rules. */
function wordMatch(cw: Word, tok: string, folded: boolean): string | null {
  const cue = cw.t;
  if (tok === cue) return '';
  if (tok.startsWith(cue)) {
    const rest = tok.slice(cue.length);
    if (cw.indic) return rest;                      // Indic scripts agglutinate: மயக்கம்லாம், चक्करों
    if (cue.length >= 5) return rest;                      // "fever" -> "feverish", "thalai" -> "thalaiyila"
    if (cue.length >= 3 && (folded ? SHORT_SUFFIX : SHORT_SUFFIX_EN).has(rest)) return rest;
    return null;
  }
  // Dravidian stem alternation: நெஞ்சு -> நெஞ்சில, மயக்கம் -> மயக்கமா, ನೋವು -> ನೋವಿಲ್ಲ (never into a dead consonant: வாயு is not வாய்)
  const d = cw.dstem;
  if (d && tok.startsWith(d)) {
    const next = tok.charAt(d.length);
    if (MARK.test(next) && !VIRAMA.test(next)) return tok.slice(d.length);
  }
  const u = cw.ustem;
  if (u && tok.startsWith(u) && U_ELISION_REST.has(tok.slice(u.length))) return tok.slice(u.length);
  return null;
}
const SHORT_SUFFIX_EN = new Set(['s', 'es', 'ed', 'ing', 'y', 'ly', 'ness', 'ful', 'ish']);

interface Tok { w: string; f: string; start: number; end: number; split: boolean; chunk: number; sent?: number; na?: boolean }   // w normalised, f folded; sent: sentence (. ! ।); na: a "na X, na Y" negator
interface Match { id: string; start: number; end: number; rest: string; cueToks: number; chars: number; neg: boolean; skipped: number[] }   // skipped: chunk indices of words stepped over inside the cue

/** Try one cue at token i (indices into one chunk). Up to 3 skippable words may sit between consecutive cue words ("seene mein bahut hi zyada dard"). */
function tryCue(cue: Cue, toks: Tok[], i: number): Match | null {
  let j = i;
  let rest = '';
  const skipped: number[] = [];
  for (let k = 0; k < cue.toks.length; k++) {
    let skips = 0;
    for (;;) {
      if (j >= toks.length) return null;
      const r = wordMatch(cue.toks[k], cue.folded ? toks[j].f : toks[j].w, cue.folded);
      if (r !== null) { rest = r; break; }
      if (k === 0 || skips >= 3 || !SKIPPABLE.has(toks[j].f) || toks[j].na) return null;
      skipped.push(j); skips++; j++;
    }
    j++;
  }
  return { id: cue.id, start: i, end: j - 1, rest, cueToks: cue.toks.length, chars: cue.chars, neg: cue.neg, skipped };
}

const phraseLenAt = (toks: Tok[], i: number, ps: string[][], prefixLast = false) => {
  for (const p of ps) if (p.every((w, k) => {
    const t = toks[i + k]?.f;
    return t !== undefined && (t === w || (prefixLast && k === p.length - 1 && w.length >= 4 && t.startsWith(w)));   // "illainga", "nahin"
  })) return p.length;
  return 0;
};

const NEG_CACHE = new Map<string, string[][]>();
function afterNegators(lang?: Lang): string[][] {
  const hit = NEG_CACHE.get(lang ?? '');
  if (hit) return hit;
  const v = computeAfterNegators(lang);
  NEG_CACHE.set(lang ?? '', v);
  return v;
}
function computeAfterNegators(lang?: Lang): string[][] {
  // native-script negators are unambiguous; romanised Bengali "na" only when the hint is bn (it is a Hindi tag: "dard hai na")
  return [...(Object.entries(NEG_AFTER) as [Lang, string[][]][]).flatMap(([l, ps]) => ps.filter((p) => INDIC.test(p.join(' ')) || l !== 'bn' || lang === 'bn')), ...phrases(['not today'])];
}
const negEnd = (w: string, lang?: Lang) => NEG_END_ANY.test(w) || (lang === 'ta' && NEG_END_TA_LATIN.test(w));

// ---------------------------------------------------------------- context rules (step 4)
// notBefore: a context word right before one of these (a linker may sit between) does not count: "blood sugar", "khoon ki jaanch", "right side tooth"
// skip (a context word in another chunk does not count when): 'pain' that chunk has its own pain ("kamzori hai, right side mein dard"); a Set that chunk names one of its words ("pal thekkum bodhu ratham, vaanthi maadhiri")
interface Ctx { base: string[]; to: string; mode: 'replace' | 'add'; window: number; byFirst: Map<string, string[][]>; negatable: boolean; notBefore?: string[]; skip?: 'pain' | Set<string> }
const ctx = (base: string[], to: string, mode: Ctx['mode'], window: number, negatable: boolean, ws: string[], notBefore?: string[], skip?: Ctx['skip']): Ctx => {
  const byFirst = new Map<string, string[][]>();
  for (const p of phrases(ws)) { const k = p[0][0]; if (!byFirst.has(k)) byFirst.set(k, []); byFirst.get(k)!.push(p); }
  return { base, to, mode, window, negatable, byFirst, notBefore: notBefore && [...words(notBefore)], skip };
};
const LINK = words(['ki', 'ka', 'ke', 'की', 'का', 'के', 'oda', 'ku', 'la', 'le', 'il', 'of']);
const PAIN_W = /^(?:dard|दर्द|pain|hurt|ache|aching|vali|வலி)/;
/** Where a blood word comes from when its own clause says so: gums, nose, piles, urine, a cut. */
const BLOOD_SOURCE = words(['pal', 'pallu', 'பல்', 'பல்லு', 'gum', 'gums', 'eru', 'masoode', 'masoodon', 'masude', 'masudon', 'मसूड़े', 'मसूड़ों', 'mookku', 'mooku', 'mookula', 'mookkula', 'மூக்கு', 'மூக்குல',
  'naak', 'नाक', 'nose', 'piles', 'moolam', 'மூலம்', 'urine', 'siruneer', 'சிறுநீர்', 'peshab', 'पेशाब', 'cut', 'wound', 'kaayam', 'காயம்', 'chot', 'चोट']);
const stopAt = (c: Ctx, flat: Tok[], j: number): boolean => {   // j: the token after the context word; never across punctuation ("vomited blood, sugar 300")
  if (!c.notBefore || !flat[j] || flat[j].chunk !== flat[j - 1].chunk) return false;
  if (LINK.has(flat[j].f) && flat[j + 1]?.chunk === flat[j].chunk) j++;
  const f = flat[j].f;
  return c.notBefore.some((w) => f === w || ((w.length >= 4 || INDIC.test(w)) && f.startsWith(w)));
};
const BLOOD_STOP = ['sugar', 'sugars', 'test', 'tests', 'pressure', 'report', 'check', 'checkup', 'jaanch', 'janch', 'जांच', 'parisodhanai', 'parisothanai', 'sodhanai', 'sothanai',
  'பரிசோதனை', 'சோதனை', 'சுகர்', 'சர்க்கரை', 'sakkarai', 'sarkarai', 'शुगर', 'टेस्ट', 'டெஸ்ட்', 'रिपोर्ट', 'प्रेशर',
  // anaemia ("khoon ki kami", "ratha sogai"), donation, blood group/bank, the "khoon pasina ek karna" idiom: not blood in the vomit
  'kami', 'kammi', 'kamee', 'कमी', 'sogai', 'சோகை', 'donation', 'donate', 'donated', 'donating', 'camp', 'group', 'bank', 'pasina', 'paseena', 'पसीना'];
const NON_LIMB = ['paarunga', 'paaru', 'paarungo', 'tummy', 'stomach', 'abdomen', 'belly', 'back', 'kamar', 'कमर', 'pet', 'पेट', 'vayiru', 'வயிறு', 'muthugu', 'முதுகு', 'waist', 'chest', 'seena', 'seene', 'सीने', 'tooth', 'teeth', 'dant', 'daant', 'daat', 'ghutna', 'ghutne', 'ghutno', 'ghutnon', 'knee', 'knees', 'kaan', 'ear', 'ears', 'eye', 'eyes', 'aankh', 'aankhon', 'aankhen', 'aankhein',
  'pallu', 'pal', 'kann', 'kannu', 'kaadhu', 'kadhu', 'mutti', 'muzhangal', 'दांत', 'घुटन', 'घुटने', 'घुटना', 'कान', 'आंख', 'பல்', 'கண்', 'காது', 'முட்டி', 'முழங்கால்'];
const SIDE = ['ek haath', 'ek hath', 'ek pair', 'एक हाथ', 'एक पैर', 'oru kai', 'oru kaal', 'ஒரு கை', 'ஒரு கால்', 'one hand', 'one arm', 'one leg', 'right side', 'left side', 'one side', 'ek taraf', 'ek side', 'daayi taraf', 'baayi taraf', 'dayan', 'bayan', 'dahina', 'oru pakkam', 'oru pakkamaa', 'idadhu pakkam', 'valadhu pakkam',
  'right hand', 'left hand', 'right leg', 'left leg', 'right arm', 'left arm', 'एक तरफ', 'baaya', 'baaye', 'baayi', 'daaya', 'daaye', 'daayi',
  'दाएं', 'बाएं', 'दायें', 'बायें', 'दाहिने', 'daayen', 'dayen', 'baayen', 'bayen', 'आधे शरीर', 'आधा शरीर', 'aadhe sharir', 'aadha sharir', 'एक साइड',
  'இடது', 'வலது', 'idathu', 'idadhu', 'edathu', 'valathu', 'valadhu', 'दायां', 'बायां', 'दाहिना', 'दाईं तरफ', 'बाईं तरफ', 'ஒரு பக்கம்', 'இடது பக்கம்', 'வலது பக்கம்', 'ডান দিক', 'বাঁ দিক', 'এক দিক',
  'కుడి వైపు', 'ఎడమ వైపు', 'ఒక వైపు', 'ಬಲ ಭಾಗ', 'ಎಡ ಭಾಗ', 'ಒಂದು ಕಡೆ', 'उजवी बाजू', 'डावी बाजू', 'एका बाजूला'];
const CONTEXT: Ctx[] = [
  ctx(['breathless'], 'breathless_rest', 'replace', 8, false, ['sitting', 'sit', 'lying', 'lie down', 'at rest', 'resting', 'quietly', 'summa', 'ukkaar', 'ukkandh', 'padutha', 'paduth', 'padukkum',
    'aaram', 'baithe', 'baith', 'lete', 'letne', 'letate', 'letat', 'सुम्मा', 'சும்மா', 'உட்கார', 'படுத்த', 'படுக்கும்', 'आराम', 'बैठे', 'लेट', 'শুয়ে', 'বসে', 'పడుకుంటే', 'కూర్చున్నా', 'ಮಲಗಿದ', 'ಕುಳಿತ', 'झोपल्यावर', 'बसल्या']),
  ctx(['headache'], 'severe_headache', 'replace', 8, false, ['unbearable', 'worst', 'terrible', 'severe', 'excruciating', 'splitting', 'very badly', 'very bad', 'cant bear', 'cannot bear', 'cant tolerate',
    'thaanga mudiyala', 'thaanga mudiyadhu', 'payangara', 'bayangara', 'vedikkudhu', 'தாங்க முடியல', 'தாங்க முடியாத', 'பயங்கர', 'வெடிக்கு',
    'bahut tez', 'bahut tej', 'bahut zyada', 'bahut jyada', 'bahut zor', 'bahut jor', 'sahan', 'bardaasht', 'बहुत तेज़', 'बहुत ज़्यादा', 'बहुत ज़ोर',
    'bardasht', 'asahniya', 'asahneeya', 'bhayankar', 'phat raha', 'phat rahi', 'बर्दाश्त', 'असहनीय', 'भयंकर', 'फट रहा', 'sehan', 'hathod', 'हथौड़', 'vinvinnu', 'therikk', 'தெறிக்',
    'সহ্য', 'অসহ্য', 'প্রচণ্ড', 'భరించ', 'తీవ్ర', 'విపరీత', 'ತಡ್ಕೊಳ್ಳ', 'ತಡೆಯ', 'ತೀವ್ರ', 'सहन', 'असह्य',
    'thaangala', 'thaangalai', 'thaangamudiyala', 'thaangamudiyadhu', 'தாங்கல', 'porukka mudiyala', 'porukkala', 'பொறுக்க முடியல', 'பொறுக்கல', 'uyir pogudhu', 'uyire pogudhu', 'உயிர் போகுது',
    'pilakk', 'பிளக்க', 'pagal ho', 'pagal kar', 'पागल हो', 'sabse bura', 'सबसे बुरा']),
  ctx(['vomiting'], 'vomit_blood', 'replace', 8, true, ['blood', 'ratham', 'raththam', 'rattham', 'iratham', 'irattham', 'khoon', 'khun', 'ratha', 'rattha', 'raththa', 'iratha', 'irattha', 'ரத்த', 'ரத்தம்', 'இரத்த', 'खून', 'রক্ত', 'రక్తం', 'ರಕ್ತ', 'रक्त',
    'coffee', 'black vomit', 'kaali ulti', 'kali ulti', 'काली उल्टी', 'karuppa vaanthi', 'karuppa vaandhi', 'karuppu vaanthi', 'karuppu vaandhi', 'கருப்பு வாந்தி', 'கருப்பா வாந்தி',
    'kaapi colour', 'kaapi color', 'kaapi kalar', 'kaapi maadhiri', 'kapi colour', 'காப்பி கலர்', 'காபி கலர்', 'காப்பி மாதிரி', 'காபி மாதிரி'], BLOOD_STOP, BLOOD_SOURCE),   // coffee-ground / black vomit is digested blood
  ctx(['cough'], 'cough_blood', 'replace', 8, true, ['blood', 'ratham', 'raththam', 'iratham', 'irattham', 'ratha', 'rattha', 'raththa', 'iratha', 'irattha', 'khoon', 'khun', 'ரத்தம்', 'இரத்த', 'खून', 'রক্ত', 'రక్తం', 'ರಕ್ತ', 'रक्त'], BLOOD_STOP, BLOOD_SOURCE),
  // "chakkar aaya aur gir gaye", "thala suthi vizhundhuttaanga": giddy, then fell, is a faint ("gira nahi" denies it)
  ctx(['dizziness'], 'fainting', 'add', 5, true, ['gir', 'गिर', 'vizhu', 'விழு', 'পড়ে', 'పడ్డ', 'ಬಿದ್ದ', 'पडल']),   // not "fell": folded it prefixes "felt"; extraHits pairs dizziness with a fall hit
  ctx(['fainting'], 'fall', 'add', 5, false, ['gir', 'गिर', 'fell', 'vizhundh', 'விழுந்த', 'পড়ে', 'పడ్డ', 'ಬಿದ್ದ', 'पडल']),
  ctx(['chest_pain'], 'arm_jaw_pain', 'add', 10, false, ['jaw', 'left arm', 'left hand', 'left shoulder', 'to my arm', 'to the arm', 'into the arm', 'jabda', 'jabde', 'jabdon', 'baaye haath', 'baayein haath', 'baaye hath', 'baayi baanh',
    'thaadai', 'thadai', 'idadhu kai', 'left kai', 'தாடை', 'இடது கை', 'जबड़', 'बाएं हाथ', 'बाएँ हाथ', 'बायें हाथ', 'बांह', 'চোয়াল', 'বাঁ হাত', 'దవడ', 'ఎడమ చేయి', 'ದವಡೆ', 'ಎಡಗೈ', 'जबडा', 'डावा हात',
    // "baayen haath tak", "kandhe aur baazu tak", "idathu thol vali", "pallu kooda valikkudhu", "kai varaikkum"
    'baayen haath', 'bayen haath', 'baayan haath', 'baen haath', 'baayein haath', 'kandhe', 'kandha', 'kandhon', 'कंधे', 'कंधा', 'baazu tak', 'baazu mein', 'bazu tak', 'bazu mein', 'बाजू',
    'thol vali', 'idathu thol', 'idadhu thol', 'தோள்', 'pallu', 'பல்லு', 'kai varaikkum', 'kai varaikum', 'kai varai', 'கை வரைக்கும்', 'jabde tak',
    'baayi baah', 'baayen baah', 'baaye baah', 'baah tak', 'baanh tak', 'baah mein', 'बांह तक']),
  ctx(['numbness_feet', 'weakness'], 'one_side_weakness', 'replace', 6, false, SIDE, NON_LIMB, 'pain'),
  ctx(['numbness_feet'], 'burning_feet', 'add', 6, false, ['burning', 'jalan', 'erichal', 'जलन', 'எரிச்சல்', 'জ্বালা', 'మంట', 'ಉರಿ', 'जळजळ']),
];
/** A more specific id replaces its general one when both are present ("headache ... worst headache"). */
const SUBSUMES: Record<string, string> = { severe_headache: 'headache', breathless_rest: 'breathless', vomit_blood: 'vomiting', cough_blood: 'cough' };

interface Hit { id: string; negated: boolean; s: number; e: number; pos: number; inner?: number[] }   // s/e: flat token indices; inner: skipped words inside the span

/** All symptom mentions in text (any language/script mix), with negation; deduped by id (last mention wins). lang is a hint, never a filter. */
export function extractSymptoms(text: string, lang?: Lang): SymptomHit[] {
  if (!text) return [];
  const negAfter = afterNegators(lang);

  // 1. tokens, with punctuation chunks
  const flat: Tok[] = [];
  let chunk = 0, sent = 0;
  let last = 0;
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}'’‌‍]+/gu)) {
    if (flat.length && /[,.;:!?।॥|\n]/.test(text.slice(last, m.index))) chunk++;
    if (flat.length && /[.!।॥\n]/.test(text.slice(last, m.index))) sent++;
    last = m.index + m[0].length;
    for (const w of normalize(m[0]).split(' ').filter(Boolean)) {
      const f = fold(w);
      flat.push({ w, f, start: m.index, end: last, split: SPLITTERS.has(f) && !(w === 'aana' && lang === 'hi'), chunk, sent });
    }
  }
  const taken = new Array<boolean>(flat.length).fill(false);
  const inert = new Array<boolean>(flat.length).fill(false);
  for (let i = 0; i < flat.length; i++) { const n = phraseLenAt(flat, i, INERT); for (let k = 0; k < n; k++) inert[i + k] = true; }
  const blocked = (k: number) => taken[k] || inert[k];
  const nas = lang === 'bn' ? [] : flat.flatMap((t, i) => (NA_PAIR.has(t.w) ? [i] : []));
  if (nas.length >= 2 && (nas[0] === 0 || flat[nas[0] - 1].chunk !== flat[nas[0]].chunk || flat[nas[0] - 1].split)) for (const i of nas) flat[i].na = true;
  const hits: Hit[] = [];
  const echoes: { hit: Hit; chunk: number }[] = [];
  /** "I have chest pain. No." states it (the no is about something else); "asked if I have breathlessness" only quotes the question. */
  const stated = (h: Hit) => {
    const ws = flat.filter((t) => t.chunk === flat[h.s].chunk).map((t) => t.w);
    return ws.some((w) => ['have', 'has', 'hai', 'है', 'irukku', 'இருக்கு'].includes(w)) && !ws.some((w) => ['if', 'asked', 'about', 'you', 'kya', 'enna'].includes(w));
  };
  const hitChunks = new Set<number>();

  const chunks: { off: number; toks: Tok[] }[] = [];
  for (let i = 0; i < flat.length; i++) {
    if (!chunks.length || flat[i].chunk !== flat[i - 1].chunk) chunks.push({ off: i, toks: [] });
    chunks[chunks.length - 1].toks.push(flat[i]);
  }

  // "A or B": a negator may cross a symptom only when an "or" word is the token next to it on the scanning side
  // dir: the side we came from (+1 when scanning backwards, -1 forwards); multi-word symptoms ("chest pain") are skipped whole
  const orJoined = (k: number, dir: 1 | -1) => {
    let j = k + dir;
    while (j >= 0 && j < flat.length && taken[j]) j += dir;
    return j >= 0 && j < flat.length && OR_WORDS.has(flat[j].f);
  };

  // negation of the span [s, e] (flat indices, inside one chunk)
  const negationOf = (s: number, e: number, rest: string, ownNeg = false, id = ''): boolean => {
    if (s > 0 && flat[s - 1].na) return true;
    if (rest && !ownNeg && negEnd(flat[e].w, lang)) return true;
    const ch = flat[s].chunk;
    let affirmed = false;
    for (let k = e + 1, seen = 0; k < flat.length && flat[k].chunk === ch && seen < 4; k++) {
      if (flat[k].split || BREAKERS.has(flat[k].f)) break;
      if (taken[k]) { if (orJoined(k, -1)) continue; break; }   // another symptom sits between: the negator belongs to it (ASR rarely gives commas), unless "A or B nahi"
      const vl = phraseLenAt(flat, k, VARAVE);
      if (vl) { if (ownNeg || VARAVE_KEEP.has(id)) { k += vl - 1; continue; } return true; }
      if (inert[k]) continue;
      if (OTHER_CLAUSE.has(flat[k].f)) break;
      seen++;
      const endOfChunk = k + 1 >= flat.length || flat[k + 1].chunk !== ch;
      if (phraseLenAt(flat, k, negAfter, true) || (flat[k].w === 'nai' && (endOfChunk || NAI_NEXT.has(flat[k + 1].f)))) return !(k - 1 > e && QUANT.has(flat[k - 1].f));
      // "chest pain none", "fainting no": a closing none/no (a "no" with more after it belongs to what follows: "chest pain no sweating")
      if ((flat[k].w === 'none' && endOfChunk) || (['no', 'nope'].includes(flat[k].w) && k === flat.length - 1)) return true;
      if (flat[k].w.length > 4 && negEnd(flat[k].w, lang) && flat.slice(e + 1, k).every((t, x) => inert[e + 1 + x] || NEG_END_PASS.has(t.f) || SKIPPABLE.has(t.f) || REAFFIRM.has(t.f))) return true;
      if (phraseLenAt(flat, k, AFFIRMERS)) { affirmed = true; break; }
    }
    if (affirmed) return false;
    for (let k = s - 1, seen = 0; k >= 0 && flat[k].chunk === ch && seen < 4; k--) {
      if (flat[k].split || BREAKERS.has(flat[k].f)) break;
      if (taken[k]) { if (orJoined(k, 1)) continue; break; }   // same rule backwards: "no headache sweating" denies only the headache; "no headache or dizziness" denies both
      if (inert[k]) continue;
      seen++;
      if (flat[k].w === 'never' && comparedNever(flat, e)) return false;
      if (BEFORE.has(flat[k].w)) return !(flat[k + 1]?.w === 'much' || (['so', 'that', 'too'].includes(flat[k + 1]?.w) && flat[k + 2]?.w === 'much'));
      if (flat[k].w === 'free' && flat[k + 1]?.w === 'of') return true;   // "free of chest pain now"
      if (flat[k].w === 'i' && flat[k - 1]?.w === 'think' && ['dont', 'didnt'].includes(flat[k - 2]?.w ?? '')) return true;   // "I don't think I have chest pain"
      if ((flat[k].w === 'get' || flat[k].w === 'gets') && GET_AFTER.has(flat[k - 1]?.w ?? '') && !['can', 'could'].includes(flat[k - 2]?.w ?? '')) continue;
      // only filler may sit between a before-negator and its symptom: "didnt sleep because of chest pain", "no i have chest pain" keep it present
      if (!SKIPPABLE.has(flat[k].f) && !NEG_GAP.has(flat[k].w) && !OR_WORDS.has(flat[k].f)) break;
    }
    return false;
  };

  for (const { off, toks } of chunks) {
    // 2. candidates; longest match wins: most words spanned, then most cue words, then longest cue
    const cands: Match[] = [];
    for (let i = 0; i < toks.length; i++) {
      const a = INDEX.get(key2(toks[i].w)) ?? [];
      const b = toks[i].f === toks[i].w ? [] : INDEX.get(key2(toks[i].f)) ?? [];
      const pool = b.length ? new Set([...a, ...b]) : a;
      for (const cue of pool) { const m = tryCue(cue, toks, i); if (m) cands.push(m); }
    }
    cands.sort((a, b) => (b.end - b.start) - (a.end - a.start) || b.cueToks - a.cueToks || b.chars - a.chars || a.start - b.start);
    const chosen: Match[] = [];
    for (const c of cands) {
      let free = true;
      for (let k = c.start; k <= c.end; k++) if (taken[off + k]) { free = false; break; }
      if (!free) continue;
      for (let k = c.start; k <= c.end; k++) taken[off + k] = true;
      chosen.push(c);
    }
    // 3. negation, scoped to the clause
    for (const m of chosen) {
      const span = toks.slice(m.start, m.end + 1);
      if (m.id === 'seizure') {
        const near = toks.slice(Math.max(0, m.start - 2), m.end + 3);
        if (span.some((t) => FIT.has(t.f)) && near.some((t) => COUGH.test(t.w) || COUGH.test(t.f))) continue;
        const p1 = toks[m.start - 1], p2 = toks[m.start - 2];
        if (span.some((t) => DAURA.test(t.w)) && p1 && p2 && KA.has(p1.w) && (COUGH.test(p2.w) || COUGH.test(p2.f))) continue;
        if (span.some((t) => JHATKE.test(t.w)) && near.some((t) => HICCUP.test(t.w) || HICCUP.test(t.f))) continue;
        if (span.some((t) => JHATKE.test(t.w)) && near.some((t) => SHOOTING.test(t.w) || SHOOTING.test(t.f))) continue;
      }
      const nx = flat[off + m.end + 1];
      const lossDenied = m.id === 'unconscious' && (m.neg || span.some((t) => HI_NEG.has(t.f))) && !!nx && nx.chunk === flat[off + m.end].chunk && LOSS_DENIED.has(nx.f);
      hits.push({ id: m.id, negated: lossDenied || negationOf(off + m.start, off + m.end, m.rest, m.neg, m.id), s: off + m.start, e: off + m.end, pos: flat[off + m.start].start, inner: m.skipped.map((k) => off + k) });
    }
    // a chunk that only says "now gone" / "ab nahi" negates the previous chunk's last symptom; "ab ho raha hai" un-negates it
    if (!chosen.length && hits.length) {
      const rest = toks.filter((t) => !TAIL_FILLER.has(t.f));
      const prev = hits[hits.length - 1];
      const adjacent = flat[prev.s].chunk === toks[0].chunk - 1;
      const reaffirm = toks.length <= 5 && toks.some((t) => NOW_WORDS.has(t.f)) && toks.every((t) => NOW_WORDS.has(t.f) || REAFFIRM.has(t.f)) && toks.some((t) => REAFFIRM.has(t.f));
      if (adjacent && prev.negated && reaffirm) prev.negated = false;
      else if (rest.length && rest.length <= 3 && phraseLenAt(rest, 0, negAfter, true) === rest.length && adjacent) prev.negated = true;
      else if (adjacent && rest.length && phraseLenAt(rest, 0, ECHO_NO) === rest.length && !stated(prev)) echoes.push({ hit: prev, chunk: toks[0].chunk });
    }
    if (chosen.length) hitChunks.add(toks[0].chunk);
  }
  // an English echo "no" denies only when the answer ends there or goes on to the next symptom ("chest pain? no. fainting? no")
  const lastChunk = flat.length ? flat[flat.length - 1].chunk : 0;
  for (const x of echoes) if (x.chunk === lastChunk || hitChunks.has(x.chunk + 1)) x.hit.negated = true;
  /** The chunk after chunk ch is a bare denial: "blood? no." */
  const deniedNext = (ch: number) => {
    const next = flat.filter((t) => t.chunk === ch + 1 && !TAIL_FILLER.has(t.f));
    return next.length > 0 && next.length <= 3 && (phraseLenAt(next, 0, ECHO_NO) === next.length || phraseLenAt(next, 0, negAfter, true) === next.length);
  };

  // 3b. hits read from the words around a clause (before the context rules, so "seene se ... baayen haath" still reaches arm_jaw_pain)
  const hitAt = (i: number) => hits.some((h) => i >= h.s && i <= h.e);
  const chunkIdx = (ch: number) => flat.flatMap((t, i) => (t.chunk === ch ? [i] : []));
  // "dard kam nahi ho raha seene ka", "baayen haath mein dard ja raha hai seene se": a chest word with a free pain word in its clause
  for (const ch of new Set(flat.map((t) => t.chunk))) {
    if (hits.some((h) => h.id === 'chest_pain' && flat[h.s].chunk === ch)) continue;
    const idx = chunkIdx(ch);
    for (const c of idx) {
      if (taken[c] || !(CHEST_N.test(flat[c].w) || CHEST_N.test(flat[c].f))) continue;
      const pain = ['se', 'से'].includes(flat[c + 1]?.w ?? '') ? idx.find((j) => PAIN_W.test(flat[j].w)) : idx.find((j) => !taken[j] && /^(?:dard|दर्द)$/.test(flat[j].w) && Math.abs(j - c) <= 5);
      if (pain === undefined) continue;
      hits.push({ id: 'chest_pain', negated: negationOf(pain, pain, ''), s: c, e: c, pos: flat[c].start });
      break;
    }
  }
  // "ulti mein laal laal aaya", "vaanthi sivappa vandhuchu": a red vomit in the same clause (not red eyes or a rash)
  for (const h of hits) {
    if (h.id !== 'vomiting' || h.negated || flat.some((t) => has(t, RED_FOOD))) continue;   // "chukandar khaya tha, ulti laal thi": the food is red (blood words still count, below)
    const r = chunkIdx(flat[h.s].chunk).find((i) => has(flat[i], RED) && !hitAt(i) && ![i - 1, i + 1].some((j) => flat[j]?.chunk === flat[i].chunk && has(flat[j], EYE_SKIN)));
    if (r !== undefined && !negationOf(r, r, '')) h.id = 'vomit_blood';
  }

  // 3c. "chest pain, sweating? none of these", "nenju vali, vervai - adhellam onnum illa": one closing collective denial denies the list before it
  collectiveDenial(flat, hits);

  // 4. context rules
  const findCtx = (c: Ctx, h: Hit): { s: number; e: number } | null => {
    for (let i = Math.max(0, h.s - c.window); i <= Math.min(flat.length - 1, h.e + c.window); i++) {
      if (i >= h.s && i <= h.e && !h.inner?.includes(i)) continue;   // a word stepped over inside the cue still counts: "thalai bayangarama valikkudhu"
      if (c.skip && flat[i].chunk !== flat[h.s].chunk) {
        const own = flat.filter((t) => t.chunk === flat[i].chunk);
        if (c.skip === 'pain' ? own.some((t) => PAIN_W.test(t.w)) : own.some((t) => has(t, c.skip as Set<string>))) continue;
      }
      const n = (c.byFirst.get(flat[i].f[0]) ?? []).reduce((best, p) => (p.every((w, k) => { const t = flat[i + k]?.f; return t !== undefined && (t === w || (k === p.length - 1 && w.length >= 3 && t.startsWith(w))); }) ? Math.max(best, p.length) : best), 0);
      if (n && !stopAt(c, flat, i + n) && !(c.to === 'severe_headache' && notIntense(flat, i))) return { s: i, e: i + n - 1 };
    }
    return null;
  };
  for (const c of CONTEXT) for (const h of [...hits]) {
    if (!c.base.includes(h.id) || h.negated) continue;
    const at = findCtx(c, h);
    if (!at) continue;
    const ctxNeg = c.negatable && (negationOf(at.s, at.e, '') || (at.e + 1 >= flat.length || flat[at.e + 1].chunk !== flat[at.e].chunk ? deniedNext(flat[at.e].chunk) : false));
    if (c.mode === 'add') hits.push({ id: c.to, negated: ctxNeg, s: at.s, e: at.e, pos: flat[at.s].start });
    else if (ctxNeg) hits.push({ id: c.to, negated: true, s: at.s, e: at.e, pos: flat[at.s].start });
    else h.id = c.to;
  }

  // 4b. whose symptom, when, and is it a report at all (words around a hit decide)
  const fate = new Map<Hit, string | null>();   // null: drop the hit; a string: its new id
  for (const h of hits) { const f = judge(flat, h); if (f !== undefined) fate.set(h, f); }
  for (const [h, f] of fate) if (f === null) hits.splice(hits.indexOf(h), 1); else { h.id = f; if (f === 'severe_headache') h.negated = false; }
  // one-side weakness with a cause she names ("since knee replacement", "slept on my arm"): check today, unless sudden or with another stroke sign;
  // a numb arm from the BP cuff is plain numbness
  const allIdx = flat.map((_, i) => i);
  if (!flat.some((t) => has(t, SUDDEN)) && !phraseAt(flat, allIdx, WHOLE_SIDE) && !hits.some((x) => !x.negated && (x.id === 'face_droop' || x.id === 'slurred_speech'))) {
    const cuff = phraseAt(flat, allIdx, CUFF), local = phraseAt(flat, allIdx, LOCAL_CAUSE);
    for (const x of hits) if (x.id === 'one_side_weakness' && (cuff || local)) x.id = cuff ? 'numbness_feet' : 'one_side_weakness_local';
  }
  hits.push(...extraHits(flat, hits));

  // 5. dedupe by id, last mention wins (keeping its position); specific ids absorb their general one
  hits.sort((a, b) => a.pos - b.pos);
  const out = new Map<string, SymptomHit>();
  for (const h of hits) {
    const d = DEF.get(h.id)!;
    out.delete(h.id);
    out.set(h.id, { id: h.id, en: d.en, family: d.family as Family, span: text.slice(flat[h.s].start, flat[h.e].end), negated: h.negated, source: 'rules' });
  }
  for (const [spec, gen] of Object.entries(SUBSUMES)) if (out.get(spec)?.negated === false && out.get(gen)?.negated === false) out.delete(gen);
  return [...out.values()];
}

// ---------------------------------------------------------------- step 4b: who, when, whether
const W = (xs: string[]) => words(xs);
/** Another person named before the symptom in its clause: "padosi ko daura pada", "my neighbour fainted". A bare name is the patient. */
const OTHER = W(['neighbour', 'neighbor', 'neighbours', 'neighbors', 'padosi', 'padosan', 'पड़ोसी', 'पड़ोसन', 'pakkathu', 'பக்கத்து', 'friend', 'friends', 'dost', 'दोस्त',
  'heroine', 'hero', 'actor', 'oruthar', 'ஒருத்தர்', 'हीरोइन', 'colleague', 'colleagues', 'cousin', 'cousins', 'oruvar', 'oruvaru', 'ஒருவர்']);
/** Another person named by where they are: "the lady next door", "bagal wale uncle", "ethir veettu paati", "the man in the next bed". */
const OTHER_P = phrases(['next door', 'next bed', 'bagal wale', 'bagal wali', 'bagal vale', 'बगल वाले', 'बगल वाली', 'saamne wale', 'saamne wali', 'samne wale', 'samne wali', 'सामने वाले', 'सामने वाली',
  'ethir veettu', 'ethir veetu', 'எதிர் வீட்டு']);
/** "someone fainted in the queue": only as the subject right before the cue ("someone help, papa fainted" is the patient). */
const SOMEONE = W(['someone', 'somebody']);
/** A relative's death: "my father died of heart attack", "amma stroke la iranthaanga" (not "nearly died", not "dying"). */
const DEATH = W(['died', 'death', 'maut', 'मौत', 'guzar', 'गुज़र', 'iranthaanga', 'irandhaanga', 'iranthutaaru', 'irandhutaaru', 'iranthaar', 'irandhaar', 'iranthutaanga', 'இறந்தாங்க', 'இறந்துட்டாரு', 'thavari', 'தவறி']);
const ALMOST = W(['nearly', 'almost', 'about']);
/** "heart attack la poitaaru": with a heart attack, "went" is "passed away". */
const WENT = W(['poitaaru', 'poitaanga', 'poyittaaru', 'poyittaanga', 'poyitaaru', 'போயிட்டாரு', 'போயிட்டாங்க']);
/** The patient speaking about themself: "my neighbour said I fainted" stays the patient's. */
const FIRST = W(['i', 'me', 'myself', 'mujhe', 'mujhko', 'main', 'mai', 'mera', 'meri', 'naan', 'enakku', 'enaku', 'मुझे', 'मैं', 'मेरा', 'मेरी', 'நான்', 'எனக்கு',
  // the other person is telling us about the patient: "padosi ne bataya papa behosh hain"
  'said', 'says', 'told', 'tells', 'bataya', 'kaha', 'bola', 'boli', 'sonnanga', 'sonnaar', 'called', 'saw', 'dekha', 'noticed', 'बताया', 'कहा', 'बोला', 'देखा']);
/** Reported advice and hypotheticals: "doctor ne bola seene mein dard ho to batana", "if I get chest pain what should I do". */
const REPORTED = W(['doctor', 'doctors', 'nurse', 'they', 'said', 'told', 'bola', 'bole', 'boli', 'kaha', 'kahaa', 'sonnanga', 'sonnaanga', 'sonnaga', 'sonnar', 'sonnaar',
  'டாக்டர்', 'சொன்னாங்க', 'डॉक्टर', 'बोला', 'कहा']);
const INSTR = phrases(['watch for', 'watch out for', 'look out for', 'be careful of', 'dhyan rakhna', 'dhyaan rakhna', 'ध्यान रखना', 'warning sign', 'warning', 'batana', 'bataana', 'bulana', 'bulaana', 'sollunga', 'call', '108', 'बताना', 'बुलाना', 'சொல்லுங்க']);
const COND_BEFORE = W(['if', 'agar', 'agr', 'अगर', 'suppose', 'supposing']);
const COND_BEFORE_P = phrases(['in case', 'what if']);
const COND_AFTER = W(['vandha', 'vandhaa', 'vantha', 'வந்தா', 'vandhaal', 'vanthaal', 'vandhal', 'vandhaalo', 'வந்தால்']);
const COND_AFTER_P = phrases(['ho jaaye to', 'ho jaye to', 'ho jaae to', 'aaye to', 'aaye toh', 'hua to', 'hua toh', 'ho jaaye toh', 'हो जाए तो', 'आए तो', 'हुआ तो']);
const QUESTION = W(['what', 'kya', 'kyaa', 'enna', 'என்ன', 'should', 'how', 'kaise', 'क्या', 'कैसे', 'pannanum', 'karun', 'karu', 'karein', 'karna', 'करूं', 'करें', 'करना', 'whom', 'who', 'kisko', 'kise']);
/** It happens, or is happening: "chalne par seene mein dard hota hai", "ho raha hai", "since morning". */
const REAL = W(['hota', 'hoti', 'hote', 'aata', 'aati', 'aate', 'varudhu', 'varuthu', 'varum', 'every', 'whenever', 'always', 'walk', 'walking', 'chalne', 'chalun', 'chalta',
  'chalti', 'stairs', 'seedhi', 'eating', 'khane', 'raha', 'rahi', 'rahe', 'irukku', 'now', 'ab', 'abhi', 'ippo', 'since', 'today', 'aaj', 'morning', 'subah', 'होता', 'होती', 'रहा', 'रही', 'अब', 'अभी', 'வருது', 'இருக்கு',
  'has', 'have', 'having', 'hai', 'hain', 'है', 'हैं']);
const REAL_PREFIX = /^(?:nadak|सीढ)/;
// an old stroke told as history: a years-ago anchor in the same clause ("5 saal pehle lakwa", "போன வருஷம் பக்கவாதம்"), never a hit in another clause
const STROKE_IDS = new Set(['one_side_weakness', 'face_droop', 'slurred_speech', 'stroke_suspected']);
/** Which history id a hit with a past anchor becomes (heart-attack hits only for chest_pain: plain chest-pain words never). */
const PAST_ID: Record<string, string> = { seizure: 'past_seizure', fainting: 'past_faint', unconscious: 'past_faint', chest_pain: 'past_mi' };
const HEART_ATTACK = /^(?:attack|attak|daura|दौर|அட்டாக்|अटैक)/;
const USED_TO = phrases(['used to', 'as a child', 'in childhood', 'bachpan', 'बचपन', 'chinna vayasula', 'சின்ன வயசுல']);
/** A fear or a near-miss governs a heart-attack word: "scared of heart attack", "heart attack ka dar", "nearly had a heart attack when ...". */
const FEAR = W(['scared', 'afraid', 'worried', 'worry', 'fear', 'dar', 'डर', 'bhay', 'भय', 'bayam', 'பயம்', 'khatra', 'खतरा', 'risk']);
/** It is happening (or happened) to her: these keep a "stroke" or "heart attack" hit whatever else the clause says. */
const EVENT = W(['having', 'had', 'got', 'gets', 'aaya', 'aayi', 'aaye', 'pada', 'padi', 'pade', 'vandhuchu', 'vanthuchu', 'vandhirukku', 'vandhuduchu', 'vandhudhu', 'showing', 'think', 'looks', 'seems',
  'hua', 'hui', 'came', 'started', 'आया', 'आई', 'पड़ा', 'हुआ', 'வந்துச்சு', 'வந்திருக்கு']);
const MED_W = W(['tablet', 'tablets', 'goli', 'goliyan', 'dawai', 'dawa', 'davai', 'dava', 'maathirai', 'mathirai', 'marundhu', 'marunthu', 'medicine', 'medicines', 'pill', 'pills', 'syrup',
  'गोली', 'दवा', 'दवाई', 'மாத்திரை', 'மருந்து']);
const MED_LINK = W(['ki', 'ka', 'ke', 'ku', 'kku', 'oda', 'की', 'का', 'के']);
const SPORT = W(['tennis', 'swimming', 'swim', 'backhand', 'forehand', 'golf', 'cricket', 'badminton', 'brush', 'pen', 'paint', 'painting', 'rowing', 'heat']);
const STROKE_GOV = W(['about', 'prevent', 'prevention', 'preventing', 'avoid', 'against']);
const OF_GOV = W(['sign', 'signs', 'symptom', 'symptoms', 'risk', 'chance', 'chances', 'scared', 'afraid', 'fear', 'died', 'prevention']);
// "stroke patient", "stroke ke mareez": someone else, named by the condition
const STROKE_NEXT = W(['prevention', 'patient', 'patients', 'mareez', 'marij', 'mariz', 'मरीज़', 'मरीज', 'noyali', 'நோயாளி', 'tablet', 'tablets', 'medicine', 'goli', 'dawai', 'maathirai', 'lakshan', 'लक्षण', 'dar', 'डर', 'khatra', 'खतरा', 'risk']);
const YEARS = W(['saal', 'sal', 'years', 'year', 'yrs', 'months', 'month', 'mahine', 'mahina', 'baras', 'varusham', 'varusam', 'varsham', 'varudam', 'maasam', 'வருஷம்', 'வருடம்', 'மாசம்', 'साल', 'महीने', 'बरस']);
const PAST = W(['pehle', 'pahle', 'ago', 'back', 'aachu', 'achu', 'munnaadi', 'munnadi', 'pichle', 'pichhle', 'pichla', 'last', 'pona', 'போன', 'ஆச்சு', 'முன்னாடி', 'पहले', 'पिछले', 'पिछला']);
const OLD = W(['old', 'purana', 'puraana', 'purani', 'पुराना', 'पुरानी', 'pazhaya', 'பழைய']);
const AFTER_STROKE = phrases(['after my stroke', 'after the stroke', 'after stroke', 'stroke ke baad', 'lakwa ke baad', 'paralysis ke baad', 'लकवा के बाद', 'स्ट्रोक के बाद']);
const RECUR = phrases(['phir se', 'fir se', 'firse', 'phirse', 'dobara', 'again', 'marubadiyum', 'marupadiyum', 'thirumba', 'திரும்ப', 'மறுபடியும்', 'फिर से', 'दोबारा',
  'more than before', 'pehle se zyada', 'पहले से ज़्यादा', 'today', 'aaj', 'आज', 'innaikku', 'இன்னைக்கு']);
// "I can't speak English", "can't talk on the phone, network is bad", "pesa mudiyala, avlo santhosham": not a speech deficit
const LANG_W = W(['english', 'hindi', 'tamil', 'telugu', 'kannada', 'bengali', 'bangla', 'marathi', 'malayalam', 'gujarati', 'urdu', 'punjabi', 'angrezi', 'angreji', 'inglish']);
const LINE_W = W(['network', 'signal', 'range', 'नेटवर्क']);
const HAPPY = W(['santhosham', 'sandhosham', 'சந்தோஷம்', 'happy', 'khushi', 'खुशी', 'aanandham']);
// "can't find the words to thank you", "shukriya ke liye shabd nahi mil rahe": thanks, not aphasia (unless a speech-trouble word is there)
const THANKS = W(['thank', 'thanks', 'describe', 'express', 'shukriya', 'shukriyaa', 'शुक्रिया', 'dhanyavaad', 'dhanyavad', 'धन्यवाद', 'nandri', 'நன்றி']);
const SPEECH_TROUBLE = W(['wrong', 'slurred', 'slurring', 'atak', 'ladkhada', 'kozharudhu', 'kuzharudhu', 'bolte', 'bolne', 'pesumbodhu', 'sudden', 'suddenly', 'achanak', 'अचानक']);
// "can't see why / the point / myself doing it": understand or imagine, not vision
const SEE_FIG = new Set(['why', 'how', 'what', 'myself', 'yourself', 'himself', 'herself', 'reason']);
// a named chronic eye cause ("because of cataract", "for months"): low vision, not a stroke, unless it came on suddenly or today
const CHRONIC_EYE = W(['cataract', 'cataracts', 'motiyabind', 'motiyabindu', 'मोतियाबिंद', 'glaucoma', 'kaalapani']);
const CHRONIC_DUR = phrases(['for months', 'for many months', 'for years', 'mahino se', 'mahinon se', 'mahine se', 'saalon se', 'salon se', 'महीनों से', 'सालों से', 'maasama', 'varushama', 'மாசமா', 'வருஷமா']);
const ACUTE_P = phrases(['today', 'since morning', 'aaj', 'आज', 'aaj subah', 'ippo thaan', 'ippothaan', 'innaikku', 'இன்னைக்கு', 'இப்போ தான்']);
// "paralysed with fear", "the strike paralysed the bank": not her body
const PARA_WITH = W(['fear', 'shock', 'worry', 'worries', 'tension', 'forms', 'form', 'paperwork', 'papers', 'anxiety', 'stress', 'grief']);
const PARA_THING = W(['traffic', 'strike', 'city', 'bank', 'system', 'office', 'rain', 'rains', 'flood', 'floods', 'market', 'country', 'town', 'government', 'work']);
const BODY_CTX = W(['stroke', 'lakwa', 'lakva', 'side', 'arm', 'arms', 'leg', 'legs', 'hand', 'hands', 'face', 'half', 'left', 'right', 'sudden', 'suddenly', 'body']);
// "troponin test for heart attack came negative", "ecosprin to prevent heart attack": a heart-attack word that is not a symptom today
const HA_TEST = W(['test', 'tests', 'ecg', 'ekg', 'troponin', 'echo', 'report', 'reports', 'checkup', 'टेस्ट', 'டெஸ்ட்', 'ரிப்போர்ட்']);
const HA_CLEAR = W(['negative', 'normal', 'theek', 'thik', 'clear', 'नेगेटिव', 'नॉर्मल', 'நார்மல்', 'நெகட்டிவ்']);
const HA_PREVENT = phrases(['prevent', 'prevention', 'preventing', 'to avoid', 'se bachne', 'se bachane', 'से बचने', 'से बचाने', 'varaama irukka', 'varama irukka', 'வராம இருக்க']);
const ZINDAGI = W(['zindagi', 'jindagi', 'zindgi', 'जिंदगी', 'life']);
// "can't see small letters without glasses": reading glasses, unless she says it came on suddenly or in one eye
const GLASSES = W(['glasses', 'specs', 'spectacles', 'kannadi', 'கண்ணாடி', 'chashma', 'chasma', 'chashme', 'चश्मा']);
const SUDDEN = W(['sudden', 'suddenly', 'achanak', 'अचानक', 'thideernu', 'thidirnu', 'திடீர்னு', 'double']);
const ONE_EYE = phrases(['one eye', 'ek aankh', 'oru kann', 'oru kannu', 'ஒரு கண்', 'ஒரு கண்ணு', 'एक आंख']);
// idioms: "passed out of college", "power blackout", "the roof collapsed", "light chali gayi"
const POWER = W(['power', 'light', 'lights', 'electricity', 'bijli', 'बिजली', 'current', 'karant', 'करंट', 'लाइट', 'windows', 'window', 'curtain', 'curtains', 'generator', 'inverter']);
const THING = W(['roof', 'tv', 'building', 'wall', 'house', 'bridge', 'chair', 'bed', 'tent', 'ceiling', 'shelf', 'market', 'tower', 'shed', 'stage', 'table', 'cot', 'tree']);
const GOING = W(['gayi', 'gaya', 'gai', 'gaye', 'गई', 'गया']);
// "confused about which tablet", "confused with these buttons": a device or the pill box, not delirium
const DEVICE = W(['tablet', 'tablets', 'pill', 'pills', 'medicine', 'medicines', 'app', 'apps', 'phone', 'button', 'buttons', 'mobile', 'screen', 'machine', 'meter', 'remote', 'tv', 'settings', 'form', 'dose', 'doses']);
const CALLS = W(['phone', 'call', 'calls', 'message', 'messages', 'whatsapp', 'texts', 'फोन']);
/** "when we call", "if I call her": the caller is us, not her phone. */
const CALLER = W(['we', 'i', 'you', 'they', 'when', 'if']);
/** A device or an office cannot be unconscious: "app is not responding", "no response from the hospital". */
const ORG = W(['app', 'apps', 'phone', 'mobile', 'tv', 'hospital', 'office', 'bank', 'machine', 'network', 'website', 'site', 'server', 'clinic', 'lab', 'doctor', 'company', 'computer', 'laptop', 'screen', 'remote']);
const NOT_NOW = W(['early', 'jaldi', 'easily', 'school', 'work', 'office', 'college', 'tuition', 'busy']);
/** "gala kharab hai, bol nahi pa raha", "new dentures": a throat or mouth cause, or busy, is not a speech deficit. */
const SPEECH_CAUSE = W(['throat', 'gala', 'gale', 'thonda', 'thondai', 'தொண்டை', 'गला', 'tooth', 'teeth', 'daant', 'dant', 'दांत', 'pallu', 'dentures', 'denture', 'extraction', 'ulcer', 'ulcers', 'busy', 'sore', 'cold', 'jukaam', 'zukaam', 'sali', 'சளி']);
/** "neenga pesuradhu puriyala", "aap jo bol rahe samajh nahi aa raha": she does not understand the app. */
const YOU = W(['neenga', 'nee', 'unga', 'ninga', 'aap', 'aapki', 'aapka', 'tum', 'tumhari', 'you', 'your', 'நீங்க', 'आप']);
const SCREEN = W(['tv', 'screen', 'display', 'television', 'monitor', 'mobile']);
const BROKEN = W(['broken', 'kharab', 'खराब', 'off', 'cracked']);
const EYE_W = W(['eye', 'eyes', 'aankh', 'aankhen', 'aankhon', 'आंख', 'kannu', 'kann', 'கண்', 'கண்ணு', 'vision']);
/** "confused about my appointment date", "dawai ko lekar confusion", "maathirai vishayathula kuzhappam": a thing she is unsure of, not delirium. */
// (not day / date / time: "confused, doesn't know which day it is" is disorientation)
const ABOUT_THING = W(['appointment', 'appointments', 'timing', 'timings', 'bill', 'bills', 'dose', 'doses', 'schedule', 'dawai', 'dawa', 'goli', 'maathirai', 'mathirai', 'marundhu', 'दवाई', 'गोली', 'மாத்திரை']);
const ABOUT_BEFORE = phrases(['ko lekar', 'vishayathula', 'vishayathil', 'vishayam', 'patthi', 'pathi', 'விஷயத்துல', 'को लेकर']);
const LOCAL_CAUSE = phrases(['replacement', 'fracture', 'operation', 'surgery', 'plaster', 'slept on', 'sleeping on', 'mobile chalane', 'phone chalane', 'typing', 'injury', 'sprain', 'chot', 'चोट',
  'injection', 'teeka', 'tika', 'टीका', 'oosi', 'ஊசி', 'cast']);
const CUFF = phrases(['cuff', 'bp patti', 'machine ki patti', 'patti se', 'पट्टी']);
const WHOLE_SIDE = phrases(['whole side', 'aadha sharir', 'aadhe sharir', 'आधा शरीर', 'आधे शरीर']);
const LIMB_BEFORE = /^(?:kaal|kal|kaalu|paadh|padh|kai|viral|leg|foot|feet|கால்|கை|பாத)/;
const URINE = W(['urine', 'peshab', 'pishab', 'peshaab', 'pesab', 'पेशाब', 'motion', 'stool', 'latrine', 'siruneer', 'சிறுநீர்']);
const ONE_SIDE = phrases(['oru pakkam', 'ஒரு பக்கம்', 'ek side', 'one side', 'ek taraf', 'idadhu', 'valadhu', 'idathu', 'valathu', 'இடது', 'வலது']);
const HEAT = W(['heat', 'sun', 'loo', 'lu', 'garmi', 'लू', 'गर्मी']);
const PAST_COPULA = new Set(['tha', 'thi', 'the', 'था', 'थी', 'थे']);
const YESTERDAY = W(['kal', 'yesterday', 'कल']);
// "aisa sir dard kabhi nahi hua", "ippadi thalai vali vandhadhe illa", "never had a headache like this": the worst-ever headache, not a denial
const HI_CMP = W(['aisa', 'aise', 'aisi', 'itna', 'itni', 'itne', 'pehle', 'ऐसा', 'ऐसे', 'इतना', 'इतनी', 'पहले']);
const KABHI = W(['kabhi', 'kabi', 'कभी']);
const TA_CMP = W(['ippadi', 'ivlo', 'ivvalavu', 'ivvalo', 'இப்படி', 'இவ்வளவு', 'இவ்ளோ']);
const VANDHADHE = /^(?:vandhadhe|vanthathe|vandhathe|vanthadhe|vandade|vantate|வந்ததே)/;
const EN_CMP = phrases(['like this', 'like that', 'such', 'this bad']);
// "gas in the chest, very heavy": a chest noun and a pressure word with gas is chest pain too (elders call cardiac pressure "gas")
const CHEST_N = /^(?:chest|seena|seene|sine|chhati|chati|nenj|सीन|सीने|छाती|நெஞ்ச)/;
const RED = W(['laal', 'lal', 'लाल', 'red', 'reddish', 'sivappa', 'sivappu', 'sivappaa', 'சிவப்பா', 'சிவப்பு']);
const RED_FOOD = W(['chukandar', 'chukander', 'चुकंदर', 'beetroot', 'beet', 'tamatar', 'टमाटर', 'tomato', 'tomatoes', 'thakkali', 'தக்காளி', 'rasam', 'ரசம்', 'rooh', 'afza', 'sharbat', 'शरबत',
  'paan', 'पान', 'vethalai', 'வெற்றிலை', 'syrup', 'jelly', 'jam']);
const EYE_SKIN = W(['eye', 'eyes', 'aankh', 'aankhen', 'aankhein', 'आंख', 'आंखें', 'kannu', 'kann', 'கண்', 'கண்ணு', 'skin', 'rash', 'spots', 'dane', 'chakatte']);
const PRESS = W(['heavy', 'heaviness', 'bhaari', 'bhari', 'bhaaripan', 'bharipan', 'भारीपन', 'baaram', 'bharam', 'bojh', 'dabav', 'dabaav', 'tight', 'tightness', 'jakdan', 'भारी', 'दबाव', 'बोझ', 'பாரம்', 'பாரமா', 'kanama']);

const has = (t: Tok, set: Set<string>) => set.has(t.f) || set.has(t.w);
/** "not that severe", "not the worst ever": a negated intensity word (the headache is there, but not severe). */
const notIntense = (flat: Tok[], i: number) => {
  let j = i - 1;
  if (['that', 'so', 'very', 'too', 'the'].includes(flat[j]?.w ?? '')) j--;
  return flat[j]?.w === 'not' && flat[j].chunk === flat[i].chunk;
};
const phraseAt = (flat: Tok[], idx: number[], ps: string[][]) => idx.some((i) => phraseLenAt(flat, i, ps) > 0);

/** What becomes of one hit: undefined keep, null drop, a string = its new id. */
function judge(flat: Tok[], h: Hit): string | null | undefined {
  const cl: number[] = [];
  for (let i = h.s; i >= 0 && flat[i].chunk === flat[h.s].chunk && (i === h.s || !flat[i + 1].split); i--) cl.unshift(i);
  for (let i = h.s + 1; i < flat.length && flat[i].chunk === flat[h.s].chunk && !flat[i].split; i++) cl.push(i);
  const before = cl.filter((i) => i < h.s), after = cl.filter((i) => i > h.e), all = flat.map((_, i) => i);
  const span = flat.slice(h.s, h.e + 1);
  const inCl = (set: Set<string>) => cl.some((i) => has(flat[i], set));
  const inAll = (set: Set<string>) => flat.some((t) => has(t, set));
  const event = inCl(EVENT) || cl.some((i) => (flat[i].w === 'aa' && /^ga/.test(flat[i + 1]?.w ?? '')) || (['has', 'have', 'is'].includes(flat[i].w) && ['signs', 'sign', 'symptoms'].includes(flat[i + 1]?.w ?? '')));
  const heartAttack = h.id === 'chest_pain' && span.some((t) => HEART_ATTACK.test(t.w) || HEART_ATTACK.test(t.f));
  // someone else's
  const o = [...before].reverse().find((i) => has(flat[i], OTHER) || phraseLenAt(flat, i, OTHER_P) > 0);
  if (o !== undefined && !flat.slice(o + 1, h.s).some((t) => has(t, FIRST))) return null;
  if (h.s > 0 && flat[h.s - 1].chunk === flat[h.s].chunk && has(flat[h.s - 1], SOMEONE)) return null;
  // a relative's death ("my father died of heart attack", "amma stroke la iranthaanga"), not "I almost died"
  const dead = cl.some((i) => (has(flat[i], DEATH) || (flat[i].w === 'passed' && flat[i + 1]?.w === 'away') || (heartAttack && i > h.e && has(flat[i], WENT))) && !(i > 0 && has(flat[i - 1], ALMOST)));
  if (dead) return null;
  // reported advice / a hypothetical question
  const real = cl.some((i) => has(flat[i], REAL) || REAL_PREFIX.test(flat[i].w));
  if (!real && before.some((i) => has(flat[i], REPORTED)) && phraseAt(flat, cl, INSTR)) return null;
  if (!real && before.some((i) => has(flat[i], COND_BEFORE)) && phraseAt(flat, cl, INSTR) && inCl(REPORTED)) return null;
  const cond = before.some((i) => has(flat[i], COND_BEFORE) || phraseLenAt(flat, i, COND_BEFORE_P) > 0)
    || (!!flat[h.e + 1] && (has(flat[h.e + 1], COND_AFTER) || phraseLenAt(flat, h.e + 1, COND_AFTER_P) > 0));
  // the question may follow in the next clause: "suppose I get chest pain at night, whom do I call"
  const nextCl = flat.filter((t) => t.chunk === flat[h.s].chunk + 1);
  if (cond && !real && (inCl(QUESTION) || nextCl.some((t) => has(t, QUESTION)))) return null;
  // history told as history: an old stroke, an old fit, a past heart attack, a faint months or years ago
  const pastId = STROKE_IDS.has(h.id) ? 'past_stroke' : h.id === 'chest_pain' && !heartAttack ? undefined : PAST_ID[h.id];
  if (pastId && !phraseAt(flat, all, RECUR) && !(pastId === 'past_stroke' && phraseAt(flat, cl, LOCAL_CAUSE))) {
    const sinceYear = cl.some((i) => ['since', 'in'].includes(flat[i].w) && /^(?:19|20)\d\d$/.test(flat[i + 1]?.w ?? ''));
    const yearsAgo = cl.some((i) => has(flat[i], YEARS) && ((i > 0 && has(flat[i - 1], PAST)) || (!!flat[i + 1] && has(flat[i + 1], PAST))));   // "5 saal pehle", "pichle saal", "years back"
    if (yearsAgo || (h.s > 0 && has(flat[h.s - 1], OLD)) || (pastId === 'past_stroke' && phraseAt(flat, cl, AFTER_STROKE)) || sinceYear || phraseAt(flat, cl, USED_TO)) return pastId;
  }
  if (heartAttack && ((inCl(HA_TEST) && inCl(HA_CLEAR)) || phraseAt(flat, cl, HA_PREVENT))) return null;
  // "scared of heart attack", "heart attack ka dar hai", "nearly had a heart attack when I saw the bill" (never plain chest-pain words)
  const nowHA = cl.some((i) => ['having', 'think', 'vandhirukku'].includes(flat[i].w)) || ['hai', 'है'].includes(flat[h.e + 1]?.w ?? '') || (flat[h.e + 1]?.w === 'ho' && /^rah/.test(flat[h.e + 2]?.w ?? ''));
  if (heartAttack && !nowHA) {
    const feared = before.slice(-3).some((i) => has(flat[i], FEAR)) || after.slice(0, 3).some((i) => has(flat[i], FEAR));
    const nearly = before.slice(-4).some((i) => has(flat[i], ALMOST)) && after.some((i) => flat[i].w === 'when');
    if (feared || nearly) return null;
  }
  switch (h.id) {
    case 'slurred_speech':
      if (after.slice(0, 3).some((i) => has(flat[i], LANG_W)) || ((inAll(LINE_W) || inAll(HAPPY)) && !inAll(SUDDEN))) return null;
      if (inAll(SPEECH_CAUSE) && !inAll(SUDDEN)) return null;
      if (inAll(THANKS) && !inAll(SPEECH_TROUBLE)) return null;
      if (before.slice(-2).some((i) => has(flat[i], YOU))) return null;
      break;
    case 'vision_loss': {
      if (flat[h.e].w === 'see' && (SEE_FIG.has(flat[h.e + 1]?.w ?? '') || (['the', 'a', 'any'].includes(flat[h.e + 1]?.w ?? '') && ['point', 'reason'].includes(flat[h.e + 2]?.w ?? '')))) return null;
      if ((inAll(CHRONIC_EYE) || phraseAt(flat, all, CHRONIC_DUR)) && !inAll(SUDDEN) && !phraseAt(flat, all, ACUTE_P)) return 'blurred_vision';
      if (inAll(GLASSES) && !inAll(SUDDEN) && !phraseAt(flat, all, ONE_EYE)) return null;
      const screen = inAll(SCREEN) && inAll(BROKEN);
      if ((screen || flat.some((t, i) => has(t, POWER) && !/^head/.test(flat[i + 1]?.w ?? ''))) && !inAll(SUDDEN) && !phraseAt(flat, all, ONE_EYE) && !inAll(EYE_W)) return null;
      break;
    }
    case 'fainting': {
      if (span.some((t) => t.w === 'passed') && ['of', 'from'].includes(flat[h.e + 1]?.w ?? '')) return null;
      // "power blackout", "there was a blackout, no light" (not "light headed", not "I had a blackout")
      const power = flat.some((t, i) => has(t, POWER) && !/^head/.test(flat[i + 1]?.w ?? ''));
      let q = h.s - 1;
      while (q >= 0 && ['had', 'a', 'have', 'just'].includes(flat[q].w)) q--;
      const person = q >= 0 && (has(flat[q], FIRST) || ['he', 'she', 'they', 'papa', 'amma', 'appa', 'mummy', 'mother', 'father'].includes(flat[q].w));
      if (span.some((t) => t.w === 'blackout' || t.w === 'blacked') && power && !person) return null;
      let p = h.s - 1;
      while (p >= 0 && ['the', 'has', 'had', 'is', 'was', 'just', 'suddenly'].includes(flat[p].w)) p--;
      if (span.some((t) => t.w === 'collapsed') && p >= 0 && has(flat[p], THING)) return null;
      break;
    }
    case 'one_side_weakness':
      if (span.length === 1 && /^paraly[sz]ed$/.test(span[0].w) && !inCl(BODY_CTX)
        && ((after.slice(0, 2).some((i) => ['with', 'by'].includes(flat[i].w)) && after.slice(0, 6).some((i) => has(flat[i], PARA_WITH))) || before.some((i) => has(flat[i], PARA_THING)))) return null;
      break;
    case 'chills':
      if (span.length === 1 && span[0].f === 'cali' && ((h.s > 0 && has(flat[h.s - 1], POWER)) || (!!flat[h.e + 1] && has(flat[h.e + 1], GOING)))) return null;
      break;
    case 'confusion': {
      const nx = flat[h.e + 1];
      if (nx && ['about', 'with', 'by', 'regarding', 'which', 'over'].includes(nx.w) && flat.slice(h.e + 2, h.e + 6).some((t) => has(t, DEVICE) || has(t, ABOUT_THING))) return null;
      if (before.slice(-4).some((i) => phraseLenAt(flat, i, ABOUT_BEFORE) > 0) && before.some((i) => has(flat[i], DEVICE) || has(flat[i], ABOUT_THING))) return null;
      break;
    }
    case 'vomiting':
      // "vaanthi varra maadhiri irukku", "ulti jaisa lag raha", "feels like vomiting": nausea
      if (flat.slice(h.e + 1, h.e + 3).some((t) => t.chunk === flat[h.e].chunk && /^(?:maadhiri|madhiri|mathiri|maathiri|மாதிரி|jaisa|jaisi|jaise|जैसा|जैसी)/.test(t.w))
        || (h.s > 0 && flat[h.s - 1].w === 'like' && /^feel/.test(flat[h.s - 2]?.w ?? ''))) return 'nausea';
      break;
    case 'unconscious': {
      // "not answering my calls" (not "not responding when we call")
      if (span.some((t) => /^(?:answer|respon)/.test(t.w)) && flat.slice(h.e + 1, h.e + 4).some((t, k) => t.chunk === flat[h.e].chunk && has(t, CALLS) && !has(flat[h.e + k] ?? t, CALLER))) return null;
      if (span.some((t) => /^(?:answer|respon)/.test(t.w)) && inAll(W(['busy']))) return null;
      // "app is not responding", "no response from the hospital"
      let d = h.s - 1;
      while (d >= 0 && ['the', 'my', 'is', 'was', 'ka', 'ki', 'ke', 'se', 'from', 'की', 'का', 'से'].includes(flat[d].w)) d--;
      if (d >= 0 && flat[d].chunk === flat[h.s].chunk && (has(flat[d], ORG) || has(flat[d], CALLS) || /^(?:messag|mesej)/.test(flat[d].w))) return null;
      if (span.some((t) => t.w === 'response') && flat[h.e + 1]?.w === 'from' && flat.slice(h.e + 2, h.e + 4).some((t) => has(t, ORG))) return null;
      // "not getting up early", "won't wake up for school", "not getting up from chair easily"
      if (flat.slice(h.e + 1, h.e + 5).some((t) => t.chunk === flat[h.e].chunk && has(t, NOT_NOW))) return null;
      if (before.slice(-2).some((i) => ['early', 'jaldi', 'जल्दी'].includes(flat[i].w))) return null;   // "subah jaldi nahi uth rahe"
      // "I unconsciously skipped my tablet", "slept like a log, totally unconscious"
      if (span.some((t) => t.w === 'unconsciously') || flat.some((t, i) => t.w === 'like' && flat[i + 1]?.w === 'a' && flat[i + 2]?.w === 'log')) return null;
      // "kaal la unarvu illa", "kai la asaivu illa": no feeling or movement in a limb
      if (span.some((t) => /^(?:unar|asai|உணர்|அசை)/.test(t.w)) && before.slice(-3).some((i) => LIMB_BEFORE.test(flat[i].w))) {
        return phraseAt(flat, cl, ONE_SIDE) ? 'one_side_weakness' : span.some((t) => /^(?:unar|உணர்)/.test(t.w)) ? 'numbness_feet' : 'weakness';
      }
      if (span.some((t) => t.f === 'behos' || t.w === 'बेहोश') && span.some((t) => t.w === 'ho' || t.w === 'हो')
        && (flat.slice(h.e + 1, h.e + 3).some((t) => PAST_COPULA.has(t.w)) || inCl(YESTERDAY))) return 'fainting';
      break;
    }
    case 'seizure': {
      if (span.some((t) => /^(?:froth|foam)/.test(t.w)) && before.slice(-3).some((i) => has(flat[i], URINE)) && !span.some((t) => t.w === 'mouth')) return null;   // "urine frothing"
      if (span.some((t) => /^(?:izhu|ilu|இழு)/.test(t.w) || /^ilu/.test(t.f)) && phraseAt(flat, cl, ONE_SIDE)) return 'one_side_weakness';
      // "fits maathirai", "mirgi ki goli", "seizure tablet": the medicine, not a fit, unless the clause says one came
      let m = h.e + 1;
      while (flat[m] && flat[m].chunk === flat[h.e].chunk && has(flat[m], MED_LINK) && m - h.e <= 2) m++;
      if (flat[m]?.chunk === flat[h.e].chunk && m - h.e <= 2 && has(flat[m], MED_W) && !inCl(EVENT)) return null;
      if (span.some((t) => t.w === 'fitting') && ['well', 'nicely', 'properly', 'perfectly', 'tight', 'loose', 'fine', 'ok', 'okay', 'good', 'right', 'now'].includes(flat[h.e + 1]?.w ?? '')) return null;   // "the shoe is fitting well"
      if (['notice', 'order', 'orders'].includes(flat[h.e + 1]?.w ?? '') || (flat[h.e + 1]?.w === 'of' && ['property', 'land', 'goods', 'assets'].includes(flat[h.e + 2]?.w ?? ''))) return null;
      break;
    }
    case 'stroke_suspected': {
      if (h.s > 0 && has(flat[h.s - 1], HEAT)) return null;
      if (event) break;
      let b = h.s - 1;
      while (b >= 0 && ['a', 'the', 'getting', 'get'].includes(flat[b].w)) b--;
      const gov = b >= 0 && (has(flat[b], STROKE_GOV) || (flat[b].w === 'of' && b > 0 && has(flat[b - 1], OF_GOV)));
      const next = after.slice(0, 2).some((i) => has(flat[i], STROKE_NEXT)) || (flat[h.e + 1]?.w === 'of' && flat[h.e + 2]?.w === 'luck');
      if (gov || next || inCl(FEAR) || inCl(SPORT) || cl.some((i) => flat[i].w === 'lakshan' || flat[i].w === 'लक्षण')) return null;
      break;
    }
    case 'headache':
      if ((cl.some((i) => has(flat[i], HI_CMP)) && cl.some((i) => has(flat[i], KABHI) && HI_NEG.has(flat[i + 1]?.f ?? '')))
        || (cl.some((i) => has(flat[i], TA_CMP)) && cl.some((i) => VANDHADHE.test(flat[i].w) || VANDHADHE.test(flat[i].f)))
        || (cl.some((i) => flat[i].w === 'never') && phraseAt(flat, cl, EN_CMP))
        || (inCl(ZINDAGI) && inCl(HI_CMP) && cl.some((i) => HI_NEG.has(flat[i].f)))) return 'severe_headache';   // "zindagi mein aisa sar dard nahi hua"
      break;
  }
  return undefined;
}

/** The utterance ends in a denial that refers back to a list ("none of these", "aisa kuch nahi", "adhellam onnum illa"):
 *  every hit before it in that sentence is denied, unless one is stated as present or the sentence compares with the past. */
const COLLECTIVE = phrases(['none of these', 'none of this', 'none of that', 'none of them', 'none of those', 'nothing of that sort', 'nothing of the sort', 'nothing of that kind',
  'nothing of this sort', 'nothing like that', 'nothing like this', 'inme se kuch nahi', 'inme se koi nahi', 'inmein se kuch nahi', 'inmein se koi nahi', 'इनमें से कुछ नहीं', 'इनमें से कोई नहीं',
  'aisa kuch nahi', 'aisa kuch bhi nahi', 'aisa koi nahi', 'ऐसा कुछ नहीं', 'ऐसा कुछ भी नहीं',
  ...['adhellam onnum', 'athellam onnum', 'adhellam', 'athellam', 'adhu ellam', 'idhellam', 'ithellam', 'idhu ellam', 'ethuvum', 'edhuvum', 'ethuvume', 'edhuvume']
    .flatMap((x) => [`${x} illa`, `${x} illai`]),
  'அதெல்லாம் ஒண்ணும் இல்ல', 'அதெல்லாம் ஒன்னும் இல்ல', 'அதெல்லாம் இல்ல', 'இதெல்லாம் இல்ல', 'எதுவும் இல்ல', 'அதெல்லாம் ஒண்ணும் இல்லை', 'அதெல்லாம் இல்லை', 'எதுவும் இல்லை']);
const COLLECTIVE_TAIL = W(['hai', 'hain', 'tha', 'thi', 'hua', 'है', 'हैं', 'था', 'illa', 'illai', 'இல்ல', 'இல்லை', 'ji', 'जी', 'nga', 'ங்க']);
const ELSE_W = W(['vera', 'veru', 'vere', 'வேற', 'else', 'other', 'aur', 'और', 'baaki', 'baki', 'बाकी']);
const PRESENT_W = W(['have', 'has', 'having', 'got', 'hai', 'है', 'hain', 'hua', 'hui', 'irukku', 'iruku', 'இருக்கு', 'yes', 'haan', 'हां', 'aama', 'ஆமா', 'there']);
const NOVEL_W = W(['pehle', 'pahle', 'पहले', 'kabhi', 'कभी', 'before', 'ever', 'life', 'zindagi', 'जिंदगी', 'munnaadi', 'munnadi', 'முன்னாடி', 'idhuvarai', 'ithuvarai', 'இதுவரை']);
function collectiveDenial(flat: Tok[], hits: Hit[]): void {
  for (let i = flat.length - 1; i >= 0; i--) {
    const n = phraseLenAt(flat, i, COLLECTIVE);
    if (!n) continue;
    if (!flat.slice(i + n).every((t) => has(t, COLLECTIVE_TAIL)) || (i > 0 && has(flat[i - 1], ELSE_W))) return;   // "vera ethuvum illa" is "nothing else"
    const scope = flat.slice(0, i).map((t, k) => k).filter((k) => flat[k].sent === flat[i].sent);
    const list = hits.filter((h) => h.s < i && flat[h.s].sent === flat[i].sent);
    if (!list.length || scope.some((k) => has(flat[k], PRESENT_W) || has(flat[k], NOVEL_W))) return;
    for (const h of list) h.negated = true;
    return;
  }
}

/** Hits implied by others: gas + a heavy chest -> chest pain (acidity kept); dizzy + a fall ("felt dizzy and fell") -> fainting. */
function extraHits(flat: Tok[], hits: Hit[]): Hit[] {
  const out: Hit[] = [];
  const present = (id: string) => hits.some((x) => x.id === id && !x.negated);
  for (const h of hits) {
    if (h.negated) continue;
    if (h.id === 'acidity' && !present('chest_pain')) {
      const near = flat.slice(Math.max(0, h.s - 8), h.e + 9);
      const c = near.find((t) => CHEST_N.test(t.w) || CHEST_N.test(t.f));
      if (c && near.some((t) => has(t, PRESS))) { const i = flat.indexOf(c); out.push({ id: 'chest_pain', negated: false, s: i, e: i, pos: c.start }); }
    }
    // "aankhon ke saamne andhera chha gaya": darkness before the eyes is a vision symptom too (the BP crisis rule needs it)
    if (h.id === 'fainting' && !present('blurred_vision') && flat.slice(h.s, h.e + 1).some((t) => /^(?:andher|अंधेर)/.test(t.w))) out.push({ id: 'blurred_vision', negated: false, s: h.s, e: h.e, pos: flat[h.s].start });
    if (h.id === 'dizziness' && !present('fainting') && !out.some((x) => x.id === 'fainting')) {
      const f = hits.find((x) => x.id === 'fall' && !x.negated && Math.abs(x.s - h.e) <= 6);
      if (f) out.push({ id: 'fainting', negated: false, s: f.s, e: f.e, pos: flat[f.s].start });
    }
  }
  return out;
}

// ---------------------------------------------------------------- fillers
const CLAUSE_START_ONLY = new Set(['so', 'vandhu', 'வந்து', 'enna', 'என்ன', 'toh', 'तो', 'accha', 'acha', 'अच्छा', 'ade', 'అదే', 'ಅದೇ']);
const LIKE_KEEP = /(?:^|\s)(?:feel|feels|feeling|felt|look|looks|looked|looking|i|you|we|they|would|dont|don't|didnt|didn't|not|seems|something|just)\s+$/i;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Remove fillers for the raw -> clean panel. removed[] lists the filler words found, in order. */
export function stripFillers(text: string, lang?: Lang): { clean: string; removed: string[] } {
  if (!text) return { clean: '', removed: [] };
  const list = [...new Set(lang ? [...FILLERS.en, ...FILLERS[lang]] : Object.values(FILLERS).flat())].sort((a, b) => b.length - a.length);
  const re = new RegExp(`(?<![\\p{L}\\p{M}\\p{N}])(?:${list.map((f) => esc(f).replace(/ /g, '\\s+')).join('|')})(?![\\p{L}\\p{M}\\p{N}])`, 'giu');
  const removed: string[] = [];
  let out = '';
  let last = 0;
  for (const m of text.matchAll(re)) {
    const before = out + text.slice(last, m.index);
    const key = normalize(m[0]);
    const atClauseStart = /(?:^|[,.;:!?।])\s*$/.test(before);
    if ((CLAUSE_START_ONLY.has(key) && !atClauseStart) || (key === 'like' && LIKE_KEEP.test(before))) continue;
    out = before;
    removed.push(m[0]);
    last = m.index + m[0].length;
  }
  out += text.slice(last);
  const clean = out
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?।])/g, '$1')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/^[\s,.;:!?।]+/, '')
    .replace(/[\s,;:]+$/, '')
    .trim();
  return { clean, removed };
}
