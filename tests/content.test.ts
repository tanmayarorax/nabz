import { describe, it, expect } from 'vitest';
import { LANGS, FIRST_CLASS, type Lang, type Profile, type Readback } from '../src/types';
import { SYMPTOMS } from '../src/lexicon';
import { UI, VOICE_LINES, VOICE_KEYS, LANG_NAME, DEMO, DEMO_IDS, fmt, readbackText, spokenReadback, askLine, medName, honorific, symptomLabel } from '../src/content';

// SPEC §5: words that never appear, in any language. Applied to EVERY string in every language,
// because code-mixed lines carry Latin and Indic words side by side.
const BANNED: RegExp[] = [
  /\bsafe\b/i, /\bsafely\b/i, /\bnormal\b/i, /\bfine\b/i, /\ball clear\b/i, /\ball good\b/i, /\bnothing to worry\b/i,
  /\btheek hai\b/i, /\bsab theek\b/i, /\bnormal hai\b/i, /\bnallaa? irukku\b/i,
  /சரியாக உள்ளது/, /பாதுகாப்பா/, /நார்மல்/, /சாதாரண/, /நல்லா இருக்கு/, /கவலை வேண்டாம்/,
  /सुरक्षित/, /सामान्य/, /नॉर्मल/, /नार्मल/, /ठीक/, /चिंता मत/, /चिंता न/,
  /নিরাপদ/, /স্বাভাবিক/, /নর্মাল/, /ঠিক আছে/,
  /సురక్షిత/, /సాధారణ/, /నార్మల్/, /బాగానే/,
  /ಸುರಕ್ಷಿತ/, /ಸಾಮಾನ್ಯ/, /ನಾರ್ಮಲ್/, /ಚೆನ್ನಾಗಿದೆ/,
];
// SPEC §5: never advise a dose change. The only medicine wording allowed is "ask your doctor before changing".
const DOSE_ADVICE: RegExp[] = [/\bdouble (the |your )?dose\b/i, /\bstop taking\b/i, /\bincrease (the |your )?dose\b/i, /\breduce (the |your )?dose\b/i, /\bskip (the |your )?(dose|tablet)\b/i];

const SCRIPT: Record<Lang, RegExp> = {
  ta: /[஀-௿]/, hi: /[ऀ-ॿ]/, en: /[A-Za-z]/, bn: /[ঀ-৿]/,
  te: /[ఀ-౿]/, kn: /[ಀ-೿]/, mr: /[ऀ-ॿ]/,
};

const placeholders = (s: string): string[] => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

function allStrings(): { where: string; text: string }[] {
  const out: { where: string; text: string }[] = [];
  for (const l of LANGS) {
    for (const [k, v] of Object.entries(UI[l])) out.push({ where: `UI.${l}.${k}`, text: v });
    for (const [k, v] of Object.entries(VOICE_LINES[l])) out.push({ where: `VOICE_LINES.${l}.${k}`, text: v });
    out.push({ where: `LANG_NAME.${l}`, text: LANG_NAME[l] });
  }
  for (const id of DEMO_IDS) for (const [k, v] of Object.entries(DEMO[id])) {
    for (const t of Array.isArray(v) ? v : [v]) out.push({ where: `DEMO.${id}.${k}`, text: String(t) });
  }
  return out;
}

const profile = (lang: Lang, extra: Partial<Profile> = {}): Profile => ({
  v: 1, lang, conditions: ['hypertension', 'diabetes'], createdAt: '2026-11-24T00:00:00.000Z',
  meds: [
    { id: 'm1', raw: 'amlong 5', generic: 'amlodipine', forCondition: 'hypertension' },
    { id: 'm2', raw: 'glycomet 500', generic: 'metformin', forCondition: 'diabetes' },
    { id: 'm3', raw: 'thyronorm', generic: 'levothyroxine', forCondition: 'thyroid' },
  ],
  ...extra,
});

