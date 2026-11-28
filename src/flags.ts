// Deterministic alert rules (SPEC §6). Never returns a "safe"/"normal" level.
import type { BP, Checkin, Flag, Profile, Stats, Sugar, SymptomHit, Triage, TrendFlag } from './types.js';
import { SYMPTOMS } from './lexicon.js';

export interface AssessInput {
  bp?: BP; sugar?: Sugar; symptoms: SymptomHit[]; profile: Profile; history: Checkin[]; medsTaken: Record<string, boolean>;
  /** Patient's local date YYYY-MM-DD; defaults to the device's local date. Used for the consecutive-day rules. */
  today?: string;
  /** Fever duration the patient stated today ("3 naala kaaichal"), e.g. from parse.parseDuration. */
  feverDays?: number;
  /** A systolic said with no diastolic ("BP 200"); used only when bp is absent. */
  sysOnly?: number;
}

const BP_WARNING = ['chest_pain', 'breathless', 'breathless_rest', 'severe_headache', 'confusion', 'one_side_weakness', 'face_droop', 'slurred_speech', 'vision_loss', 'blurred_vision', 'stroke_suspected'];
const STROKE = ['one_side_weakness', 'face_droop', 'slurred_speech', 'vision_loss', 'stroke_suspected'];   // stroke_suspected: the family names it ("stroke aaya")
const CHEST_PLUS = ['sweating', 'breathless', 'breathless_rest', 'arm_jaw_pain'];
const HYPO_SYMPTOMS = ['confusion', 'fainting', 'unconscious'];
const HYPER_SYMPTOMS = ['vomiting', 'confusion', 'breathless', 'breathless_rest'];
const BP_LOW_SYMPTOMS = ['dizziness', 'fainting'];
/** Red-flag symptoms that need a doctor today even when no EMERGENCY rule fires (chest pain alone must never end as LOGGED). */
const RED_FLAG = ['chest_pain', 'breathless', 'breathless_rest', 'severe_headache', 'confusion', 'fainting', 'one_side_weakness_local'];

const LABEL = new Map(SYMPTOMS.map((s) => [s.id, s.en]));
const label = (id: string) => LABEL.get(id) ?? id.replace(/_/g, ' ');
const list = (ids: string[]) => ids.map(label).join(', ');

function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const present = (hits: SymptomHit[]) => new Set(hits.filter((h) => !h.negated).map((h) => h.id));
const missedAny = (m: Record<string, boolean>) => Object.values(m).some((v) => v === false);

/** How many consecutive days, ending today, satisfy `today` and then `past(checkin)` for each earlier day. */
function streakBack(today: string, history: Checkin[], todayHit: boolean, past: (c: Checkin) => boolean): number {
  if (!todayHit) return 0;
  const byDate = new Map<string, Checkin>();
  for (const c of history) if (c.date !== today) byDate.set(c.date, c);   // a history entry dated today is the in-progress one
  let n = 1;
  for (let d = addDays(today, -1); ; d = addDays(d, -1)) {
    const c = byDate.get(d);
    if (!c || !past(c)) return n;
    n++;
  }
}

/** sugar < x, counting "below x" (she said the bound itself) as under it. */
export const sugarBelow = (s: Sugar, x: number) => s.mgdl < x || (s.cmp === 'below' && s.mgdl <= x);
/** sugar > x, counting "above x" as over it. */
export const sugarAbove = (s: Sugar, x: number) => s.mgdl > x || (s.cmp === 'above' && s.mgdl >= x);

