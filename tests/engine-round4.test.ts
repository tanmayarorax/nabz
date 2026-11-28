// Regression tests for the round-4 engine review: each block names the finding it covers.
import { describe, it, expect } from 'vitest';
import { newProfile, startCheckin, nextStep, applyAnswer, confirm, skip, finish } from '../src/checkin';
import { parseSugar } from '../src/parse';
import { extractSymptoms } from '../src/symptoms';
import { SYMPTOMS } from '../src/lexicon';
import type { Checkin, Lang, Profile, Step } from '../src/types';

const NOW = new Date(2026, 10, 24, 7, 30);
const prof = (lang: Lang): Profile => ({ ...newProfile(lang, NOW), age: 70, sex: 'female', conditions: ['hypertension', 'diabetes'] });

/** Answer every step in order (unlisted steps: "don't know"), confirm each read-back, finish. */
function run(lang: Lang, answers: Partial<Record<string, string>>): Checkin {
  let s = startCheckin(prof(lang), [], NOW);
  for (let i = 0; i < 12; i++) {
    const st = nextStep(s);
    if (!st) break;
    const r = applyAnswer(s, st, answers[st.id] ?? "don't know", NOW);
    s = r.session === s ? skip(s, st) : confirm(r.session);
  }
  return finish(s, NOW).checkin;
}
/** One answer at one step of a fresh check-in. */
const once = (lang: Lang, id: Step['id'], text: string) => applyAnswer(startCheckin(prof(lang), [], NOW), { id, kind: id === 'symptoms' ? 'free' : 'number' } as Step, text, NOW);
const present = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => !h.negated).map((h) => h.id);
const denied = (text: string, lang: Lang) => extractSymptoms(text, lang).filter((h) => h.negated).map((h) => h.id);
const flagIds = (c: Checkin) => c.triage.flags.map((f) => f.id);
const BASE = { bp: '140 by 90', sugar: 'sugar 150 fasting', meds: 'haan' };

describe('#1 a negator of another verb does not deny the symptom', () => {
  it.each(['didnt sleep because of chest pain and sweating', 'tablet didnt help the chest pain im sweating', 'no relief from chest pain and sweating',
    'never felt this chest pain and sweating', 'not able to sleep chest pain sweating', 'no no i have chest pain and sweating', 'no i have chest pain and sweating'])('%s -> EMERGENCY', (text) => {
    expect(present(text, 'en')).toEqual(expect.arrayContaining(['chest_pain', 'sweating']));
    const c = run('en', { ...BASE, symptoms: text });
    expect(c.triage.level).toBe('emergency');
    expect(flagIds(c)).toContain('chest_pain_plus');
  });
  it.each(['no chest pain', 'didnt have chest pain', 'dont have any chest pain', 'no sweating or chest pain'])('%s -> chest pain denied', (text) => {
    expect(denied(text, 'en')).toContain('chest_pain');
    expect(present(text, 'en')).not.toContain('chest_pain');
  });
});