describe('content: parity across all 7 languages', () => {
  it('every language has every UI key, non-empty', () => {
    const keys = Object.keys(UI.en).sort();
    expect(keys.length).toBeGreaterThan(60);
    for (const l of LANGS) {
      expect(Object.keys(UI[l]).sort(), l).toEqual(keys);
      for (const k of keys) expect(UI[l][k as keyof typeof UI.en].trim(), `${l}.${k}`).not.toBe('');
    }
  });

  it('placeholders match English in every UI string', () => {
    for (const l of LANGS) for (const k of Object.keys(UI.en) as (keyof typeof UI.en)[]) {
      expect(placeholders(UI[l][k]), `${l}.${k}`).toEqual(placeholders(UI.en[k]));
    }
  });

  it('every language has every voice line, non-empty, no placeholders (they are pre-rendered audio)', () => {
    for (const l of LANGS) {
      expect(Object.keys(VOICE_LINES[l]).sort(), l).toEqual([...VOICE_KEYS].sort());
      for (const k of VOICE_KEYS) {
        const line = VOICE_LINES[l][k];
        expect(line.trim(), `${l}.${k}`).not.toBe('');
        expect(placeholders(line), `${l}.${k}`).toEqual([]);
        expect(line.length, `${l}.${k} too long to sound natural`).toBeLessThan(220);
      }
    }
  });

  it('Indic strings are written in their own script (not English left untranslated)', () => {
    for (const l of LANGS) {
      if (l === 'en') continue;
      const lines = [...Object.values(VOICE_LINES[l]), UI[l].q_bp, UI[l].q_symptoms, UI[l].v_em_title, UI[l].v_lg_title, UI[l].yes, UI[l].no];
      for (const line of lines) expect(SCRIPT[l].test(line), `${l}: ${line}`).toBe(true);
    }
  });

  it('language names are native', () => {
    expect(LANG_NAME).toMatchObject({ ta: 'தமிழ்', hi: 'हिन्दी', en: 'English', bn: 'বাংলা', te: 'తెలుగు', kn: 'ಕನ್ನಡ', mr: 'मराठी' });
  });
});

describe('content: safety (SPEC §5)', () => {
  it('no banned verdict word appears in any string', () => {
    const bad = allStrings().flatMap(({ where, text }) => BANNED.filter((re) => re.test(text)).map((re) => `${where}: ${re} in "${text}"`));
    expect(bad).toEqual([]);
  });

  it('no dose-change advice; the medicine line is the allowed one', () => {
    const bad = allStrings().flatMap(({ where, text }) => DOSE_ADVICE.filter((re) => re.test(text)).map((re) => `${where}: ${re}`));
    expect(bad).toEqual([]);
    expect(UI.en.meds_note).toBe('Ask your doctor before changing medicines.');
  });

  it('hypoglycaemia first aid is the standard instruction in every language', () => {
    expect(UI.en.hypo_aid).toMatch(/3 spoons of sugar or glucose/);
    expect(UI.en.hypo_aid).toMatch(/15 minutes/);
    for (const l of LANGS) {
      expect(UI[l].hypo_aid, l).toMatch(/3/);
      expect(UI[l].hypo_aid, l).toMatch(/15/);
      expect(VOICE_LINES[l].hypo_aid, l).toMatch(/3|மூணு|तीन|তিন|మూడు|ಮೂರು/);
    }
  });

  it('emergency copy names 108 and the footer names 108 / 112 in every language', () => {
    for (const l of LANGS) {
      expect(UI[l].v_em_title + UI[l].v_em_call, l).toMatch(/108/);
      expect(UI[l].footer, l).toMatch(/108/);
      expect(UI[l].footer, l).toMatch(/112/);
      expect(VOICE_LINES[l].verdict_emergency, l).toMatch(/108/);
    }
  });
});

