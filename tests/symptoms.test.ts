import { describe, it, expect } from 'vitest';
import { normalize, extractSymptoms, stripFillers } from '../src/symptoms';
import { SYMPTOMS, NEGATORS, FILLERS } from '../src/lexicon';
import { LANGS, type Lang } from '../src/types';
import fixtures from '../src/fixtures.json';

type SymFix = { lang: Lang; text: string; present: string[]; denied: string[] };
const symFix = fixtures.symptoms as SymFix[];

const sorted = (a: string[]) => [...new Set(a)].sort();
const present = (text: string, lang?: Lang) => sorted(extractSymptoms(text, lang).filter((h) => !h.negated).map((h) => h.id));
const denied = (text: string, lang?: Lang) => sorted(extractSymptoms(text, lang).filter((h) => h.negated).map((h) => h.id));

// Verdict words that must never appear in patient- or doctor-facing strings (SPEC §5).
export const BANNED_EN = /\b(safe|safely|normal|normally|fine)\b/i;
export const BANNED_NATIVE = ['சரியாக உள்ளது', 'பாதுகாப்பான', 'இயல்பு', 'सुरक्षित', 'ठीक है', 'सामान्य', 'নিরাপদ', 'স্বাভাবিক', 'సురక్షితం', 'సాధారణ', 'ಸುರಕ್ಷಿತ', 'ಸಾಮಾನ್ಯ', 'सुरक्षित', 'सामान्य'];

describe('normalize', () => {
  it('lowercases, NFC, collapses spaces, punctuation to space', () => {
    expect(normalize('  Chest   PAIN!!  ')).toBe('chest pain');
    expect(normalize('kaaichal-um, irukku.')).toBe('kaaichal um irukku');
    expect(normalize('सिर दर्द। चक्कर')).toBe('सिर दर्द चक्कर');
  });
  it('maps Indic digits to ASCII', () => {
    expect(normalize('१८०/९०')).toBe('180 90');
    expect(normalize('௧௮௦')).toBe('180');
    expect(normalize('১২০ ౧౦౦ ೧೨')).toBe('120 100 12');
  });
  it('strips nukta (precomposed and combining) and apostrophes', () => {
    expect(normalize('ज़्यादा')).toBe(normalize('ज्यादा'));
    expect(normalize('ज़्यादा')).not.toContain('़');
    expect(normalize('ड़')).toBe('ड');
    expect(normalize("can't breathe")).toBe('cant breathe');
  });
  it('maps chandrabindu to anusvara and drops zero-width joiners', () => {
    expect(normalize('साँस')).toBe(normalize('सांस'));
    expect(normalize('a‌b‍c')).toBe('abc');
  });
  it('is idempotent', () => {
    for (const s of ['நெஞ்சு வலி, மயக்கமா இருக்கு', 'सीने में दर्द!', "I don't have fever"]) expect(normalize(normalize(s))).toBe(normalize(s));
  });
});

