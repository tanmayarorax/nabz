import { describe, it, expect } from 'vitest';
import { assess, trendFlags, mergeAi, type AssessInput } from '../src/flags';
import { extractSymptoms } from '../src/symptoms';
import { SYMPTOMS } from '../src/lexicon';
import type { BP, Checkin, Lang, Level, Profile, Stats, Sugar, SymptomHit, Triage } from '../src/types';
import fixtures from '../src/fixtures.json';

const BANNED_EN = /\b(safe|safely|normal|normally|fine)\b/i;

const PAATI: Profile = {
  v: 1, lang: 'ta', age: 72, sex: 'female', conditions: ['hypertension', 'diabetes'], createdAt: '2026-10-01T08:00:00Z',
  meds: [
    { id: 'm1', raw: 'amlong 5', generic: 'amlodipine', strength: '5 mg', forCondition: 'hypertension' },
    { id: 'm2', raw: 'glycomet 500', generic: 'metformin', strength: '500 mg', forCondition: 'diabetes' },
  ],
};
const HTN_ONLY: Profile = { ...PAATI, conditions: ['hypertension'], meds: [PAATI.meds[0]] };
const TODAY = '2026-11-24';

const sym = (...ids: string[]): SymptomHit[] => ids.map((raw) => {
  const negated = raw.startsWith('!');
  const id = negated ? raw.slice(1) : raw;
  const d = SYMPTOMS.find((s) => s.id === id);
  if (!d) throw new Error(`unknown symptom ${id}`);
  return { id, en: d.en, family: d.family, span: id, negated, source: 'rules' };
});
const inp = (o: Partial<AssessInput>): AssessInput => ({ symptoms: [], profile: PAATI, history: [], medsTaken: {}, today: TODAY, ...o });
const bp = (sys: number, dia: number): BP => ({ sys, dia });
const sugar = (mgdl: number, kind: Sugar['kind'] = 'fasting'): Sugar => ({ mgdl, kind });
const ids = (t: Triage) => t.flags.map((f) => f.id).sort();
const day = (offset: number) => { const d = new Date(`${TODAY}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
const ck = (date: string, o: Partial<Checkin> = {}): Checkin => ({ v: 1, date, at: `${date}T09:00:00Z`, medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: true, ...o });

function allText(t: Triage): string[] { return t.flags.flatMap((f) => [f.en, ...f.because]); }

describe('assess: EMERGENCY rules (SPEC §6)', () => {
  it('BP >=180 or >=120 diastolic with a warning symptom', () => {
    for (const s of ['chest_pain', 'breathless', 'breathless_rest', 'severe_headache', 'confusion', 'one_side_weakness', 'face_droop', 'slurred_speech', 'vision_loss']) {
      const t = assess(inp({ bp: bp(182, 100), symptoms: sym(s) }));
      expect(t.level, s).toBe('emergency');
      expect(ids(t), s).toContain('bp_crisis_symptomatic');
    }
    expect(assess(inp({ bp: bp(150, 120), symptoms: sym('confusion') })).level).toBe('emergency');
    expect(ids(assess(inp({ bp: bp(179, 119), symptoms: sym('confusion') })))).toEqual(['bp_severe', 'red_flag_symptom']);   // below 180/120: no emergency, but dia >=110 and confusion is a red flag
    expect(assess(inp({ bp: bp(179, 109), symptoms: sym('confusion') })).level).toBe('check_today');   // round 3: a red-flag symptom alone is CHECK TODAY
    expect(assess(inp({ bp: bp(186, 100), symptoms: sym('headache') })).level).toBe('check_today');
  });
  it('the BP-crisis flag cites the reading and the symptom', () => {
    const f = assess(inp({ bp: bp(190, 120), symptoms: sym('severe_headache') })).flags.find((x) => x.id === 'bp_crisis_symptomatic')!;
    expect(f.level).toBe('emergency');
    expect(f.en).toContain('190/120');
    expect(f.en).toContain('severe headache');
    expect(f.because).toEqual(['bp>=180/120', 'severe_headache']);
  });
  it('any stroke sign on its own', () => {
    for (const s of ['one_side_weakness', 'face_droop', 'slurred_speech', 'vision_loss']) {
      const t = assess(inp({ symptoms: sym(s) }));
      expect(t.level, s).toBe('emergency');
      expect(ids(t), s).toEqual(['stroke_sign']);
    }
  });
  it('the ta-red demo path: stroke sign with BP 190/120 fires both', () => {
    expect(ids(assess(inp({ bp: bp(190, 120), symptoms: sym('face_droop') })))).toEqual(['bp_crisis_symptomatic', 'stroke_sign']);
  });
  it('chest pain with sweating, breathlessness or arm/jaw pain', () => {
    for (const s of ['sweating', 'breathless', 'breathless_rest', 'arm_jaw_pain']) {
      expect(ids(assess(inp({ symptoms: sym('chest_pain', s) }))), s).toEqual(['chest_pain_plus']);
    }
    expect(assess(inp({ symptoms: sym('chest_pain') })).level).toBe('check_today');   // round 3: chest pain alone is never LOGGED
    expect(assess(inp({ symptoms: sym('sweating', 'arm_jaw_pain') })).level).toBe('logged');
  });
  it('sugar <54, or <70 with confusion or fainting', () => {
    expect(ids(assess(inp({ sugar: sugar(53) })))).toEqual(['hypo_severe']);
    expect(assess(inp({ sugar: sugar(53) })).level).toBe('emergency');
    expect(ids(assess(inp({ sugar: sugar(65), symptoms: sym('confusion') })))).toEqual(['hypo_symptomatic']);
    expect(ids(assess(inp({ sugar: sugar(69, 'random'), symptoms: sym('fainting') })))).toEqual(['hypo_symptomatic']);
    expect(ids(assess(inp({ sugar: sugar(70), symptoms: sym('confusion') })))).toEqual(['red_flag_symptom']);   // not a hypo rule, but confusion is a red flag
  });
  it('sugar >400 with vomiting, confusion or breathlessness', () => {
    for (const s of ['vomiting', 'confusion', 'breathless']) expect(ids(assess(inp({ sugar: sugar(420, 'random'), symptoms: sym(s) }))), s).toEqual(['hyper_crisis']);
    expect(ids(assess(inp({ sugar: sugar(400, 'random'), symptoms: sym('vomiting') })))).toEqual(['hyper']);
    expect(ids(assess(inp({ sugar: sugar(420, 'random') })))).toEqual(['hyper']);
  });
  it('unconscious, seizure, vomiting blood', () => {
    for (const s of ['unconscious', 'seizure', 'vomit_blood']) {
      const t = assess(inp({ symptoms: sym(s) }));
      expect(t.level, s).toBe('emergency');
      expect(ids(t), s).toEqual([s]);
    }
  });
});

describe('assess: CHECK TODAY rules', () => {
  it('a red-flag symptom with no EMERGENCY rule met (round 3: chest pain alone never ends as LOGGED)', () => {
    for (const [lang, text] of [['en', 'chest pain since morning'], ['hi', 'seene mein dard hai'], ['ta', 'நெஞ்சு வலிக்குது']] as [Lang, string][]) {
      const t = assess(inp({ bp: bp(130, 80), symptoms: extractSymptoms(text, lang) }));
      expect({ level: t.level, flags: ids(t) }, `${lang}: ${text}`).toEqual({ level: 'check_today', flags: ['red_flag_symptom'] });
    }
    for (const s of ['breathless', 'breathless_rest', 'severe_headache', 'confusion', 'fainting']) expect(ids(assess(inp({ symptoms: sym(s) }))), s).toEqual(['red_flag_symptom']);
    expect(ids(assess(inp({ symptoms: sym('chest_pain', 'sweating') })))).toEqual(['chest_pain_plus']);   // an EMERGENCY replaces it
    expect(assess(inp({ symptoms: sym('headache') })).level).toBe('logged');
  });
  it('blurred vision at BP >=180/120 is a BP-crisis EMERGENCY; bp_severe text names no warning-symptom claim', () => {
    const t = assess(inp({ bp: bp(200, 120), symptoms: sym('blurred_vision') }));
    expect({ level: t.level, flags: ids(t) }).toEqual({ level: 'emergency', flags: ['bp_crisis_symptomatic'] });
    expect(assess(inp({ bp: bp(180, 90), symptoms: sym('dizziness') })).flags[0].en).toBe('BP 180/90 (≥180/110), no emergency signs reported');
  });
  it('BP >=180/110 without warning symptoms', () => {
    for (const b of [bp(180, 90), bp(150, 110), bp(200, 115)]) {
      const t = assess(inp({ bp: b }));
      expect(t.level, `${b.sys}/${b.dia}`).toBe('check_today');
      expect(ids(t)).toEqual(['bp_severe']);
    }
    expect(assess(inp({ bp: bp(179, 109) })).level).toBe('logged');
  });
  it('BP <90/60 with dizziness or fainting', () => {
    expect(ids(assess(inp({ bp: bp(85, 55), symptoms: sym('dizziness') })))).toEqual(['bp_low_symptomatic']);
    expect(ids(assess(inp({ bp: bp(100, 58), symptoms: sym('fainting') })))).toEqual(['bp_low_symptomatic', 'red_flag_symptom']);
    expect(assess(inp({ bp: bp(85, 55) })).level).toBe('logged');
    expect(assess(inp({ bp: bp(95, 65), symptoms: sym('dizziness') })).level).toBe('logged');
  });
  it('sugar 54-69 (first aid)', () => {
    for (const m of [54, 60, 69]) expect(ids(assess(inp({ sugar: sugar(m) }))), String(m)).toEqual(['hypo']);
    expect(assess(inp({ sugar: sugar(54) })).level).toBe('check_today');
  });
  it('sugar >300', () => {
    expect(ids(assess(inp({ sugar: sugar(301, 'post_meal') })))).toEqual(['hyper']);
    expect(assess(inp({ sugar: sugar(300, 'post_meal') })).level).toBe('logged');
  });
  it('fever for 3+ days in a diabetic (history or stated duration)', () => {
    const hist = [ck(day(-2), { symptoms: sym('fever') }), ck(day(-1), { symptoms: sym('fever') })];
    expect(ids(assess(inp({ symptoms: sym('fever'), history: hist })))).toEqual(['fever_3d_diabetic']);
    expect(assess(inp({ symptoms: sym('fever'), history: hist, profile: HTN_ONLY })).level).toBe('logged');
    expect(assess(inp({ symptoms: sym('fever'), history: [hist[1]] })).level).toBe('logged');
    expect(assess(inp({ symptoms: sym('fever'), history: [ck(day(-3), { symptoms: sym('fever') }), hist[1]] })).level).toBe('logged');
    expect(assess(inp({ symptoms: sym('!fever'), history: hist })).level).toBe('logged');
    expect(assess(inp({ symptoms: sym('fever'), history: [ck(day(-2), { symptoms: sym('!fever') }), hist[1]] })).level).toBe('logged');
    expect(ids(assess(inp({ symptoms: sym('fever'), feverDays: 4 })))).toEqual(['fever_3d_diabetic']);
    expect(assess(inp({ symptoms: sym('fever'), feverDays: 2 })).level).toBe('logged');
  });
  it('foot wound in a diabetic', () => {
    expect(ids(assess(inp({ symptoms: sym('foot_wound') })))).toEqual(['foot_wound_diabetic']);
    expect(assess(inp({ symptoms: sym('foot_wound'), profile: HTN_ONLY })).level).toBe('logged');
  });
});

describe('assess: missed meds for 3+ consecutive days (history + today)', () => {
  const miss = { m1: false, m2: true };
  it('fires on 3 consecutive missed days including today', () => {
    const t = assess(inp({ medsTaken: miss, history: [ck(day(-2), { medsTaken: { m1: false, m2: false } }), ck(day(-1), { medsTaken: miss })] }));
    expect(ids(t)).toEqual(['missed_meds_3d']);
    expect(t.level).toBe('check_today');
    expect(t.flags[0].en).toContain('amlodipine');
  });
  it('does not fire when today is taken, a day is missing, or a past day was taken', () => {
    const h = [ck(day(-2), { medsTaken: miss }), ck(day(-1), { medsTaken: miss })];
    expect(assess(inp({ medsTaken: { m1: true, m2: true }, history: h })).level).toBe('logged');
    expect(assess(inp({ medsTaken: {}, history: h })).level).toBe('logged');
    expect(assess(inp({ medsTaken: miss, history: [ck(day(-3), { medsTaken: miss }), ck(day(-1), { medsTaken: miss })] })).level).toBe('logged');
    expect(assess(inp({ medsTaken: miss, history: [ck(day(-2), { medsTaken: { m1: true, m2: true } }), ck(day(-1), { medsTaken: miss })] })).level).toBe('logged');
  });
  it('ignores a history entry dated today (the in-progress check-in)', () => {
    expect(assess(inp({ medsTaken: miss, history: [ck(day(-1), { medsTaken: miss }), ck(TODAY, { medsTaken: miss })] })).level).toBe('logged');
  });
  it('defaults today to the local date when not given', () => {
    const now = new Date();
    const local = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const back = (n: number) => { const d = new Date(now); d.setDate(d.getDate() - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    expect(local).toBe(back(0));
    const t = assess({ symptoms: [], profile: PAATI, medsTaken: miss, history: [ck(back(2), { medsTaken: miss }), ck(back(1), { medsTaken: miss })] });
    expect(ids(t)).toEqual(['missed_meds_3d']);
  });
});

describe('assess: general', () => {
  it('nothing reported -> logged with no flags', () => {
    expect(assess(inp({}))).toEqual({ level: 'logged', flags: [] });
    expect(assess(inp({ bp: bp(150, 92), sugar: sugar(180), medsTaken: { m1: true, m2: true }, symptoms: sym('headache', 'tiredness') }))).toEqual({ level: 'logged', flags: [] });
  });
  it('uses non-negated symptoms only', () => {
    expect(assess(inp({ symptoms: sym('!face_droop', '!seizure') })).level).toBe('logged');
    expect(assess(inp({ bp: bp(190, 110), symptoms: sym('!chest_pain') })).level).toBe('check_today');
    expect(assess(inp({ symptoms: sym('chest_pain', '!sweating') })).level).toBe('check_today');   // the denied sweating does not make it EMERGENCY; the chest pain is still a red flag
  });
  it('emergency flags come before check_today flags, and level is the highest', () => {
    const t = assess(inp({ bp: bp(185, 100), sugar: sugar(320, 'random'), symptoms: sym('seizure') }));
    expect(t.level).toBe('emergency');
    expect(t.flags.map((f) => f.level)).toEqual(['emergency', 'check_today', 'check_today']);
  });
  it('the BP-crisis emergency replaces the plain bp_severe flag', () => {
    expect(ids(assess(inp({ bp: bp(200, 120), symptoms: sym('chest_pain') })))).toEqual(['bp_crisis_symptomatic']);
  });
});

describe('mergeAi', () => {
  const levels: Triage[] = [
    { level: 'logged', flags: [] },
    { level: 'check_today', flags: [{ id: 'hyper', level: 'check_today', en: 'Sugar 320 mg/dL (>300)', because: ['sugar>300'] }] },
    { level: 'emergency', flags: [{ id: 'seizure', level: 'emergency', en: 'Seizure reported', because: ['seizure'] }] },
  ];
  const rank: Record<Level, number> = { logged: 0, check_today: 1, emergency: 2 };
  it('raises logged to check_today only, with an AI-marked flag', () => {
    const t = mergeAi(levels[0], true, 'Says breathing feels heavy at night');
    expect(t.level).toBe('check_today');
    expect(t.flags).toHaveLength(1);
    expect(t.flags[0]).toMatchObject({ id: 'ai_concern', level: 'check_today', because: ['ai'] });
    expect(t.flags[0].en).toContain('breathing feels heavy');
  });
  it('never creates emergency and never lowers, for every input', () => {
    for (const r of levels) for (const ai of [true, false]) for (const reason of [undefined, '', 'x', 'EMERGENCY call 108']) {
      const t = mergeAi(r, ai, reason);
      expect(rank[t.level]).toBeGreaterThanOrEqual(rank[r.level]);
      if (r.level !== 'emergency') expect(t.level).not.toBe('emergency');
      expect(t.flags.filter((f) => f.level === 'emergency')).toEqual(r.flags.filter((f) => f.level === 'emergency'));
      for (const f of r.flags) expect(t.flags).toContainEqual(f);
    }
  });
  it('does nothing when the AI has no concern', () => {
    for (const r of levels) expect(mergeAi(r, false, 'whatever')).toEqual(r);
  });
  it('does not mutate its input', () => {
    const r: Triage = { level: 'logged', flags: [] };
    mergeAi(r, true, 'x');
    expect(r).toEqual({ level: 'logged', flags: [] });
  });
  it('drops an AI reason that contains a verdict word', () => {
    const t = mergeAi(levels[0], true, 'BP looks normal but she sounds unwell');
    expect(t.flags[0].en).not.toMatch(BANNED_EN);
  });
});

describe('trendFlags (doctor view)', () => {
  const base: Omit<Stats, 'trendFlags'> = { days: 30, checkins: 30, streak: 5, bpHighCount: 0, hypoCount: 0, adherence: { m1: 0.9, m2: 0.95 }, symptomDays: {} };
  const hist = (n: number, f: (i: number) => Partial<Checkin>) => Array.from({ length: n }, (_, i) => ck(day(i - n + 1), f(i)));
  it('7-day average BP >=160/100', () => {
    const h = hist(7, () => ({ bp: bp(165, 95) }));
    const t = trendFlags(h, PAATI, { ...base, bpAvg7: bp(165, 95) });
    expect(t.map((x) => x.id)).toEqual(['bp_avg7_high']);
    expect(t[0].en).toContain('165/95');
    expect(trendFlags(h, PAATI, { ...base, bpAvg7: bp(150, 100) }).map((x) => x.id)).toEqual(['bp_avg7_high']);
    expect(trendFlags(h, PAATI, { ...base, bpAvg7: bp(159, 99) })).toEqual([]);
  });
  it('3+ readings >=180/110 in 30 days, with since', () => {
    const h = hist(30, (i) => ({ bp: i % 9 === 1 ? bp(184, 100) : bp(150, 90) }));
    const t = trendFlags(h, PAATI, base);
    expect(t.map((x) => x.id)).toEqual(['bp_high_repeat']);
    expect(t[0].en).toMatch(/^4 BP readings/);
    expect(t[0].since).toBe(h[1].date);
    expect(trendFlags(hist(30, (i) => ({ bp: i < 2 ? bp(190, 100) : bp(150, 90) })), PAATI, base)).toEqual([]);
  });
  it('only counts the last 30 days', () => {
    const old = hist(60, (i) => ({ bp: i < 20 ? bp(190, 115) : bp(150, 90) }));
    expect(trendFlags(old, PAATI, base)).toEqual([]);
  });
  it('2+ sugars <70 in 30 days', () => {
    const h = hist(30, (i) => ({ sugar: sugar(i === 4 || i === 20 ? 62 : 140) }));
    expect(trendFlags(h, PAATI, base).map((x) => x.id)).toEqual(['hypo_repeat']);
  });
  it('adherence <80%, one flag per medicine, named by generic', () => {
    const t = trendFlags([], PAATI, { ...base, adherence: { m1: 0.83, m2: 0.7 } });
    expect(t.map((x) => x.id)).toEqual(['low_adherence_m2']);
    expect(t[0].en).toBe('Adherence metformin 70% (<80%)');
  });
  it('empty history gives no flags', () => {
    expect(trendFlags([], PAATI, base)).toEqual([]);
  });
});

type AssessFix = { lang: Lang; text: string; bp?: BP; sugar?: Sugar; level: Level; flags: string[] };
const assessFix = fixtures.assess as AssessFix[];

describe('fixtures (assess)', () => {
  it('meets the per-language counts', () => {
    for (const l of ['ta', 'hi', 'en'] as Lang[]) expect(assessFix.filter((f) => f.lang === l).length, l).toBeGreaterThanOrEqual(20);
    for (const l of ['bn', 'te', 'kn', 'mr'] as Lang[]) expect(assessFix.filter((f) => f.lang === l).length, l).toBeGreaterThanOrEqual(3);
  });
  for (const f of assessFix) {
    it(`[${f.lang}] ${f.text}${f.bp ? ` BP ${f.bp.sys}/${f.bp.dia}` : ''}${f.sugar ? ` sugar ${f.sugar.mgdl}` : ''}`, () => {
      const t = assess(inp({ bp: f.bp, sugar: f.sugar, symptoms: extractSymptoms(f.text, f.lang) }));
      expect({ level: t.level, flags: ids(t) }).toEqual({ level: f.level, flags: [...f.flags].sort() });
    });
  }
});

describe('safety: no verdict words in any flag text', () => {
  it('holds across every rule and fixture', () => {
    const out: string[] = [];
    const allIds = SYMPTOMS.map((s) => s.id);
    for (const s of allIds) for (const b of [undefined, bp(190, 125), bp(85, 55), bp(182, 112)]) for (const g of [undefined, sugar(40), sugar(65), sugar(450), sugar(320)]) {
      out.push(...allText(assess(inp({ bp: b, sugar: g, symptoms: sym(s) }))));
    }
    for (const f of assessFix) out.push(...allText(assess(inp({ bp: f.bp, sugar: f.sugar, symptoms: extractSymptoms(f.text, f.lang) }))));
    out.push(...allText(assess(inp({ medsTaken: { m1: false }, history: [ck(day(-2), { medsTaken: { m1: false } }), ck(day(-1), { medsTaken: { m1: false } })] }))));
    out.push(...trendFlags([], PAATI, { days: 30, checkins: 30, streak: 1, bpHighCount: 0, hypoCount: 0, adherence: { m1: 0.5, m2: 0.1 }, symptomDays: {}, bpAvg7: bp(170, 105) }).map((t) => t.en));
    expect(out.length).toBeGreaterThan(100);
    for (const s of out) expect(s).not.toMatch(BANNED_EN);
  });
});