describe('content: demo scripts', () => {
  it('has ta, hi, en and the ta-red stroke path, each with every step answer', () => {
    expect([...DEMO_IDS].sort()).toEqual(['en', 'hi', 'ta', 'ta-red']);
    for (const id of DEMO_IDS) {
      const d = DEMO[id];
      for (const k of ['bp', 'sugar', 'meds_all', 'symptoms', 'yes', 'no'] as const) expect(String(d[k]).trim(), `${id}.${k}`).not.toBe('');
      expect(d.med.length, id).toBeGreaterThanOrEqual(2);
    }
    expect(DEMO['ta-red'].lang).toBe('ta');
  });

  // The demo speaks numbers as words, the way people say them. The parsers (engine-b) must read them exactly,
  // or the 90-second video shows a "didn't catch that". Fails until src/parse.ts lands.
  it('demo answers parse to the intended readings', async () => {
    const { parseBP, parseSugar } = await import('../src/parse');
    expect(parseBP(DEMO.ta.bp)).toMatchObject({ sys: 180, dia: 90 });
    expect(parseBP(DEMO['ta-red'].bp)).toMatchObject({ sys: 190, dia: 120 });
    expect(parseBP(DEMO.hi.bp)).toMatchObject({ sys: 150, dia: 90 });
    expect(parseBP(DEMO.en.bp)).toMatchObject({ sys: 152, dia: 94 });
    expect(parseSugar(DEMO.ta.sugar)).toEqual({ mgdl: 210, kind: 'fasting' });
    expect(parseSugar(DEMO.hi.sugar)).toEqual({ mgdl: 210, kind: 'post_meal' });
    expect(parseSugar(DEMO.en.sugar)).toEqual({ mgdl: 168, kind: 'fasting' });
  });

  it('the emergency demo reaches 108 at the BP step: the stroke signs are said with the BP (round 2)', async () => {
    const { applyAnswer, startCheckin, nextStep } = await import('../src/checkin');
    const s0 = startCheckin(profile('ta'), []);
    const step = nextStep(s0);
    expect(step?.id).toBe('bp');
    const r = applyAnswer(s0, step!, DEMO['ta-red'].bp);
    expect(r.session.checkin.triage.level).toBe('emergency');
  });
});

describe('content: fmt and read-backs', () => {
  it('fmt fills named placeholders and leaves unknown ones visible', () => {
    expect(fmt('{a} by {b}', { a: 180, b: 90 })).toBe('180 by 90');
    expect(fmt('{a} {zz}', { a: 1 })).toBe('1 {zz}');
  });

  it('BP read-back is "BP 180 by 90" in the first-class languages (voice assembles it from clips)', () => {
    const rb: Readback = { kind: 'bp', bp: { sys: 180, dia: 90 } };
    for (const l of FIRST_CLASS) expect(readbackText(rb, l, profile(l))).toBe('BP 180 by 90');
  });

  it('sugar read-back carries the number and the timing in the patient language', () => {
    const rb: Readback = { kind: 'sugar', sugar: { mgdl: 210, kind: 'fasting' } };
    expect(readbackText(rb, 'en', profile('en'))).toBe('Sugar 210, before food');
    expect(readbackText(rb, 'ta', profile('ta'))).toContain('210');
    expect(readbackText(rb, 'ta', profile('ta'))).toContain(UI.ta.kind_fasting);
    const random: Readback = { kind: 'sugar', sugar: { mgdl: 140, kind: 'random' } };
    expect(readbackText(random, 'en', profile('en'))).toBe('Sugar 140');
  });

  it('medicine read-backs name the medicine as heard', () => {
    expect(readbackText({ kind: 'med', medId: 'm1', taken: true }, 'en', profile('en'))).toBe('Amlong 5: taken');
    expect(readbackText({ kind: 'med', medId: 'm2', taken: false }, 'en', profile('en'))).toBe('Glycomet 500: not taken');
    expect(readbackText({ kind: 'meds_all', taken: true }, 'en', profile('en'))).toBe(UI.en.rb_meds_all_taken);
    expect(readbackText({ kind: 'med_list', meds: profile('en').meds.slice(0, 2), none: false }, 'en', profile('en'))).toBe('Amlong 5, Glycomet 500');
    expect(readbackText({ kind: 'med_list', meds: [], none: true }, 'ta', profile('ta'))).toBe(UI.ta.rb_med_list_none);
  });

  it('symptom read-back lists present first, then denied, never "undefined"', () => {
    const t = readbackText({ kind: 'symptoms', present: ['dizziness'], denied: ['headache'] }, 'en', profile('en'));
    expect(t).not.toMatch(/undefined/);
    expect(t.toLowerCase()).toContain('dizziness');
    expect(t.toLowerCase()).toContain('headache');
    expect(t.toLowerCase().indexOf('dizziness')).toBeLessThan(t.toLowerCase().indexOf('headache'));
    expect(readbackText({ kind: 'symptoms', present: [], denied: [] }, 'en', profile('en'))).toBe(UI.en.rb_symptoms_none);
  });

  it('symptom read-back says what is there, then what is not, with the negation after the noun (round 2)', () => {
    const l = (id: string, lang: Lang) => symptomLabel(id, lang).native;
    const rb: Readback = { kind: 'symptoms', present: ['dizziness'], denied: ['headache'] };
    expect(readbackText(rb, 'ta', profile('ta'))).toBe(`${l('dizziness', 'ta')} இருக்கு · ${l('headache', 'ta')} இல்ல`);
    expect(readbackText(rb, 'hi', profile('hi'))).toBe(`${l('dizziness', 'hi')} है · ${l('headache', 'hi')} नहीं है`);
    for (const lang of LANGS.filter((x) => x !== 'en')) {
      const denied = readbackText({ kind: 'symptoms', present: [], denied: ['headache'] }, lang, profile(lang));
      expect(denied.startsWith(l('headache', lang)), `${lang}: ${denied}`).toBe(true);
    }
  });

  it('no symptom label ends in the negator, so a denied read-back never says "not ... not" (round 3)', () => {
    for (const lang of LANGS.filter((x) => x !== 'en')) {
      const neg = UI[lang].rb_denied.replace('{list}', '').trim().split(/\s+/)[0];
      for (const id of SYMPTOMS.map((d) => d.id)) {
        const denied = readbackText({ kind: 'symptoms', present: [], denied: [id] }, lang, profile(lang));
        const label = symptomLabel(id, lang).native;
        // also the agglutinated form: Kannada ಹಸಿವಿಲ್ಲ ends in ಲ್ಲ, not ಇಲ್ಲ
        expect(label.endsWith(neg) || label.endsWith(neg.slice(1)), `${lang} ${id}: ${denied}`).toBe(false);
      }
    }
  });

  it('the share screen and the sound gate have their words in every language', () => {
    for (const lang of LANGS) {
      expect(UI[lang].share_open, lang).toBeTruthy();
      expect(UI[lang].demo_start, lang).toBeTruthy();
    }
  });

  it('conditions, phone and age/sex read-backs', () => {
    expect(readbackText({ kind: 'conditions', conditions: ['hypertension', 'diabetes'], none: false }, 'en', profile('en'))).toBe('BP, Sugar');
    expect(readbackText({ kind: 'conditions', conditions: [], none: true }, 'en', profile('en'))).toBe(UI.en.rb_conditions_none);
    expect(readbackText({ kind: 'phone', phone: '9840012345', name: 'Karthik' }, 'en', profile('en'))).toBe('Karthik · 98400 12345');
    expect(readbackText({ kind: 'age_sex', age: 72, sex: 'female' }, 'en', profile('en'))).toBe('72 years · Woman');
    expect(readbackText({ kind: 'age_sex', age: 72 }, 'en', profile('en'))).toBe('72 years');
    for (const l of LANGS) expect(readbackText({ kind: 'age_sex', age: 66, sex: 'male' }, l, profile(l)), l).toContain('66');
  });
});