describe('extractSymptoms: core behaviour', () => {
  it('detects Tanglish and Tamil-script headache, and its negation', () => {
    expect(present('thalai vali irukku', 'ta')).toEqual(['headache']);
    expect(denied('thalai vali illa', 'ta')).toEqual(['headache']);
    expect(present('thalai vali illa', 'ta')).toEqual([]);
    expect(denied('தலை வலி இல்லை', 'ta')).toEqual(['headache']);
    expect(denied('தலைவலி இல்ல', 'ta')).toEqual(['headache']);
  });
  it('allows Tamil agglutinated suffixes', () => {
    expect(present('மயக்கமா இருக்கு', 'ta')).toEqual(['dizziness']);
    expect(present('மயக்கம்லாம் வருது', 'ta')).toEqual(['dizziness']);
    expect(present('kaaichal-um irukku', 'ta')).toEqual(['fever']);
    expect(present('நெஞ்சுல வலிக்குது', 'ta')).toEqual(['chest_pain']);
    expect(denied('மயக்கமில்லை', 'ta')).toEqual(['dizziness']);
    expect(denied('thalai valikkala', 'ta')).toEqual(['headache']);
  });
  it('longest match wins', () => {
    expect(present('I have chest pain', 'en')).toEqual(['chest_pain']);
    expect(present('worst headache of my life', 'en')).toEqual(['severe_headache']);
    expect(present('mayakkam pottu vizhundhen', 'ta')).toEqual(['fainting']);
  });
  it('negation scope stays inside the clause', () => {
    expect(present('thalai vali illa, aana mayakkama irukku', 'ta')).toEqual(['dizziness']);
    expect(denied('thalai vali illa, aana mayakkama irukku', 'ta')).toEqual(['headache']);
    expect(present('sar dard nahi hai lekin chakkar aa raha hai', 'hi')).toEqual(['dizziness']);
    expect(present('no headache but chest pain', 'en')).toEqual(['chest_pain']);
    expect(denied('no headache but chest pain', 'en')).toEqual(['headache']);
    expect(present('chest pain no sweating', 'en')).toEqual(['chest_pain']);
    expect(denied('chest pain no sweating', 'en')).toEqual(['sweating']);
  });
  it('English negation applies before the cue, Indic after', () => {
    expect(denied("I don't have any fever", 'en')).toEqual(['fever']);
    expect(denied('no headache or dizziness', 'en')).toEqual(['dizziness', 'headache']);
    expect(denied('bukhar bilkul bhi nahi hai', 'hi')).toEqual(['fever']);
    expect(denied('बुखार नहीं है', 'hi')).toEqual(['fever']);
  });
  it('an affirmation between a symptom and a later negator stops the scope', () => {
    expect(present('thalai vali irukku mayakkam illa', 'ta')).toEqual(['headache']);
    expect(denied('thalai vali irukku mayakkam illa', 'ta')).toEqual(['dizziness']);
  });
  it('negators inside a cue do not negate neighbours ("not feeling well", "udambu sariyilla")', () => {
    expect(present('not feeling well, chest pain', 'en')).toEqual(['chest_pain', 'unwell']);
    expect(present('udambu sariyilla thalai suthudhu', 'ta')).toEqual(['dizziness', 'unwell']);
    expect(present('saans nahi aa rahi', 'hi')).toEqual(['breathless']);
  });
  it('the Hindi tag "na" is not a negator', () => {
    expect(present('seene mein dard hai na', 'hi')).toEqual(['chest_pain']);
  });
  it('dedupes by id and the last mention wins', () => {
    const hits = extractSymptoms('thalai vali irukku. illa illa, thalai vali illa', 'ta');
    expect(hits.filter((h) => h.id === 'headache')).toHaveLength(1);
    expect(hits[0].negated).toBe(true);
    expect(present('no fever. actually fever is there since morning', 'en')).toEqual(['fever']);
  });
  it('lang is a hint, never a filter: code-mixed English matches in every language', () => {
    for (const l of LANGS) {
      expect(present('chest pain', l)).toEqual(['chest_pain']);
      expect(present('BP high feeling', l)).toContain('bp_high_feeling');
    }
    expect(present('nenju vali', 'hi')).toEqual(['chest_pain']);
    expect(present('चक्कर आ रहा है')).toEqual(['dizziness']);
  });
  it('returns hit metadata: en, family, span as heard, source rules', () => {
    const [h] = extractSymptoms('Nenju VALI irukku', 'ta');
    expect(h).toMatchObject({ id: 'chest_pain', en: 'chest pain', family: 'cardio', negated: false, source: 'rules' });
    expect(h.span).toBe('Nenju VALI');
  });
  it('handles empty and symptom-free input', () => {
    expect(extractSymptoms('')).toEqual([]);
    expect(extractSymptoms('illa, onnum illa', 'ta')).toEqual([]);
    expect(extractSymptoms('nothing, all good today', 'en')).toEqual([]);
    expect(extractSymptoms('BP 180 by 90, sugar 210', 'en')).toEqual([]);
  });
  it('does not mistake look-alike words', () => {
    expect(present('I took a painkiller', 'en')).toEqual([]);
    expect(present('my fellow is here', 'en')).toEqual([]);
    expect(present('dard lag raha hai pair mein', 'hi')).not.toContain('anxiety');
    expect(present('dada ji aaye the', 'hi')).toEqual([]);
  });
});