describe('#2 two BP readings in one answer: the one nearer the alert line is kept', () => {
  it('en morning/evening + severe headache -> 190/120, EMERGENCY', () => {
    const c = run('en', { ...BASE, bp: 'morning 150 by 90, evening 190 by 120', symptoms: 'severe headache' });
    expect(c.bp).toMatchObject({ sys: 190, dia: 120 });
    expect(flagIds(c)).toContain('bp_crisis_symptomatic');
  });
  it('hi pehle/phir + seene mein dard -> 200/120, EMERGENCY', () => {
    const c = run('hi', { ...BASE, bp: 'pehle 150 by 90 tha, phir 200 by 120', symptoms: 'seene mein dard' });
    expect(c.bp).toMatchObject({ sys: 200, dia: 120 });
    expect(c.triage.level).toBe('emergency');
  });
  it('ta kaalaila/saayangaalam -> the higher one', () => {
    expect(once('ta', 'bp', 'kaalaila 150 by 90, saayangaalam 190 by 120').session.checkin.bp).toMatchObject({ sys: 190, dia: 120 });
  });
  it.each(['150 by 90 then again 190 by 115', '150 by 90 phir 190 by 115', '150 by 90 appuram 190 by 115'])('no comma: %s -> 190/115, bp_severe', (bp) => {
    const c = run('en', { ...BASE, bp, symptoms: 'nothing' });
    expect(c.bp).toMatchObject({ sys: 190, dia: 115 });
    expect(flagIds(c)).toContain('bp_severe');
  });
  it('a high diastolic beats a higher systolic: 170/90 then 150/125 -> 150/125', () => {
    expect(once('en', 'bp', '170 by 90, then 150 by 125').session.checkin.bp).toMatchObject({ sys: 150, dia: 125 });
  });
  it.each([['upar 150 aur neeche 90', 150, 90], ['BP 150 by 90, sugar 160', 150, 90], ['150 by 90', 150, 90]])('one reading stays one: %s', (t, sys, dia) => {
    expect(once('hi', 'bp', t).session.checkin.bp).toMatchObject({ sys, dia });
  });
});

describe('#3 minutes, days, weight, "saath" are not the sugar', () => {
  it.each<[Lang, string, number]>([
    ['en', 'BP 140 by 90, sugar 160, walked for 30 minutes', 160], ['en', 'sugar 160, walked 20 minutes', 160], ['ta', 'BP 140 by 90, sugar 160, 30 nimisham nadandhen', 160],
    ['hi', 'BP 140 by 90, sugar 160, 30 minute walk kiya', 160], ['hi', 'BP 140 by 90, sugar 160, 20 minute baad naashta', 160],
    ['en', 'BP 140 by 90, sugar 160, foot wound for 10 days', 160], ['ta', 'pressure 140 by 90, sugar 150, kaal la punnu 10 naala', 150],
    ['en', 'BP 140 by 90, sugar 160, weight 62 kilo', 160], ['hi', 'sugar 150 aaya, saath mein thoda chakkar', 150], ['hi', 'BP 140 by 90, sugar 150, saath mein sir dard', 150],
    ['hi', 'BP 130 by 80, sugar 140, saath baje check kiya', 140],
  ])('[%s] %s -> %d, no hypo', (lang, text, mg) => {
    const c = once(lang, 'bp', text).session.checkin;
    expect(c.sugar?.mgdl).toBe(mg);
    expect(flagIds(c).filter((f) => f.startsWith('hypo'))).toEqual([]);
  });
  it('"sugar 150, 15 naal munnaadi 200": the 15 is days, never a 108 sugar', () => {
    const c = once('ta', 'sugar', 'sugar 150, 15 naal munnaadi 200').session.checkin;
    expect(c.sugar!.mgdl).toBeGreaterThanOrEqual(150);
    expect(c.triage.level).not.toBe('emergency');
  });
  it('foot wound for 10 days is CHECK TODAY foot wound, not hypo', () => {
    const c = once('en', 'bp', 'BP 140 by 90, sugar 160, foot wound for 10 days').session.checkin;
    expect(flagIds(c)).toContain('foot_wound_diabetic');
  });
  it('a real low sugar is still read: "sugar 60", "saath" alone is 60', () => {
    expect(parseSugar('sugar 60')?.mgdl).toBe(60);
    expect(parseSugar('sugar saath')?.mgdl).toBe(60);
  });
});