describe('content: spoken read-backs (assembled from human number clips in ta/hi/en)', () => {
  it('BP and sugar use only clip words: BP, by, sugar, numbers and the "ok" joiner', () => {
    const bp: Readback = { kind: 'bp', bp: { sys: 180, dia: 90 } };
    const sg: Readback = { kind: 'sugar', sugar: { mgdl: 210, kind: 'fasting' } };
    expect(spokenReadback([bp], 'ta', profile('ta'))).toBe('BP 180 by 90, சரியா?');
    expect(spokenReadback([bp], 'hi', profile('hi'))).toBe('BP 180 by 90, सही है?');
    expect(spokenReadback([bp], 'en', profile('en'))).toBe('BP 180 by 90, right?');
    expect(spokenReadback([sg], 'ta', profile('ta'))).toBe('sugar 210, சரியா?');
    expect(spokenReadback([bp, sg], 'en', profile('en'))).toBe('BP 180 by 90, sugar 210, right?');
  });
  it('anything else (and the other languages) speaks the full read-back text', () => {
    const med: Readback = { kind: 'med', medId: 'm1', taken: true };
    expect(spokenReadback([med], 'en', profile('en'))).toBe('Amlong 5: taken, Is that right?');
    const bp: Readback = { kind: 'bp', bp: { sys: 150, dia: 90 } };
    expect(spokenReadback([bp], 'bn', profile('bn'))).toBe(`BP 150 by 90, ${UI.bn.is_that_right}`);
  });
});