describe('stripFillers', () => {
  it('removes fillers in order and keeps content', () => {
    const r = stripFillers('Um, so basically my head is paining, uh, since morning', 'en');
    expect(r.removed.map((x) => x.toLowerCase())).toEqual(['um', 'so', 'basically', 'uh']);
    expect(r.clean).toBe('my head is paining, since morning');
  });
  it('keeps "like" when it carries meaning', () => {
    expect(stripFillers('I feel like vomiting', 'en').clean).toBe('I feel like vomiting');
    expect(stripFillers('doctor-ku like English summary varanum', 'ta').removed).toEqual(['like']);
  });
  it('strips Tamil and Hindi fillers', () => {
    const t = stripFillers('adhu vandhu, thalai vali, apram mayakkam', 'ta');
    expect(t.removed).toEqual(['adhu vandhu', 'apram']);
    expect(t.clean).toBe('thalai vali, mayakkam');
    const h = stripFillers('matlab, haan toh sar mein dard hai yaani bahut', 'hi');
    expect(h.removed).toEqual(['matlab', 'haan toh', 'yaani']);
    expect(h.clean).toBe('sar mein dard hai bahut');
    expect(stripFillers('मतलब सिर में दर्द है', 'hi').clean).toBe('सिर में दर्द है');
  });
  it('is a no-op on clean text and on empty text', () => {
    expect(stripFillers('chest pain since morning', 'en')).toEqual({ clean: 'chest pain since morning', removed: [] });
    expect(stripFillers('')).toEqual({ clean: '', removed: [] });
  });
});