describe('#4 above / below a value keeps the comparison', () => {
  it.each<[Lang, string, string]>([
    ['en', 'more than 400', 'vomiting'], ['en', 'above 400', 'vomiting'], ['ta', 'sugar 400 ku mela', 'vaanthi varudhu'], ['ta', 'சுகர் 400க்கு மேல', 'வாந்தி'],
    ['hi', 'sugar 400 se zyada', 'ulti ho rahi hai'],
  ])('[%s] %s + %s -> EMERGENCY hyper_crisis', (lang, sugar, symptoms) => {
    expect(parseSugar(sugar)).toMatchObject({ mgdl: 400, cmp: 'above' });
    const c = run(lang, { ...BASE, sugar, symptoms });
    expect(flagIds(c)).toContain('hyper_crisis');
  });
  it.each<[Lang, string, string]>([
    ['en', 'below 70', 'confused'], ['ta', 'sugar 70 ku keezha', 'kuzhappama irukku'], ['hi', 'sugar 70 se kam', 'behki behki baatein'], ['en', 'less than 70', 'confused'],
  ])('[%s] %s + %s -> EMERGENCY hypo_symptomatic', (lang, sugar, symptoms) => {
    expect(parseSugar(sugar)).toMatchObject({ mgdl: 70, cmp: 'below' });
    expect(flagIds(run(lang, { ...BASE, sugar, symptoms }))).toContain('hypo_symptomatic');
  });
  it.each<[Lang, string]>([['en', 'below 70'], ['en', 'less than 70'], ['hi', 'sugar 70 se kam hai'], ['ta', 'sugar 70 ku keezha irukku'], ['hi', 'शुगर 70 से कम']])('[%s] %s, no symptoms -> hypo flag (first aid)', (lang, sugar) => {
    const c = run(lang, { ...BASE, sugar, symptoms: 'no' });
    expect(c.sugar).toMatchObject({ mgdl: 70, cmp: 'below' });
    expect(flagIds(c)).toContain('hypo');
  });
  it('below 54 is severe; a plain 400 or 70 has no comparison', () => {
    expect(flagIds(run('en', { ...BASE, sugar: 'below 54', symptoms: 'no' }))).toContain('hypo_severe');
    expect(parseSugar('sugar 400')?.cmp).toBeUndefined();
    expect(parseSugar('70')?.cmp).toBeUndefined();
    expect(flagIds(run('en', { ...BASE, sugar: '70', symptoms: 'no' }))).not.toContain('hypo');
  });
  it('"below 70" asks the symptom question before the medicines (low sugar)', () => {
    let s = startCheckin(prof('en'), [], NOW);
    s = skip(s, { id: 'bp', kind: 'number' });
    s = confirm(applyAnswer(s, { id: 'sugar', kind: 'number' }, 'below 70', NOW).session);
    expect(nextStep(s)?.id).toBe('symptoms');
  });
});

describe('#5 fast breathing with sugar >400', () => {
  it.each<[Lang, string]>([['en', 'breathing fast'], ['en', 'breathing very fast'], ['en', 'panting'], ['en', 'deep fast breathing'], ['en', 'rapid breathing'],
    ['hi', 'saans tez chal rahi hai'], ['hi', 'hanf rahi hai'], ['hi', 'सांस तेज़ चल रही है'], ['ta', 'moochu vegama vaangudhu'], ['ta', 'மூச்சு வேகமா வாங்குது']])('[%s] %s -> EMERGENCY', (lang, symptoms) => {
    expect(present(symptoms, lang)).toContain('breathless');
    expect(flagIds(run(lang, { ...BASE, sugar: '480', symptoms }))).toContain('hyper_crisis');
  });
  it('pranayama is not breathlessness', () => {
    expect(present('i do deep breathing every morning', 'en')).toEqual([]);
  });
});

describe('#6 adjective-first chest heaviness / tightness / squeezing', () => {
  it.each<[Lang, string]>([['en', 'heavy chest, cold sweat'], ['en', 'heavy chest and sweating'], ['en', 'squeezing in my chest and sweating'], ['en', 'tight chest and breathless'],
    ['en', 'crushing chest pain, sweating'], ['hi', 'seena bhaari lag raha hai, pasina aa raha hai'], ['hi', 'सीना भारी लग रहा है, पसीना आ रहा है'], ['hi', 'chhati bhaari hai, pasina']])('[%s] %s -> EMERGENCY', (lang, symptoms) => {
    expect(present(symptoms, lang)).toContain('chest_pain');
    expect(flagIds(run(lang, { ...BASE, symptoms }))).toContain('chest_pain_plus');
  });
});