describe('content: questions', () => {
  it('BP is asked with the honorific greeting line', () => {
    expect(askLine({ id: 'bp', kind: 'number' }, profile('ta', { sex: 'female', age: 72 }), 'ta').key).toBe('greet_f');
    expect(askLine({ id: 'bp', kind: 'number' }, profile('hi', { sex: 'male', age: 66 }), 'hi').key).toBe('greet_m');
    expect(askLine({ id: 'bp', kind: 'number' }, profile('en'), 'en').key).toBe('greet_x');
  });

  it('per-medicine questions use the BP / sugar tablet lines, else name the medicine', () => {
    const p = profile('ta');
    expect(askLine({ id: 'meds', kind: 'yesno', medId: 'm1' }, p, 'ta').key).toBe('ask_med_bp');
    expect(askLine({ id: 'meds', kind: 'yesno', medId: 'm2' }, p, 'ta').key).toBe('ask_med_sugar');
    const other = askLine({ id: 'meds', kind: 'yesno', medId: 'm3' }, p, 'en');
    expect(other.key).toBeUndefined();
    expect(other.text).toContain('Thyronorm');
    expect(askLine({ id: 'meds', kind: 'yesno' }, p, 'en').key).toBe('ask_meds_all');
  });

  it('every step id has a question and display text in every language', () => {
    const ids = ['onb_conditions', 'onb_meds', 'onb_family', 'onb_age_sex', 'bp', 'sugar', 'symptoms'] as const;
    for (const l of LANGS) for (const id of ids) {
      const a = askLine({ id, kind: 'free' }, profile(l), l);
      expect(a.display.trim(), `${l}.${id}`).not.toBe('');
      expect(a.text.trim(), `${l}.${id}`).not.toBe('');
    }
  });

  it('medName capitalises what was heard; honorific follows sex', () => {
    expect(medName({ id: 'x', raw: 'amlong 5' })).toBe('Amlong 5');
    expect(honorific(profile('ta', { sex: 'female' }))).toBe('f');
    expect(honorific(profile('ta', { sex: 'male' }))).toBe('m');
    expect(honorific(profile('ta'))).toBe('x');
  });
});

describe('Nabz never promises to tell anyone itself (SPEC: the patient taps send)', () => {
  it('onb_sub offers to help, not to inform family and doctor itself', () => {
    const selfTell: Partial<Record<Lang, RegExp>> = {
      ta: /சொல்லுவேன்/, hi: /बताऊँगी/, bn: /জানাব/, te: /చెప్తాను/, kn: /ತಿಳಿಸ್ತೀನಿ/, mr: /कळवेन/,
    };
    for (const [l, re] of Object.entries(selfTell)) expect(UI[l as Lang].onb_sub, l).not.toMatch(re);
  });
  it('English onb_sub and the Bengali family question do not say Nabz informs anyone itself', () => {
    expect(UI.en.onb_sub).not.toMatch(/I'll keep your family/);
    expect(UI.bn.q_onb_family).not.toMatch(/জানাব\?/);
    expect(VOICE_LINES.bn.ask_family).not.toMatch(/জানাব\?/);
  });
  it('Hindi and Marathi Nabz speak in the feminine everywhere', () => {
    expect(UI.hi.family_note).toMatch(/भेजती।$/);
    expect(UI.mr.b_no_voice).toMatch(/दाखवतेय\.$/);
  });
});

describe('on-screen lines match what is spoken (round 3)', () => {
  it('Tamil "say yes or no" on screen is the same sentence as the voice clip', () => {
    expect(UI.ta.say_yes_no).toBe(VOICE_LINES.ta.say_yes_no);
  });
  it('Hindi home card names what was done today', () => {
    expect(UI.hi.home_done).toBe('आज का check-in हो गया');
  });
});

describe('round 4: the EMERGENCY body never claims symptoms (a low sugar alone can trigger it)', () => {
  it('v_em_body is neutral in every language', () => {
    expect(UI.en.v_em_body).toBe("This needs help right away. Don't stay alone.");
    const symptomWord = /signs|symptom|அறிகுறி|लक्षण|লক্ষণ|లక్షణ|ಲಕ್ಷಣ/i;
    for (const l of LANGS) expect(UI[l].v_em_body, l).not.toMatch(symptomWord);
  });
});
