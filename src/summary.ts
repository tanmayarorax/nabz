// Deterministic English for the doctor; family message per language.
// SPEC §5: no reassurance verdicts ("safe/normal/fine" or any equivalent), no diagnosis, no dose advice. Hypoglycaemia first aid is the only instruction.
import type { Checkin, Condition, Lang, Profile, Stats, SugarKind } from './types.js';
import { SYMPTOMS } from './lexicon.js';
import { addDays, isHighBP, ymd } from './history.js';
import { sugarBelow } from './flags.js';

const ABBR: Record<Condition, string> = {
  hypertension: 'HTN', diabetes: 'DM', heart_disease: 'Heart disease', kidney_disease: 'Kidney disease', thyroid: 'Thyroid disorder',
  asthma_copd: 'Asthma/COPD', stroke_history: 'H/o stroke', high_cholesterol: 'High cholesterol',
};
const CONDITION_EN: Record<Condition, string> = {
  hypertension: 'Hypertension', diabetes: 'Diabetes', heart_disease: 'Heart disease', kidney_disease: 'Kidney disease', thyroid: 'Thyroid disorder',
  asthma_copd: 'Asthma/COPD', stroke_history: 'History of stroke', high_cholesterol: 'High cholesterol',
};
const WINDOW = 30;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Doctor-facing symptom label: the lexicon's English, up to any "/" or "(" qualifier. */
function symptomEn(id: string, fallback?: string): string {
  const en = SYMPTOMS.find((d) => d.id === id)?.en ?? fallback ?? id.replace(/_/g, ' ');
  return en.split(/\s*[/(]/)[0].trim() || en;
}
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const medName = (m: Profile['meds'][number]) => m.generic ?? m.raw;

function demographics(p: Profile): string[] {
  const sex = p.sex === 'female' ? 'F' : p.sex === 'male' ? 'M' : '';
  const out: string[] = [];
  if (p.age !== undefined) out.push(`${p.age}${sex || ' y'}`);
  else if (sex) out.push(sex);
  if (p.conditions.length) out.push(p.conditions.map((c) => ABBR[c]).join(' + '));
  return out;
}

/** "72F · HTN + T2DM · 30 d: BP avg 152/94 (↑) · 4 readings ≥180/110 · FBS avg 168 · Adherence amlodipine 83%, metformin 70% · 2 dizziness days"
 *  Diabetes is written DM: the type is not patient-reported. ↑/↓ = last-7-day systolic average ≥5 mmHg above/below the window average. */
export function oneLiner(p: Profile, s: Stats): string {
  const head = demographics(p);
  if (!s.checkins) return [...head, `no check-ins in the last ${WINDOW} d`].join(' · ');
  const items: string[] = [];
  if (s.bpAvg) {
    const d = s.bpAvg7 ? s.bpAvg7.sys - s.bpAvg.sys : 0;
    items.push(`BP avg ${s.bpAvg.sys}/${s.bpAvg.dia}${d >= 5 ? ' (↑)' : d <= -5 ? ' (↓)' : ''}`);
  }
  if (s.bpHighCount) items.push(`${plural(s.bpHighCount, 'reading')} ≥180/110`);
  if (s.sugarAvgFasting !== undefined) items.push(`FBS avg ${s.sugarAvgFasting}`);
  if (s.sugarAvgPost !== undefined) items.push(`PPBS avg ${s.sugarAvgPost}`);
  if (s.hypoCount) items.push(`${plural(s.hypoCount, 'reading')} <70`);
  const adh = p.meds.filter((m) => s.adherence[m.id] !== undefined).map((m) => `${medName(m)} ${pct(s.adherence[m.id])}`);
  if (adh.length) items.push(`Adherence: ${adh.join(', ')}`);
  const sym = Object.entries(s.symptomDays).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  for (const [id, n] of sym) items.push(`${plural(n, `${symptomEn(id).toLowerCase()} day`)}`);
  if (!items.length) items.push(plural(s.checkins, 'check-in'));
  return [...head, `${s.days} d: ${items[0]}`, ...items.slice(1)].join(' · ');
}

const KIND_EN: Record<SugarKind, string> = { fasting: 'fasting', post_meal: 'post-meal', random: 'random' };
const range = (xs: number[]) => (xs.length ? `${Math.min(...xs)}–${Math.max(...xs)}` : '');

/** Plain-text doctor summary for copy/print (sections; ends with "Patient-reported. Not a diagnosis."). No name, no phone.
 *  Covers the same window as stats() run today: Stats.days back from today. */
export function doctorSummary(p: Profile, history: Checkin[], s: Stats): string {
  const today = ymd(new Date());
  const start = addDays(today, -(Math.max(s.days, 1) - 1));
  const win = history.filter((c) => c.date >= start && c.date <= today).sort((a, b) => (a.date < b.date ? -1 : 1));
  const L: string[] = [`NABZ · Patient-reported home readings · ${s.days ? `${start} to ${today}` : `last ${WINDOW} days`}`, oneLiner(p, s), ''];

  L.push(`Conditions (patient-reported): ${p.conditions.length ? p.conditions.map((c) => CONDITION_EN[c]).join(', ') : 'none reported'}`);
  L.push('Medicines (as said → generic):');
  if (!p.meds.length) L.push('- none reported');
  for (const m of p.meds) {
    const answered = win.filter((c) => typeof c.medsTaken[m.id] === 'boolean');
    const taken = answered.filter((c) => c.medsTaken[m.id]).length;
    const what = m.generic ? `${m.raw} → ${[m.generic, m.strength].filter(Boolean).join(' ')}` : m.raw;
    const adh = answered.length ? ` · taken ${taken}/${answered.length} days (${pct(taken / answered.length)})` : '';
    L.push(`- ${what}${m.drugClass ? ` · ${m.drugClass}` : ''}${adh}`);
  }

  const bpDays = win.filter((c) => c.bp);
  L.push('', 'Blood pressure (mmHg):');
  if (!bpDays.length) L.push('- no readings');
  else {
    L.push(`- ${plural(bpDays.length, 'reading')}, avg ${s.bpAvg?.sys}/${s.bpAvg?.dia}${s.bpAvg7 ? `; last 7 d avg ${s.bpAvg7.sys}/${s.bpAvg7.dia}` : ''}`);
    L.push(`- range systolic ${range(bpDays.map((c) => c.bp!.sys))}, diastolic ${range(bpDays.map((c) => c.bp!.dia))}`);
    const high = bpDays.filter((c) => isHighBP(c.bp!));
    if (high.length) L.push(`- ≥180/110: ${high.map((c) => `${c.date} ${c.bp!.sys}/${c.bp!.dia}`).join(', ')}`);
  }

  const sugarDays = win.filter((c) => c.sugar);
  L.push('', 'Blood sugar (mg/dL, home glucometer):');
  if (!sugarDays.length) L.push('- no readings');
  for (const kind of ['fasting', 'post_meal', 'random'] as const) {
    const xs = sugarDays.filter((c) => c.sugar!.kind === kind).map((c) => c.sugar!.mgdl);
    if (xs.length) L.push(`- ${KIND_EN[kind]}: ${plural(xs.length, 'reading')}, avg ${Math.round(xs.reduce((a, b) => a + b, 0) / xs.length)}, range ${range(xs)}`);
  }
  const lows = sugarDays.filter((c) => sugarBelow(c.sugar!, 70));
  if (lows.length) L.push(`- <70: ${lows.map((c) => `${c.date} ${c.sugar!.cmp ? `${c.sugar!.cmp} ` : ''}${c.sugar!.mgdl}`).join(', ')}`);

  const symDates: Record<string, string[]> = {};
  for (const c of win) for (const h of c.symptoms) if (!h.negated) (symDates[h.id] ??= []).includes(c.date) || symDates[h.id].push(c.date);
  L.push('', 'Symptoms reported:');
  const syms = Object.entries(symDates).sort((a, b) => b[1].length - a[1].length);
  if (!syms.length) L.push('- none reported');
  for (const [id, dates] of syms) {
    const any = win.flatMap((c) => c.symptoms).find((h) => h.id === id && !h.negated);
    L.push(`- ${cap(symptomEn(id, any?.en))}: ${plural(dates.length, 'day')} (${dates.join(', ')})${any?.source === 'ai' ? ' [AI-detected]' : ''}`);
  }

  const alerts = win.filter((c) => c.triage.level !== 'logged');
  L.push('', 'Alerts raised by the rules on the day:');
  if (!alerts.length) L.push('- none');
  for (const c of alerts) L.push(`- ${c.date} ${c.triage.level === 'emergency' ? 'EMERGENCY' : 'CHECK TODAY'}: ${c.triage.flags.map((f) => f.en).join('; ')}`);
  if (s.trendFlags.length) {
    L.push('', 'Trend flags:');
    for (const f of s.trendFlags) L.push(`- ${f.en}${f.since ? ` (since ${f.since})` : ''}`);
  }
  L.push('', `Check-ins: ${s.checkins} in ${s.days || WINDOW} d · current streak ${s.streak} d`, '', 'Patient-reported. Not a diagnosis.');
  return L.join('\n');
}

// ---------- family message ----------
interface Who { nom: string; dat: string; pron?: string; poss?: string; was?: string; has?: string }
interface FamilyText {
  who: Record<'female' | 'male' | 'other', Who>;
  emergency: string; check: string; logged: string; missed: string;
  sugar: string; kind: Partial<Record<SugarKind, string>>;
  medsAll: string; medsMissed: string; said: string;
  actEmergency: string; actDoctor: string; actMissed: string; firstAid: string;
}
// Placeholders: {nom} {dat} (the patient as the family calls them), {pron} {poss} {was} {has} (English only), {mg}, {list}.
const FAMILY: Record<Lang, FamilyText> = {
  en: {
    who: {
      female: { nom: 'Amma', dat: 'Amma', pron: 'She', poss: 'her', was: 'was', has: 'has' },
      male: { nom: 'Papa', dat: 'Papa', pron: 'He', poss: 'his', was: 'was', has: 'has' },
      other: { nom: 'Your parent', dat: 'them', pron: 'They', poss: 'their', was: 'were', has: 'have' },
    },
    emergency: 'URGENT: today\'s check-in needs attention now.', check: 'Today\'s check-in needs a call to the doctor.',
    logged: 'Today\'s check-in is done and noted.', missed: '{pron} {has} missed medicines 3 days in a row.',
    sugar: 'Sugar {mg} mg/dL', kind: { fasting: ' (fasting)', post_meal: ' (after food)' },
    medsAll: 'Medicines: all taken', medsMissed: 'Not taken today: {list}', said: 'Said: {list}',
    actEmergency: '{pron} {was} asked to call 108. Please call {dat} now.',
    actDoctor: '{pron} {was} asked to call {poss} doctor today. Call {dat} today.',
    actMissed: 'Call {dat} today.',
    firstAid: 'First aid shown: eat 3 spoons of sugar or glucose, recheck in 15 minutes.',
  },
  ta: {
    who: { female: { nom: 'அம்மா', dat: 'அம்மாவுக்கு' }, male: { nom: 'அப்பா', dat: 'அப்பாவுக்கு' }, other: { nom: 'உங்க அம்மா/அப்பா', dat: 'அவங்களுக்கு' } },
    emergency: 'அவசரம்: இன்னைக்கு செக்-இன்ல உடனே கவனிக்க வேண்டியது இருக்கு.', check: 'இன்னைக்கு செக்-இன்: இன்னைக்கே டாக்டர்கிட்ட பேசணும்.',
    logged: 'இன்னைக்கு செக்-இன் முடிஞ்சது, குறிச்சு வெச்சாச்சு.', missed: 'தொடர்ந்து 3 நாளா மாத்திரை விட்டுப் போச்சு.',
    sugar: 'சுகர் {mg}', kind: { fasting: ' (வெறும் வயித்துல)', post_meal: ' (சாப்பிட்ட பிறகு)' },
    medsAll: 'மாத்திரை: எல்லாம் போட்டாச்சு', medsMissed: 'இன்னைக்கு போடாதது: {list}', said: 'சொன்னது: {list}',
    actEmergency: '108-க்கு கூப்பிடச் சொல்லியிருக்கோம். உடனே {dat} ஃபோன் பண்ணுங்க.',
    actDoctor: 'இன்னைக்கே டாக்டருக்கு ஃபோன் பண்ணச் சொல்லியிருக்கோம். இன்னைக்கு {dat} ஃபோன் பண்ணுங்க.',
    actMissed: 'இன்னைக்கு {dat} ஃபோன் பண்ணுங்க.',
    firstAid: 'முதலுதவி: 3 ஸ்பூன் சர்க்கரை அல்லது குளுக்கோஸ் சாப்பிடணும், 15 நிமிஷம் கழிச்சு மறுபடியும் பாக்கணும்.',
  },
  hi: {
    who: { female: { nom: 'माँ', dat: 'माँ को' }, male: { nom: 'पापा', dat: 'पापा को' }, other: { nom: 'आपके माता/पिता', dat: 'उन्हें' } },
    emergency: 'ज़रूरी: आज के चेक-इन में तुरंत ध्यान देने वाली बात है।', check: 'आज के चेक-इन के बाद आज ही डॉक्टर से बात करनी है।',
    logged: 'आज का चेक-इन हो गया, दर्ज कर लिया है।', missed: 'लगातार 3 दिन से दवा छूट रही है।',
    sugar: 'शुगर {mg}', kind: { fasting: ' (खाली पेट)', post_meal: ' (खाने के बाद)' },
    medsAll: 'दवा: सब ले ली', medsMissed: 'आज नहीं ली: {list}', said: 'बताया: {list}',
    actEmergency: 'उनसे 108 पर कॉल करने को कहा गया है। अभी {dat} फ़ोन कीजिए।',
    actDoctor: 'उनसे आज ही डॉक्टर को फ़ोन करने को कहा गया है। आज {dat} फ़ोन कीजिए।',
    actMissed: 'आज {dat} फ़ोन कीजिए।',
    firstAid: 'प्राथमिक उपचार: 3 चम्मच चीनी या ग्लूकोज़ खाएँ, 15 मिनट बाद फिर जाँचें।',
  },
  bn: {
    who: { female: { nom: 'মা', dat: 'মাকে' }, male: { nom: 'বাবা', dat: 'বাবাকে' }, other: { nom: 'উনি', dat: 'ওঁকে' } },
    emergency: 'জরুরি: আজকের চেক-ইনে এখনই নজর দেওয়ার মতো কিছু আছে।', check: 'আজকের চেক-ইনের পর আজই ডাক্তারের সঙ্গে কথা বলা দরকার।',
    logged: 'আজকের চেক-ইন হয়ে গেছে, লিখে রাখা হয়েছে।', missed: 'টানা 3 দিন ওষুধ বাদ গেছে।',
    sugar: 'সুগার {mg}', kind: { fasting: ' (খালি পেটে)', post_meal: ' (খাওয়ার পরে)' },
    medsAll: 'ওষুধ: সব খাওয়া হয়েছে', medsMissed: 'আজ খাওয়া হয়নি: {list}', said: 'বলেছেন: {list}',
    actEmergency: 'ওঁকে 108-এ ফোন করতে বলা হয়েছে। এখনই {dat} ফোন করুন।',
    actDoctor: 'ওঁকে আজই ডাক্তারকে ফোন করতে বলা হয়েছে। আজ {dat} ফোন করুন।',
    actMissed: 'আজ {dat} ফোন করুন।',
    firstAid: 'প্রাথমিক চিকিৎসা: 3 চামচ চিনি বা গ্লুকোজ খান, 15 মিনিট পরে আবার মাপুন।',
  },
  te: {
    who: { female: { nom: 'అమ్మ', dat: 'అమ్మకు' }, male: { nom: 'నాన్న', dat: 'నాన్నకు' }, other: { nom: 'వారు', dat: 'వారికి' } },
    emergency: 'అత్యవసరం: ఈరోజు చెక్-ఇన్‌లో వెంటనే గమనించాల్సిన విషయం ఉంది.', check: 'ఈరోజు చెక్-ఇన్ తర్వాత ఈరోజే డాక్టర్‌తో మాట్లాడాలి.',
    logged: 'ఈరోజు చెక్-ఇన్ పూర్తయింది, నమోదు చేశాం.', missed: 'వరుసగా 3 రోజులు మందులు వేసుకోలేదు.',
    sugar: 'షుగర్ {mg}', kind: { fasting: ' (పరగడుపున)', post_meal: ' (భోజనం తర్వాత)' },
    medsAll: 'మందులు: అన్నీ వేసుకున్నారు', medsMissed: 'ఈరోజు వేసుకోనివి: {list}', said: 'చెప్పింది: {list}',
    actEmergency: '108కి ఫోన్ చేయమని చెప్పాం. వెంటనే {dat} ఫోన్ చేయండి.',
    actDoctor: 'ఈరోజే డాక్టర్‌కి ఫోన్ చేయమని చెప్పాం. ఈరోజు {dat} ఫోన్ చేయండి.',
    actMissed: 'ఈరోజు {dat} ఫోన్ చేయండి.',
    firstAid: 'ప్రథమ చికిత్స: 3 చెంచాల చక్కెర లేదా గ్లూకోజ్ తినాలి, 15 నిమిషాల తర్వాత మళ్ళీ చూడాలి.',
  },
  kn: {
    who: { female: { nom: 'ಅಮ್ಮ', dat: 'ಅಮ್ಮನಿಗೆ' }, male: { nom: 'ಅಪ್ಪ', dat: 'ಅಪ್ಪನಿಗೆ' }, other: { nom: 'ಅವರು', dat: 'ಅವರಿಗೆ' } },
    emergency: 'ತುರ್ತು: ಇಂದಿನ ಚೆಕ್-ಇನ್‌ನಲ್ಲಿ ತಕ್ಷಣ ಗಮನಿಸಬೇಕಾದ ವಿಷಯ ಇದೆ.', check: 'ಇಂದಿನ ಚೆಕ್-ಇನ್ ನಂತರ ಇಂದೇ ವೈದ್ಯರೊಂದಿಗೆ ಮಾತನಾಡಬೇಕು.',
    logged: 'ಇಂದಿನ ಚೆಕ್-ಇನ್ ಮುಗಿದಿದೆ, ದಾಖಲಿಸಲಾಗಿದೆ.', missed: 'ಸತತ 3 ದಿನ ಮಾತ್ರೆ ತಪ್ಪಿದೆ.',
    sugar: 'ಶುಗರ್ {mg}', kind: { fasting: ' (ಖಾಲಿ ಹೊಟ್ಟೆಯಲ್ಲಿ)', post_meal: ' (ಊಟದ ನಂತರ)' },
    medsAll: 'ಮಾತ್ರೆ: ಎಲ್ಲಾ ತೆಗೆದುಕೊಂಡಿದ್ದಾರೆ', medsMissed: 'ಇಂದು ತೆಗೆದುಕೊಳ್ಳದವು: {list}', said: 'ಹೇಳಿದ್ದು: {list}',
    actEmergency: '108ಕ್ಕೆ ಕರೆ ಮಾಡಲು ಹೇಳಲಾಗಿದೆ. ಈಗಲೇ {dat} ಕರೆ ಮಾಡಿ.',
    actDoctor: 'ಇಂದೇ ವೈದ್ಯರಿಗೆ ಕರೆ ಮಾಡಲು ಹೇಳಲಾಗಿದೆ. ಇಂದು {dat} ಕರೆ ಮಾಡಿ.',
    actMissed: 'ಇಂದು {dat} ಕರೆ ಮಾಡಿ.',
    firstAid: 'ಪ್ರಥಮ ಚಿಕಿತ್ಸೆ: 3 ಚಮಚ ಸಕ್ಕರೆ ಅಥವಾ ಗ್ಲೂಕೋಸ್ ತಿನ್ನಿ, 15 ನಿಮಿಷದ ನಂತರ ಮತ್ತೆ ಪರೀಕ್ಷಿಸಿ.',
  },
  mr: {
    who: { female: { nom: 'आई', dat: 'आईला' }, male: { nom: 'बाबा', dat: 'बाबांना' }, other: { nom: 'ते', dat: 'त्यांना' } },
    emergency: 'तातडीचे: आजच्या चेक-इनमध्ये लगेच लक्ष द्यावे असे काही आहे.', check: 'आजच्या चेक-इननंतर आजच डॉक्टरांशी बोलायला हवे.',
    logged: 'आजचे चेक-इन झाले, नोंद केली आहे.', missed: 'सलग 3 दिवस औषध चुकले आहे.',
    sugar: 'शुगर {mg}', kind: { fasting: ' (उपाशीपोटी)', post_meal: ' (जेवणानंतर)' },
    medsAll: 'औषध: सगळे घेतले', medsMissed: 'आज न घेतलेले: {list}', said: 'सांगितले: {list}',
    actEmergency: 'त्यांना 108 ला फोन करायला सांगितले आहे. आत्ताच {dat} फोन करा.',
    actDoctor: 'त्यांना आजच डॉक्टरांना फोन करायला सांगितले आहे. आज {dat} फोन करा.',
    actMissed: 'आज {dat} फोन करा.',
    firstAid: 'प्रथमोपचार: 3 चमचे साखर किंवा ग्लुकोज खा, 15 मिनिटांनी पुन्हा तपासा.',
  },
};

/** Short WhatsApp text for the family in lang (or English), about today's check-in or an alert. No medical advice beyond SPEC §5.
 *  Sent by the patient from their own phone, so it names them by the family's word (Amma/Appa, माँ/पापा …), never by name. */
export function familyMessage(p: Profile, c: Checkin, lang: Lang): string {
  const T = FAMILY[lang] ?? FAMILY.en;
  const who = T.who[p.sex === 'female' || p.sex === 'male' ? p.sex : 'other'];
  const fill = (t: string, extra: Record<string, string> = {}) =>
    t.replace(/\{(\w+)\}/g, (_, k: string) => extra[k] ?? (who as unknown as Record<string, string>)[k] ?? '');
  const level = c.triage.level;
  const missed = c.triage.flags.some((f) => f.id.startsWith('missed'));
  const doctorFlags = c.triage.flags.filter((f) => !f.id.startsWith('missed'));
  const missedOnly = level === 'check_today' && missed && !doctorFlags.length;

  const readings: string[] = [];
  if (c.bp) readings.push(`BP ${c.bp.sys}/${c.bp.dia}`);
  if (c.sugar) readings.push(`${fill(T.sugar, { mg: String(c.sugar.mgdl) })}${T.kind[c.sugar.kind] ?? ''}`);
  const answered = p.meds.filter((m) => typeof c.medsTaken[m.id] === 'boolean');
  const notTaken = answered.filter((m) => !c.medsTaken[m.id]).map((m) => m.raw);
  const meds = notTaken.length ? fill(T.medsMissed, { list: notTaken.join(', ') }) : answered.length && answered.length === p.meds.length ? T.medsAll : '';
  const present = c.symptoms.filter((h) => !h.negated).map((h) => (lang === 'en' ? symptomEn(h.id, h.en) : SYMPTOMS.find((d) => d.id === h.id)?.native?.[lang] ?? symptomEn(h.id, h.en)));

  const icon = level === 'emergency' ? '🚨' : level === 'check_today' ? '⚠️' : '📋';
  const lines = [
    `${icon} Nabz · ${who.nom}`,
    level === 'emergency' ? T.emergency : missedOnly ? fill(T.missed) : level === 'check_today' ? T.check : T.logged,
    missed && !missedOnly ? fill(T.missed) : '',
    [...readings, meds].filter(Boolean).join(' · '),
    present.length ? fill(T.said, { list: [...new Set(present)].join(', ') }) : '',
    level === 'emergency' ? fill(T.actEmergency) : missedOnly ? fill(T.actMissed) : level === 'check_today' ? fill(T.actDoctor) : '',
    // Nothing by mouth to someone unconscious or fitting (choking risk), same rule as verdictKind in main.ts.
    c.sugar && sugarBelow(c.sugar, 70) && !c.symptoms.some((h) => !h.negated && (h.id === 'unconscious' || h.id === 'seizure')) ? T.firstAid : '',
    '— Nabz',
  ];
  return lines.filter(Boolean).join('\n');
}