describe('#7 benign fits and jerks are not a seizure', () => {
  it.each<[Lang, string]>([['en', 'i had a fit of laughter'], ['en', 'had a fit of anger'], ['en', 'fits of sneezing'], ['en', 'sneezing fits in the morning'], ['hi', 'hichki ke jhatke'], ['hi', 'हिचकी के झटके']])('[%s] %s -> no seizure', (lang, text) => {
    expect(present(text, lang)).not.toContain('seizure');
  });
  it.each<[Lang, string]>([['ta', 'fits vandhuchu'], ['en', 'had a fit this morning'], ['hi', 'jhatke aa rahe the, haath pair akad gaye'], ['hi', 'gaadi mein jhatke aane lage, behosh']])('[%s] %s -> seizure', (lang, text) => {
    expect(present(text, lang)).toContain('seizure');
  });
});

describe('#8 colloquial Tamil unresponsive reports', () => {
  it.each(['amma ezhundhirikka maatengaranga', 'ezhundhirikka maatenguraanga', 'kooptaa pathil illa', 'koopta pathil illa', 'அம்மா எழுந்திரிக்க மாட்டேங்கறாங்க', 'கூப்பிட்டா பதில் இல்ல'])('%s -> EMERGENCY unconscious', (text) => {
    expect(present(text, 'ta')).toContain('unconscious');
    expect(flagIds(run('ta', { ...BASE, symptoms: text }))).toContain('unconscious');
  });
  it('bare "pathil illa" about something else is not unconscious', () => {
    expect(present('doctor kitta irundhu pathil illa', 'ta')).not.toContain('unconscious');
  });
});

describe('#9 confusion: "doesn\'t recognise me", "enna nadakudhu nu puriyala"', () => {
  it.each<[Lang, string]>([['en', "she doesn't recognise me"], ['en', 'she does not know where she is'], ['en', 'not recognizing me'], ['ta', 'thalai suthudhu, enna nadakudhu nu puriyala'],
    ['ta', 'enna pesaranga nu theriyala'], ['ta', 'என்ன நடக்குதுன்னு புரியல']])('[%s] sugar 60 + %s -> EMERGENCY', (lang, symptoms) => {
    expect(present(symptoms, lang)).toContain('confusion');
    expect(flagIds(run(lang, { ...BASE, sugar: 'sugar 60', symptoms }))).toContain('hypo_symptomatic');
  });
});

describe('#10 Tamil / Hindi "fainted" said every day', () => {
  it.each<[Lang, string]>([['ta', 'அம்மா மயக்கம் ஆயிட்டாங்க'], ['ta', 'மயக்கமாகி விழுந்தாங்க'], ['ta', 'மயக்கம் வந்து கீழே விழுந்துட்டாங்க'], ['ta', 'mayakkam vandhu keezha vizhundhutaanga'],
    ['hi', 'चक्कर आकर गिर गई'], ['hi', 'चक्कर खाकर गिर पड़ीं'], ['hi', 'chakkar kha ke gir gayi']])('[%s] sugar 60 + %s -> EMERGENCY', (lang, symptoms) => {
    expect(present(symptoms, lang)).toContain('fainting');
    expect(flagIds(run(lang, { ...BASE, sugar: 'சாப்பாட்டுக்கு முன்னாடி 60', symptoms }))).toContain('hypo_symptomatic');
  });
  it('"மயக்கமாயிருக்கு" stays giddiness', () => {
    expect(present('மயக்கமாயிருக்கு', 'ta')).toEqual(['dizziness']);
  });
});