describe('lexicon', () => {
  const ids = SYMPTOMS.map((s) => s.id);
  const latin = /[a-z]/;
  const script: Record<Lang, RegExp> = { ta: /[஀-௿]/, hi: /[ऀ-ॿ]/, mr: /[ऀ-ॿ]/, bn: /[ঀ-৿]/, te: /[ఀ-౿]/, kn: /[ಀ-೿]/, en: /[a-z]/ };
  it('has ~70 unique snake_case ids', () => {
    expect(ids.length).toBeGreaterThanOrEqual(70);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
  });
  it('covers every symptom the rules in SPEC §6 depend on', () => {
    for (const id of ['chest_pain', 'sweating', 'arm_jaw_pain', 'breathless', 'breathless_rest', 'severe_headache', 'confusion', 'one_side_weakness', 'face_droop', 'slurred_speech', 'vision_loss', 'fainting', 'dizziness', 'vomiting', 'unconscious', 'seizure', 'vomit_blood', 'fever', 'foot_wound']) expect(ids).toContain(id);
  });
  it('first-class languages have cues for every id, in native script AND romanised', () => {
    for (const s of SYMPTOMS) {
      expect(s.cues.en?.length, `${s.id} en`).toBeGreaterThan(0);
      for (const l of ['ta', 'hi'] as Lang[]) {
        const c = s.cues[l] ?? [];
        expect(c.some((x) => script[l].test(x)), `${s.id} ${l} script`).toBe(true);
        expect(c.some((x) => latin.test(x)), `${s.id} ${l} romanised`).toBe(true);
      }
    }
  });
  it('supported languages have native-script cues for at least 30 ids', () => {
    for (const l of ['bn', 'te', 'kn', 'mr'] as Lang[]) {
      const n = SYMPTOMS.filter((s) => (s.cues[l] ?? []).some((x) => script[l].test(x))).length;
      expect(n, l).toBeGreaterThanOrEqual(30);
    }
  });
  it('cues are lowercase, trimmed and non-empty after normalising', () => {
    for (const s of SYMPTOMS) for (const cs of Object.values(s.cues)) for (const c of cs ?? []) {
      expect(c, `${s.id}: ${c}`).toBe(c.toLowerCase().trim());
      expect(normalize(c).length, `${s.id}: ${c}`).toBeGreaterThan(0);
    }
  });
  it('a cue never belongs to two different ids', () => {
    const seen = new Map<string, string>();
    for (const s of SYMPTOMS) for (const cs of Object.values(s.cues)) for (const raw of cs ?? []) {
      const c = normalize(raw);
      const prev = seen.get(c);
      expect(prev === undefined || prev === s.id, `"${c}" in ${prev} and ${s.id}`).toBe(true);
      seen.set(c, s.id);
    }
  });
  it('every cue, said alone, is detected as its own id', () => {
    for (const s of SYMPTOMS) for (const [l, cs] of Object.entries(s.cues)) for (const c of cs ?? []) {
      const got = extractSymptoms(c, l as Lang).map((h) => h.id);
      expect(got, `${l} "${c}"`).toContain(s.id);
    }
  }, 30_000);   // ~2,500 extractions; slow only on a loaded machine
  it('has negators and fillers for every language', () => {
    for (const l of LANGS) {
      expect(NEGATORS[l].length, l).toBeGreaterThan(0);
      expect(FILLERS[l].length, l).toBeGreaterThan(0);
    }
    expect(NEGATORS.ta).toEqual(expect.arrayContaining(['illa', 'illai', 'இல்லை', 'இல்ல']));
    expect(NEGATORS.hi).toEqual(expect.arrayContaining(['nahi', 'nahin', 'नहीं']));
    expect(FILLERS.ta).toEqual(expect.arrayContaining(['vandhu', 'adhu vandhu', 'apram']));
    expect(FILLERS.hi).toEqual(expect.arrayContaining(['matlab', 'yaani', 'haan toh']));
  });
  it('no label or native string contains a verdict word (safe/normal/fine)', () => {
    for (const s of SYMPTOMS) {
      expect(s.en, s.id).not.toMatch(BANNED_EN);
      for (const n of Object.values(s.native ?? {})) {
        expect(n ?? '', s.id).not.toMatch(BANNED_EN);
        for (const b of BANNED_NATIVE) expect(n ?? '', s.id).not.toContain(b);
      }
    }
  });
  it('has native labels for ta and hi on every id', () => {
    for (const s of SYMPTOMS) {
      expect(s.native?.ta, s.id).toBeTruthy();
      expect(s.native?.hi, s.id).toBeTruthy();
    }
  });
});

describe('fixtures (symptoms)', () => {
  const ids = new Set(SYMPTOMS.map((s) => s.id));
  it('meets the per-language counts', () => {
    const n = (l: Lang) => symFix.filter((f) => f.lang === l).length;
    for (const l of ['ta', 'hi', 'en'] as Lang[]) expect(n(l), l).toBeGreaterThanOrEqual(40);
    for (const l of ['bn', 'te', 'kn', 'mr'] as Lang[]) expect(n(l), l).toBeGreaterThanOrEqual(6);
    const ta = symFix.filter((f) => f.lang === 'ta');
    const taScript = ta.filter((f) => /[஀-௿]/.test(f.text)).length;
    expect(taScript).toBeGreaterThanOrEqual(15);
    expect(ta.length - taScript).toBeGreaterThanOrEqual(15);
    const hi = symFix.filter((f) => f.lang === 'hi');
    const hiScript = hi.filter((f) => /[ऀ-ॿ]/.test(f.text)).length;
    expect(hiScript).toBeGreaterThanOrEqual(15);
    expect(hi.length - hiScript).toBeGreaterThanOrEqual(15);
  });
  it('only uses known ids', () => {
    for (const f of symFix) for (const id of [...f.present, ...f.denied]) expect(ids.has(id), `${id} in "${f.text}"`).toBe(true);
  });
  for (const f of symFix) {
    it(`[${f.lang}] ${f.text}`, () => {
      expect({ present: present(f.text, f.lang), denied: denied(f.text, f.lang) }).toEqual({ present: sorted(f.present), denied: sorted(f.denied) });
    });
  }
});