/** Today's triage from readings + symptoms + recent history (missed-meds rule uses history). */
export function assess(input: AssessInput): Triage {
  const { bp, sugar, profile } = input;
  const has = present(input.symptoms);
  const any = (ids: string[]) => ids.filter((id) => has.has(id));
  const diabetic = profile.conditions.includes('diabetes');
  const today = input.today ?? localDate();
  const em: Flag[] = [];
  const ct: Flag[] = [];
  const E = (id: string, en: string, because: string[]) => em.push({ id, level: 'emergency', en, because });
  const C = (id: string, en: string, because: string[]) => ct.push({ id, level: 'check_today', en, because });

  // ---- BP
  const sys = bp?.sys ?? input.sysOnly;
  if (sys !== undefined) {
    const dia = bp?.dia;   // undefined: only the top number was said ("BP 200"); the systolic alone is enough for these rules
    const r = `${sys}/${dia ?? '?'}`;
    const warn = any(BP_WARNING);
    if ((sys >= 180 || (dia ?? 0) >= 120) && warn.length) E('bp_crisis_symptomatic', `BP ${r} (≥180/120) with ${list(warn)}`, ['bp>=180/120', ...warn]);
    else if (sys >= 180 || (dia ?? 0) >= 110) C('bp_severe', `BP ${r} (≥180/110), no emergency signs reported`, ['bp>=180/110']);
    const low = any(BP_LOW_SYMPTOMS);
    if ((sys < 90 || (dia !== undefined && dia < 60)) && low.length) C('bp_low_symptomatic', `BP ${r} (<90/60) with ${list(low)}`, ['bp<90/60', ...low]);
  }
  // ---- symptoms alone
  const stroke = any(STROKE);
  if (stroke.length) E('stroke_sign', `Stroke warning sign reported: ${list(stroke)}`, stroke);
  if (has.has('chest_pain')) {
    const plus = any(CHEST_PLUS);
    if (plus.length) E('chest_pain_plus', `Chest pain with ${list(plus)}`, ['chest_pain', ...plus]);
  }
  if (has.has('unconscious')) E('unconscious', 'Reported unconscious or unresponsive', ['unconscious']);
  if (has.has('seizure')) E('seizure', 'Seizure reported', ['seizure']);
  if (has.has('vomit_blood')) E('vomit_blood', 'Vomiting blood reported', ['vomit_blood']);
  // ---- sugar
  if (sugar) {
    const g = `${sugar.cmp ? `${sugar.cmp} ` : ''}${sugar.mgdl}`;   // "below 70": she said a bound, show it as said
    const hypoSym = any(HYPO_SYMPTOMS);
    const hyperSym = any(HYPER_SYMPTOMS);
    if (sugarBelow(sugar, 54)) E('hypo_severe', `Sugar ${g} mg/dL (<54)${hypoSym.length ? ` with ${list(hypoSym)}` : ''}`, ['sugar<54', ...hypoSym]);
    else if (sugarBelow(sugar, 70) && hypoSym.length) E('hypo_symptomatic', `Sugar ${g} mg/dL (<70) with ${list(hypoSym)}`, ['sugar<70', ...hypoSym]);
    else if (sugarBelow(sugar, 70)) C('hypo', `Sugar ${g} mg/dL (54–69); hypoglycaemia first-aid steps shown`, ['sugar<70']);
    if (sugarAbove(sugar, 400) && hyperSym.length) E('hyper_crisis', `Sugar ${g} mg/dL (>400) with ${list(hyperSym)}`, ['sugar>400', ...hyperSym]);
    else if (sugarAbove(sugar, 300)) C('hyper', `Sugar ${g} mg/dL (>300)`, ['sugar>300']);
  }
  // ---- red-flag symptom with no EMERGENCY rule met (after every EMERGENCY rule above)
  const rf = any(RED_FLAG);
  if (rf.length && !em.length) C('red_flag_symptom', `Red-flag symptom reported: ${list(rf)}`, rf);
  // ---- diabetic rules
  if (diabetic && has.has('fever')) {
    const days = Math.max(input.feverDays ?? 0, streakBack(today, input.history, true, (c) => present(c.symptoms).has('fever')));
    if (days >= 3) C('fever_3d_diabetic', `Fever for ${days} days in a person with diabetes`, ['fever>=3d', 'diabetes']);
  }
  if (diabetic && has.has('foot_wound')) C('foot_wound_diabetic', 'Foot wound in a person with diabetes', ['foot_wound', 'diabetes']);
  // ---- adherence (family nudge)
  const missedDays = streakBack(today, input.history, missedAny(input.medsTaken), (c) => missedAny(c.medsTaken));
  if (missedDays >= 3) {
    const names = Object.entries(input.medsTaken).filter(([, t]) => t === false)
      .map(([id]) => { const m = profile.meds.find((x) => x.id === id); return m?.generic ?? m?.raw ?? id; });
    C('missed_meds_3d', `Missed medicines ${missedDays} days running: ${names.join(', ')}`, ['missed_meds>=3d', ...Object.keys(input.medsTaken).filter((k) => input.medsTaken[k] === false)]);
  }

  const flags = [...em, ...ct];
  return { level: em.length ? 'emergency' : ct.length ? 'check_today' : 'logged', flags };
}

/** Doctor-view trend flags over a history window (SPEC §6 trend flags). stats is computed by history.ts. */
export function trendFlags(history: Checkin[], profile: Profile, stats: Omit<Stats, 'trendFlags'>): TrendFlag[] {
  const out: TrendFlag[] = [];
  const a7 = stats.bpAvg7;
  if (a7 && (a7.sys >= 160 || a7.dia >= 100)) out.push({ id: 'bp_avg7_high', en: `7-day average BP ${Math.round(a7.sys)}/${Math.round(a7.dia)} (≥160/100)` });

  const dates = history.map((c) => c.date).sort();
  if (dates.length) {
    const from = addDays(dates[dates.length - 1], -29);   // the 30 days ending at the latest check-in
    const win = history.filter((c) => c.date >= from).sort((a, b) => a.date.localeCompare(b.date));
    const high = win.filter((c) => c.bp && (c.bp.sys >= 180 || c.bp.dia >= 110));
    if (high.length >= 3) out.push({ id: 'bp_high_repeat', en: `${high.length} BP readings ≥180/110 in 30 days`, since: high[0].date });
    const hypo = win.filter((c) => c.sugar && sugarBelow(c.sugar, 70));
    if (hypo.length >= 2) out.push({ id: 'hypo_repeat', en: `${hypo.length} sugar readings <70 mg/dL in 30 days`, since: hypo[0].date });
  }

  for (const m of profile.meds) {
    const a = stats.adherence[m.id];
    if (a !== undefined && a < 0.8) out.push({ id: `low_adherence_${m.id}`, en: `Adherence ${m.generic ?? m.raw} ${Math.round(a * 100)}% (<80%)` });
  }
  return out;
}

const VERDICT_WORDS = /\b(safe|safely|normal|normally|fine)\b/i;

/** Merge an AI opinion: may raise 'logged' -> 'check_today' only; never creates emergency; never lowers. */
export function mergeAi(rule: Triage, aiCheckToday: boolean, reasonEn?: string): Triage {
  if (!aiCheckToday || rule.level === 'emergency') return rule;
  const reason = reasonEn?.trim();
  const en = reason && !VERDICT_WORDS.test(reason) ? `AI-flagged: ${reason.slice(0, 160)}` : 'AI-flagged concern in what the patient said';
  return { level: 'check_today', flags: [...rule.flags, { id: 'ai_concern', level: 'check_today', en, because: ['ai'] }] };
}