describe('#11 slurred speech and face droop wordings', () => {
  it.each<[Lang, string, string]>([['hi', 'सुबह से बोली लड़खड़ा रही है', 'slurred_speech'], ['hi', 'boli ladkhada rahi hai', 'slurred_speech'], ['ta', 'வார்த்தை குழறுது', 'slurred_speech'],
    ['ta', 'vaarthai sariya varala', 'slurred_speech'], ['hi', 'सुबह से चेहरा एक तरफ़ खिंच गया है', 'face_droop'], ['ta', 'முகம் ஒரு பக்கம் இழுத்துக்கிச்சு', 'face_droop'],
    ['ta', 'vaai oru pakkam izhuthurukku', 'face_droop']])('[%s] %s -> %s, EMERGENCY', (lang, symptoms, id) => {
    expect(present(symptoms, lang)).toContain(id);
    expect(flagIds(run(lang, { ...BASE, symptoms }))).toContain('stroke_sign');
  });
});

describe('#12 bn / kn labels read as nouns inside "{list} আছে" / "{list} ಇದೆ"', () => {
  const native = (id: string, l: Lang) => SYMPTOMS.find((s) => s.id === id)?.native?.[l] ?? "";
  it.each(['sugar_low_feeling', 'sugar_high_feeling', 'bp_high_feeling'])('bn %s is not a finite clause', (id) => {
    expect(native(id, 'bn')).not.toMatch(/হচ্ছে$|গেছে|বেড়েছে/);
  });
  it('kn breathless_rest is not a finite clause', () => {
    expect(native('breathless_rest', 'kn')).not.toMatch(/ತ್ತೆ$/);
  });
});

describe('#13 Tamil labels said back are recognised', () => {
  it.each([['சுகர் குறைஞ்ச மாதிரி இருக்கு', 'sugar_low_feeling'], ['sugar koranja maadhiri irukku', 'sugar_low_feeling'], ['bp ஏறின மாதிரி இருக்கு', 'bp_high_feeling'],
    ['bp erina maadhiri irukku', 'bp_high_feeling'], ['நெஞ்சு எரியுது', 'acidity'], ['nenju eriyudhu', 'acidity']])('%s -> %s', (text, id) => {
    expect(present(text, 'ta')).toContain(id);
  });
});

describe('#14 "yes" to "Any trouble today?" is not "no trouble"', () => {
  it.each<[Lang, string]>([['hi', 'haan'], ['hi', 'हाँ'], ['hi', 'haan hai'], ['hi', 'हाँ है'], ['en', 'yes'], ['en', 'yes I have some'], ['ta', 'ஆமா'], ['ta', 'ஆமா இருக்கு'], ['ta', 'irukku']])('[%s] %s -> no read-back (asked again)', (lang, text) => {
    expect(once(lang, 'symptoms', text).readback).toBeNull();
  });
  it.each<[Lang, string]>([['hi', 'nahi'], ['hi', 'kuch nahi'], ['ta', 'illa'], ['ta', 'ஒண்ணும் இல்ல'], ['en', 'no trouble'], ['en', 'nothing'], ['ta', 'nalla irukken'], ['ta', 'நல்லா இருக்கேன்'],
    ['hi', 'theek hoon'], ['hi', 'sab theek hai'], ['hi', 'ठीक हूँ'], ['en', "i'm fine"], ['en', 'all good']])('[%s] %s -> no symptoms, logged', (lang, text) => {
    const r = once(lang, 'symptoms', text);
    expect(r.readback).toEqual({ kind: 'symptoms', present: [], denied: [] });
    expect(r.session.checkin.triage.level).toBe('logged');
  });
  it('"haan, chakkar" still reads dizziness', () => {
    expect(once('hi', 'symptoms', 'haan, chakkar').readback).toMatchObject({ kind: 'symptoms', present: ['dizziness'] });
  });
});
