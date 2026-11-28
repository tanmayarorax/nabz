// Step engine for onboarding and the daily check-in (SPEC §3, §4). Pure: no DOM, no network, no storage.
// Every function returns new objects; inputs are never mutated.
import type { Applied, BP, Checkin, Condition, Lang, Med, Profile, Readback, Session, Step, StepId, Sugar, SymptomHit } from './types.js';
import { parseBP, parseBPs, parseSystolic, sugarNumbers, parseMeterFlag, parseSugar, parseSugars, parseNumber, parseYesNo, isDontKnow, isFine, parseConditions, parseAge, parseSex, parsePhone, parseDuration } from './parse.js';
import { parseMeds, BRANDS } from './drugs.js';
import { extractSymptoms, normalize } from './symptoms.js';
import { assess, sugarBelow } from './flags.js';
import { ymd } from './history.js';

const ONE_BY_ONE_MAX = 3; // ≤3 medicines are asked one at a time, more are asked together

export function newProfile(lang: Lang, now: Date = new Date()): Profile {
  return { v: 1, lang, conditions: [], meds: [], createdAt: now.toISOString() };
}

function emptyCheckin(now: Date): Checkin {
  return { v: 1, date: ymd(now), at: now.toISOString(), medsTaken: {}, symptoms: [], utterances: [], triage: { level: 'logged', flags: [] }, done: false };
}

/** The UI picks the language before onboarding starts (the voice needs it to ask anything), so nextStep never asks onb_lang;
 *  applyAnswer still accepts it for a spoken or tapped language name. */
export function startOnboarding(profile: Profile): Session {
  return { mode: 'onboard', profile, checkin: emptyCheckin(new Date()), history: [], pending: null, skipped: [] };
}

export function startCheckin(profile: Profile, history: Checkin[], now: Date = new Date()): Session {
  const checkin = emptyCheckin(now);
  const prev = history.filter((c) => c.date < checkin.date).sort((a, b) => (a.date < b.date ? -1 : 1));
  const s: Session = { mode: 'checkin', profile, checkin, history: prev, pending: null, skipped: [] };
  return { ...s, checkin: triaged(s, checkin) };
}

function triaged(s: Session, c: Checkin): Checkin {
  return { ...c, triage: assess({ bp: c.bp, sugar: c.sugar, symptoms: c.symptoms, profile: s.profile, history: s.history, medsTaken: c.medsTaken, today: c.date, feverDays: feverDays(c, s.profile.lang), sysOnly: systolicOnly(c, s.profile) }) };
}

/** "BP 200" with no lower number: BP has no place for a systolic alone, so triage reads it back from what was said (highest one). */
function systolicOnly(c: Checkin, p: Profile): number | undefined {
  if (c.bp) return undefined;
  let best: number | undefined;
  for (const u of c.utterances) for (const seg of segments(u.raw, medWordsOf(p))) {
    if ((seg.topic ?? (seg.lead ? leadTopicOf(u.step) : null)) !== 'bp') continue;
    const r = readings(seg.text, 'bp');
    if (!r.bp && r.sys !== undefined && (best === undefined || r.sys > best)) best = r.sys;
  }
  return best;
}

/** Longest fever duration stated today ("3 naala kaaichal"), from utterances that mention a present fever. */
function feverDays(c: Checkin, lang: Lang): number | undefined {
  const days = c.utterances
    .filter((u) => extractSymptoms(u.raw, lang).some((h) => h.id === 'fever' && !h.negated))
    .map((u) => parseDuration(u.raw))
    .filter((d): d is number => d !== undefined);
  return days.length ? Math.max(...days) : undefined;
}

const asked = (s: Session, id: StepId) => s.skipped.includes(id) || s.checkin.utterances.some((u) => u.step === id);
const skipCount = (s: Session, id: StepId) => s.skipped.filter((x) => x === id).length;

/** Next step to ask, or null when this session is complete. Skips sugar if not diabetic (unless the patient volunteers it), asks meds one by one (<=3) or together (>3).
 *  Check-in: null as soon as triage is EMERGENCY (the UI goes straight to the takeover). The symptom question is always asked
 *  (a symptom volunteered earlier does not mean there is nothing else), unless skipped.
 *  Onboarding: conditions → meds → family → age/sex, each only if still unknown. */
export function nextStep(s: Session): Step | null {
  if (s.mode === 'onboard') {
    const p = s.profile;
    if (!p.conditions.length && !asked(s, 'onb_conditions')) return { id: 'onb_conditions', kind: 'free' };
    if (!p.meds.length && !asked(s, 'onb_meds')) return { id: 'onb_meds', kind: 'free' };
    if (!p.familyPhone && !asked(s, 'onb_family')) return { id: 'onb_family', kind: 'free' };
    if ((p.age === undefined || !p.sex) && !asked(s, 'onb_age_sex')) return { id: 'onb_age_sex', kind: 'free' };
    return null;
  }
  const c = s.checkin;
  if (c.triage.level === 'emergency') return null;
  if (!c.bp && !s.skipped.includes('bp')) return { id: 'bp', kind: 'number' };
  if (s.profile.conditions.includes('diabetes') && !c.sugar && !s.skipped.includes('sugar')) return { id: 'sugar', kind: 'number' };
  // Low sugar: ask symptoms first, since confusion or fainting with it is an emergency (SPEC §6).
  if (c.sugar && sugarBelow(c.sugar, 70) && !asked(s, 'symptoms')) return { id: 'symptoms', kind: 'free' };
  const meds = s.profile.meds;
  const missing = meds.filter((m) => c.medsTaken[m.id] === undefined);
  const k = skipCount(s, 'meds'); // one-by-one: the first k unanswered medicines were skipped, in order
  if (meds.length <= ONE_BY_ONE_MAX) { if (missing.length > k) return { id: 'meds', kind: 'yesno', medId: missing[k].id }; }
  else if (missing.length && !k) return { id: 'meds', kind: 'yesno' };
  if (!asked(s, 'symptoms')) return { id: 'symptoms', kind: 'free' };
  return null;
}

// ---------- splitting one free answer into topics ----------
type Topic = 'bp' | 'sugar' | 'meds';
const KEYWORDS: Record<Topic, string[]> = {
  bp: ['bp', 'பிபி', 'बीपी', 'pressure', 'பிரஷர்', 'प्रेशर', 'प्रैशर'],
  sugar: ['sugar', 'shugar', 'சுகர்', 'शुगर', 'sakkarai', 'sarkarai', 'சர்க்கரை', 'glucose'],
  meds: ['maathirai', 'mathirai', 'maatirai', 'மாத்திரை', 'tablet', 'tablets', 'goli', 'goliyan', 'गोली', 'गोलियां', 'dawai', 'dawa', 'davai', 'dava', 'दवा', 'दवाई',
    'medicine', 'medicines', 'pill', 'pills', 'marundhu', 'marunthu', 'மருந்து', 'insulin', 'oosi', 'ஊசி', 'injection'],
};
// "BP ki goli", "sugar-ukku maathirai": the reading word names the medicine, not a reading.
const LINKERS = new Set(['ki', 'ka', 'ke', 'ku', 'kku', 'ukku', 'oda', 'ode', 'kana', 'की', 'का', 'के', 'க்கு', 'உக்கு']);
const tokenKey = (t: string) => t.toLowerCase().normalize('NFC').replace(/^[^\p{L}\p{M}\p{N}]+|[^\p{L}\p{M}\p{N}]+$/gu, '');

interface Seg { topic: Topic | null; text: string; lead: boolean; cond?: Condition } // cond: "BP maathirai" → hypertension
function segments(text: string, medWords: string[]): Seg[] {
  const kw: Record<Topic, string[]> = { ...KEYWORDS, meds: [...KEYWORDS.meds, ...medWords] };
  const topicOf = (tok: string): Topic | null => {
    const t = tokenKey(tok);
    if (!t) return null;
    // Native-script keywords take agglutinated suffixes (மாத்திரையும்); short Latin ones match exactly ("pill" ≠ Tamil "pillai", son).
    for (const topic of ['bp', 'sugar', 'meds'] as const) if (kw[topic].some((k) => t === k || ((/[^\x00-\x7f]/.test(k) || k.length >= 5) && t.startsWith(k)))) return topic;
    return null;
  };
  const cuts: { at: number; topic: Topic | null; cond?: Condition }[] = [{ at: 0, topic: null }];
  let since = 0; // tokens since the current segment's keyword
  let linkOnly = true; // only linker words since that keyword
  for (const m of text.matchAll(/[^\s\-/,.।]+/g)) {
    const topic = topicOf(m[0]);
    const cur = cuts[cuts.length - 1];
    if (topic === 'meds' && (cur.topic === 'bp' || cur.topic === 'sugar') && since <= 2 && linkOnly) {
      cur.cond = cur.topic === 'bp' ? 'hypertension' : 'diabetes';
      cur.topic = 'meds'; since = 1; continue;
    }
    if (topic && !(topic === cur.topic && since === 1)) { cuts.push({ at: m.index!, topic }); since = 1; linkOnly = true; continue; }
    since++;
    if (!LINKERS.has(tokenKey(m[0]))) linkOnly = false;
  }
  return cuts.map((c, i) => ({ topic: c.topic, cond: c.cond, text: text.slice(c.at, cuts[i + 1]?.at ?? text.length).trim(), lead: i === 0 })).filter((x) => x.text);
}

/** Medicine ids a yes/no in this segment applies to; specific = the segment named them (brand, generic, "BP maathirai"). */
function medTargets(seg: Seg, step: Step, s: Session): { ids: string[]; specific: boolean } {
  const meds = s.profile.meds;
  const match = (pm: Med) => meds.filter((m) => (pm.generic && m.generic === pm.generic)
    || (pm.forCondition && m.forCondition === pm.forCondition && (!pm.generic || !m.generic)));
  const found = parseMeds(seg.text).meds.filter((pm) => pm.generic || pm.forCondition);
  let ids = found.flatMap(match).map((m) => m.id);
  if (!ids.length && seg.cond) ids = meds.filter((m) => m.forCondition === seg.cond).map((m) => m.id);
  if (ids.length) return { ids: [...new Set(ids)], specific: true };
  if (found.length || seg.cond) return { ids: [], specific: true }; // named a medicine this patient does not take: record nothing
  if (step.id === 'meds' && step.medId) return { ids: [step.medId], specific: false };
  const open = meds.filter((m) => s.checkin.medsTaken[m.id] === undefined).map((m) => m.id);
  // Outside the medicine step a general remark only fills medicines not yet answered; it never overwrites a confirmed answer.
  return { ids: step.id === 'meds' && !open.length ? meds.map((m) => m.id) : open, specific: false };
}

function mergeHits(old: SymptomHit[], hits: SymptomHit[]): SymptomHit[] {
  const ids = new Set(hits.map((h) => h.id));
  return [...old.filter((h) => !ids.has(h.id)), ...hits];
}

/** Parse one spoken/typed answer for step; fill fields; recompute triage. Sets s.pending so the UI can read back. The first free answer may fill several fields (e.g. "BP 150 by 90, sugar 180, maathirai pottachu").
 *  readback = the asked step's value (else the first other value filled); readbacks(session) lists every value this answer filled.
 *  "Don't know" (and a bare "no" to BP, sugar or the family number) skips the step: readback null, pending null, step in skipped.
 *  Nothing understood: the same session and readback null. */
export function applyAnswer(s: Session, step: Step, text: string, now: Date = new Date()): Applied {
  const t = text.trim();
  if (!t) return { session: s, readback: null };
  return s.mode === 'onboard' ? applyOnboarding(s, step, t, now) : applyCheckin(s, step, t, now);
}

function skipped(s: Session, step: Step): Applied { return { session: skip(s, step), readback: null }; }

// "maathirai pottachu, thalai vali illa": the yes/no belongs to the first clause that has one, and never to a clause that
// carries a symptom (its "illa" negates the symptom, not the medicine or the reading).
const CLAUSE = /[,.;!?।]|\s(?:aana|aanaa|but|lekin|par|magar|ஆனா|लेकिन|पर)\s/;
function yesNoOf(text: string, hits: SymptomHit[]): 'yes' | 'no' | null {
  const spans = hits.map((h) => normalize(h.span)).filter(Boolean);
  for (const part of text.split(CLAUSE)) {
    if (!part.trim() || spans.some((sp) => normalize(part).includes(sp))) continue;
    const yn = parseYesNo(part);
    if (yn) return yn;
  }
  return null;
}
/** Clauses of a reading segment; a clause without a number continues the previous one ("210, saapdradhukku munnaadi"). */
function readingClauses(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(/[,;!?।]|\.(?!\d)/)) {
    const p = part.trim();
    if (!p) continue;
    if (out.length && parseNumber(p) === undefined) out[out.length - 1] += `, ${p}`;
    else out.push(p);
  }
  return out;
}
/** Readings in a bp/sugar segment, clause by clause, by shape: "X by Y" is BP; a number with a meal word is sugar, as is any
 *  number in a sugar segment. "150 by 90, 210 fasting" → both; "150 by 90, 80 pulse" → BP only. */
function readings(text: string, topic: 'bp' | 'sugar'): { bp?: BP; sugar?: Sugar; sys?: number } {
  let bp: BP | undefined, sugar: Sugar | undefined, oldBp: BP | undefined, oldSugar: Sugar | undefined;
  // "150 by 90 then again 190 by 115": a then-word starts a new reading inside one clause (never aur/and: "upar 150 aur neeche 90" is one);
  // "morning 150 by 90 evening 200 by 120": every "X by Y" pair in a clause is a reading;
  // "130 by 80, last month it was 190 by 120": a reading marked as an earlier day counts only when today's is missing
  for (const cl of readingClauses(text).flatMap((c) => c.split(THEN)).flatMap((c) => c.split(PAST_START))) {
    const past = PAST_DAY.test(cl);
    let b: BP | undefined, g: Sugar | undefined;
    const bs = parseBPs(cl, topic === 'sugar');   // at the sugar step "180 and 48" is two sugars, not a BP
    if (bs.length) for (const x of bs) b = worseBP(b, x);
    else {
      for (const x of parseSugars(cl)) if (topic === 'sugar' || x.kind !== 'random') g = worse(g, x);
      if (topic === 'sugar') for (const x of sugarNumbers(cl)) g = worse(g, x);   // "fasting 350 now 45": the 45 must reach triage
    }
    if (past) { oldBp = worseBP(oldBp, b); oldSugar = worse(oldSugar, g); } else { bp = worseBP(bp, b); sugar = worse(sugar, g); }
  }
  bp ??= oldBp; sugar ??= oldSugar;
  if (topic === 'bp' && !bp) bp = parseBP(text); // "upar ek sau assi, neeche nabbe": the comma split one reading in two
  if (topic === 'sugar' && !sugar && !bp) sugar = parseSugar(text) ?? parseMeterFlag(text);
  const sys = topic === 'bp' && !bp ? parseSystolic(text) : undefined;
  return { bp, sugar, ...(sys !== undefined ? { sys } : {}) };
}
const THEN = /\s(?:then|phir|fir|appuram|apram|அப்புறம்|फिर)\s/i;
// an earlier day ("last month", "pichhle hafte", "pona maasam", "nethu"); never same-day words (subah, pehle, morning) or the ambiguous "kal"
const PAST_WORDS = String.raw`(?:(?:last|pichhle|pichle|pichla|pichhla|pichhli|pichli|pona|kadandha|kadantha|போன|கடந்த|पिछले|पिछला)\s+(?:week|month|year|hafte|hafta|mahine|mahina|saal|sal|vaaram|varam|maasam|masam|varusham|வாரம்|மாசம்|வருஷம்|हफ्ते|महीने|साल)|yesterday|nethu|nethiku|நேத்து|நேற்று|(?:week|weeks|month|months|year|years)\s+(?:ago|back)|(?:hafte|mahine|saal)\s+pehle|(?:vaaram|maasam)\s+munnadi)`;
const PAST_DAY = new RegExp(String.raw`(?:^|\s)${PAST_WORDS}(?=\s|$)`, 'i');
const PAST_START = new RegExp(String.raw`\s(?=${PAST_WORDS}(?:\s|$))`, 'i');
// a number tied to a drug or a dose unit: "metformin 500", "1000 mg", "40 units", "500 wali goli"
const DRUG_WORDS = new Set([...BRANDS.flatMap((b) => [b.brand, ...b.aliases].map((n) => n.split(/\s+/)[0])), ...BRANDS.flatMap((b) => b.generic.split(/[^\p{L}]+/u)),
  'insulin', 'इंसुलिन', 'இன்சுலின்'].map((w) => tokenKey(w)).filter((w) => w.length >= 4));
const MG = new Set(['mg', 'mgs', 'milligram', 'milligrams']);   // "sugar 110 mg" is mg/dL: mg marks a dose only beside a drug name
const DOSE_NEXT = new Set(['unit', 'units', 'wali', 'wala', 'vali', 'vala', 'waali', 'waala', 'goli', 'tablet', 'tablets', 'maathirai', 'mathirai', 'गोली', 'वाली', 'वाला', 'மாத்திரை']);
const SUGAR_WORD = /^(?:sugar|shugar|suger|glucose|fasting|fbs|pp|ppbs|rbs|grbs|random|sugarum|शुगर|सुगर|சுகர்)$/;
function dropDoses(text: string): string {
  const ws = [...text.matchAll(/\S+/g)].map((m) => ({ k: tokenKey(m[0]), at: m.index!, len: m[0].length }));
  let out = text;
  for (let i = ws.length - 1; i >= 0; i--) {
    const n = /^(\d+)(mg|units?)?$/.exec(ws[i].k);
    if (!n) continue;
    const sugarBefore = [ws[i - 1], ws[i - 2]].some((w, j) => w && SUGAR_WORD.test(w.k) && (j === 0 || ['is', 'was', 'level', 'hai', 'tha'].includes(ws[i - 1].k)));
    const drugNear = ws.slice(Math.max(0, i - 3), i + 4).some((w) => DRUG_WORDS.has(w.k));
    const mg = n[2] === 'mg' || MG.has(ws[i + 1]?.k ?? '');
    const dose = /^unit/.test(n[2] ?? '') || DRUG_WORDS.has(ws[i - 1]?.k ?? '') || DOSE_NEXT.has(ws[i + 1]?.k ?? '') || (mg && drugNear);
    if (dose && !sugarBefore) out = out.slice(0, ws[i].at) + out.slice(ws[i].at + ws[i].len);
  }
  return out;
}
/** One BP field, two readings ("morning 150 by 90, evening 190 by 120"): keep the one nearer the alert line, by sys/180 or dia/120. */
function worseBP(a: BP | undefined, b: BP | undefined): BP | undefined {
  if (!a || !b) return a ?? b;
  const score = (x: BP) => Math.max(x.sys / 180, x.dia / 120);
  return score(b) > score(a) ? b : a;
}
/** One sugar field, two readings (fasting + PP from one report): keep the one triage must see. Any value <70 wins (the lowest), else the highest. */
function worse(a: Sugar | undefined, b: Sugar | undefined): Sugar | undefined {
  if (!a || !b) return a ?? b;
  if (sugarBelow(a, 70) || sugarBelow(b, 70)) return b.mgdl < a.mgdl || (b.mgdl === a.mgdl && b.cmp === 'below') ? b : a;
  return b.mgdl > a.mgdl ? b : a;
}

const leadTopicOf = (id: StepId): Topic | null => (id === 'bp' ? 'bp' : id === 'sugar' ? 'sugar' : id === 'meds' ? 'meds' : null);
const medWordsOf = (p: Profile) => p.meds.flatMap((m) => [tokenKey(m.raw.split(/\s+/)[0] ?? ''), m.generic ?? '']).filter((w) => w.length >= 4);

function applyCheckin(orig: Session, step: Step, t: string, now: Date): Applied {
  let s = orig;
  const c = s.checkin;
  const leadTopic = leadTopicOf(step.id);
  const medWords = medWordsOf(s.profile);
  let bp: BP | undefined, sugar: Sugar | undefined, sys: number | undefined;
  const general: Record<string, boolean> = {}, named: Record<string, boolean> = {};
  const hits = extractSymptoms(t, s.profile.lang);
  const segs = segments(t, medWords);
  // "sugar 110, took metformin 500": a dose is not a glucose reading; doses count only when the answer has no other reading (so it is read back)
  const read = (drop: boolean) => {
    let b: BP | undefined, g: Sugar | undefined, y: number | undefined;
    for (const seg of segs) {
      const topic = seg.topic ?? (seg.lead ? leadTopic : null);
      if (topic !== 'bp' && topic !== 'sugar') continue;
      const r = readings(drop && topic === 'sugar' ? dropDoses(seg.text) : seg.text, topic);
      b = worseBP(b, r.bp); g = worse(g, r.sugar); if (r.sys !== undefined) y = Math.max(y ?? 0, r.sys);
    }
    return { b, g, y };
  };
  let rd = read(true);
  if (!rd.g) { const o = read(false); if (o.g) rd = o; }
  ({ b: bp, g: sugar, y: sys } = rd);
  for (const seg of segs) {
    const topic = seg.topic ?? (seg.lead ? leadTopic : null);
    if (topic === 'meds') {
      const yn = yesNoOf(seg.text, hits);
      if (yn) { const tg = medTargets(seg, step, s); for (const id of tg.ids) (tg.specific ? named : general)[id] = yn === 'yes'; }
    }
  }
  // "BP 150 by 95, fasting sugar 45": the meal word landed in the BP segment; take the kind from the whole answer when it reads the same value
  if (sugar?.kind === 'random') { const w = parseSugar(t); if (w?.mgdl === sugar.mgdl) sugar = w; }
  const meds = { ...general, ...named }; // a medicine named in its own clause beats a general yes/no
  // "BP 200": a systolic alone is kept in the utterance for triage (systolicOnly); there is no BP to read back, so the BP step moves on
  const sysOnly = !bp && !c.bp && sys !== undefined;
  if (sysOnly && step.id === 'bp') s = skip(s, step);
  const filled = !!bp || !!sugar || Object.keys(meds).length > 0 || sysOnly;
  const askedFilled = (step.id === 'bp' && !!bp) || (step.id === 'sugar' && !!sugar) || (step.id === 'meds' && Object.keys(meds).length > 0);
  if (!askedFilled && step.id !== 'symptoms') {
    const no = (step.id === 'bp' || step.id === 'sugar') && yesNoOf(t, hits) === 'no';
    if (isDontKnow(t) || no) {
      if (!filled && !hits.length) return skipped(s, step);
      if (!s.skipped.includes(step.id)) s = skip(s, step); // e.g. "BP paakala, thalai suthudhu": skip BP, keep the symptom
    }
  }
  if (!filled && !hits.length && step.id !== 'symptoms') return { session: s, readback: null };
  // "Any trouble today?" -> "haan" / "irukku": a yes with no symptom named is not "no trouble"; ask again
  if (step.id === 'symptoms' && !filled && !hits.length && !isFine(t) && yesNoOf(t, hits) !== 'no') return { session: s, readback: null };

  s = unskipMeds(s, meds);
  const next: Checkin = {
    ...c,
    ...(bp ? { bp } : {}),
    ...(sugar ? { sugar } : {}),
    medsTaken: { ...c.medsTaken, ...meds },
    symptoms: mergeHits(c.symptoms, hits),
    utterances: [...c.utterances, { step: step.id, raw: t, at: now.toISOString() }],
  };
  const session: Session = { ...s, checkin: triaged(s, next), pending: null };
  const all = checkinReadbacks(s, session, hits);
  const primary = step.id === 'symptoms'
    ? all.find((r) => r.kind === 'symptoms') ?? { kind: 'symptoms' as const, present: [], denied: [] }
    : all.find((r) => r.kind === step.id || (step.id === 'meds' && (r.kind === 'med' || r.kind === 'meds_all') && (!step.medId || r.kind === 'meds_all' || r.medId === step.medId))) ?? all[0] ?? null;
  return { session: { ...session, pending: primary ? { step, before: orig } : null }, readback: primary };
}

/** One-by-one medicines: the first k unanswered ones (k = 'meds' skips) count as skipped. When an answer fills one of those,
 *  drop one skip so that invariant holds and the next medicine is still asked. */
function unskipMeds(s: Session, filled: Record<string, boolean>): Session {
  const k = skipCount(s, 'meds');
  if (!k || s.profile.meds.length > ONE_BY_ONE_MAX) return s;
  const skippedIds = s.profile.meds.filter((m) => s.checkin.medsTaken[m.id] === undefined).slice(0, k).map((m) => m.id);
  let drop = skippedIds.filter((id) => filled[id] !== undefined).length;
  if (!drop) return s;
  return { ...s, skipped: s.skipped.filter((x) => x !== 'meds' || drop-- <= 0) };
}

function checkinReadbacks(before: Session, after: Session, hits: SymptomHit[]): Readback[] {
  const a = before.checkin, b = after.checkin, out: Readback[] = [];
  if (b.bp && b.bp !== a.bp) out.push({ kind: 'bp', bp: b.bp });
  if (b.sugar && b.sugar !== a.sugar) out.push({ kind: 'sugar', sugar: b.sugar });
  const meds = after.profile.meds.filter((m) => b.medsTaken[m.id] !== undefined && b.medsTaken[m.id] !== a.medsTaken[m.id]);
  const vals = new Set(meds.map((m) => b.medsTaken[m.id]));
  if (meds.length > 1 && meds.length === after.profile.meds.length && vals.size === 1) out.push({ kind: 'meds_all', taken: b.medsTaken[meds[0].id] });
  else for (const m of meds) out.push({ kind: 'med', medId: m.id, taken: b.medsTaken[m.id] });
  if (hits.length) out.push({ kind: 'symptoms', present: hits.filter((h) => !h.negated).map((h) => h.id), denied: hits.filter((h) => h.negated).map((h) => h.id) });
  return out;
}

// ---------- onboarding ----------
const LANG_NAMES: Record<Lang, string[]> = {
  ta: ['ta', 'tamil', 'தமிழ்', 'thamizh', 'tamizh'], hi: ['hi', 'hindi', 'हिंदी', 'हिन्दी'], en: ['en', 'english', 'इंग्लिश', 'ஆங்கிலம்', 'angrezi'],
  bn: ['bn', 'bengali', 'bangla', 'বাংলা'], te: ['te', 'telugu', 'తెలుగు'], kn: ['kn', 'kannada', 'ಕನ್ನಡ'], mr: ['mr', 'marathi', 'मराठी'],
};
function langOf(t: string): Lang | undefined {
  const words = t.split(/\s+/).map(tokenKey);
  return (Object.keys(LANG_NAMES) as Lang[]).find((l) => LANG_NAMES[l].some((n) => words.includes(n)));
}
function mergeMeds(old: Med[], add: Med[]): Med[] {
  const key = (m: Med) => (m.generic ?? m.raw).toLowerCase();
  const seen = new Set(old.map(key));
  let n = old.reduce((mx, m) => Math.max(mx, Number(m.id.replace(/\D/g, '')) || 0), 0);
  const out = [...old];
  for (const m of add) if (!seen.has(key(m))) { seen.add(key(m)); out.push({ ...m, id: `m${++n}` }); }
  return out;
}

function applyOnboarding(s: Session, step: Step, t: string, now: Date): Applied {
  let p = s.profile;
  let readback: Readback | null = null;
  const said = (raw: string): Checkin => ({ ...s.checkin, utterances: [...s.checkin.utterances, { step: step.id, raw, at: now.toISOString() }] });
  if (step.id === 'onb_lang') {
    const lang = langOf(t);
    return lang ? { session: { ...s, profile: { ...p, lang }, checkin: said(t), pending: null }, readback: null } : { session: s, readback: null };
  }
  if (isDontKnow(t)) return skipped(s, step);
  if (step.id === 'onb_conditions' || step.id === 'onb_meds') {
    const cond = parseConditions(t), meds = parseMeds(t);
    // a medicine names its condition too: "Glycomet 500" with no condition picked still means the sugar step is asked
    const conditions: Condition[] = [...new Set([...p.conditions, ...cond.conditions, ...meds.meds.flatMap((m) => (m.forCondition ? [m.forCondition] : []))])];
    p = { ...p, conditions, meds: mergeMeds(p.meds, meds.meds) };
    const condRb: Readback | null = cond.conditions.length || (cond.none && step.id === 'onb_conditions') ? { kind: 'conditions', conditions, none: !conditions.length } : null;
    const medRb: Readback | null = meds.meds.length || (meds.none && step.id === 'onb_meds') ? { kind: 'med_list', meds: p.meds, none: !p.meds.length } : null;
    readback = step.id === 'onb_conditions' ? condRb ?? medRb : medRb ?? condRb;
  } else if (step.id === 'onb_family') {
    const ph = parsePhone(t);
    if (ph.phone) {
      p = { ...p, familyPhone: ph.phone, ...(ph.name ? { familyName: ph.name } : {}) };
      readback = ph.name ? { kind: 'phone', phone: ph.phone, name: ph.name } : { kind: 'phone', phone: ph.phone };
    } else if (parseYesNo(t) === 'no') return skipped(s, step);
  } else if (step.id === 'onb_age_sex') {
    const age = parseAge(t), sex = parseSex(t);
    if (age !== undefined || sex) {
      p = { ...p, ...(age !== undefined ? { age } : {}), ...(sex ? { sex } : {}) };
      readback = { kind: 'age_sex', ...(p.age !== undefined ? { age: p.age } : {}), ...(p.sex ? { sex: p.sex } : {}) };
    }
  }
  if (!readback) return { session: s, readback: null };
  // The family step's words are a phone number: keep only the fact that it was answered.
  const checkin = said(step.id === 'onb_family' ? '' : t);
  return { session: { ...s, profile: p, checkin, pending: { step, before: s } }, readback };
}

/** Every value the pending answer filled, for reading all of them back (Applied.readback carries only the main one). */
export function readbacks(s: Session): Readback[] {
  const before = s.pending?.before;
  if (!before) return [];
  if (s.mode === 'checkin') {
    const newUtt = s.checkin.utterances[s.checkin.utterances.length - 1]?.raw ?? '';
    const hits = s.checkin.utterances.length > before.checkin.utterances.length ? extractSymptoms(newUtt, s.profile.lang) : [];
    return checkinReadbacks(before, s, hits);
  }
  const a = before.profile, b = s.profile, out: Readback[] = [];
  if (b.conditions.length !== a.conditions.length) out.push({ kind: 'conditions', conditions: b.conditions, none: false });
  if (b.meds.length !== a.meds.length) out.push({ kind: 'med_list', meds: b.meds, none: false });
  if (b.familyPhone && b.familyPhone !== a.familyPhone) out.push(b.familyName ? { kind: 'phone', phone: b.familyPhone, name: b.familyName } : { kind: 'phone', phone: b.familyPhone });
  if (b.age !== a.age || b.sex !== a.sex) out.push({ kind: 'age_sex', ...(b.age !== undefined ? { age: b.age } : {}), ...(b.sex ? { sex: b.sex } : {}) });
  return out;
}

/** Yes to the read-back. */
export function confirm(s: Session): Session {
  return s.pending ? { ...s, pending: null } : s;
}

const RANK = { logged: 0, check_today: 1, emergency: 2 } as const;
/** No to the read-back: restore the state before the last applyAnswer.
 *  Safety exception (SPEC §5): a "no" corrects what was read back, usually a misheard number. It never erases a symptom said
 *  in that same answer if the symptom raises triage on its own ("BP 190 by 120, oru pakkam kai kaal varala" → "no" keeps the
 *  stroke sign and the EMERGENCY). At the symptom step itself the symptoms are what was read back, so "no" removes them. */
export function reject(s: Session): Session {
  const p = s.pending;
  if (!p) return s;
  const before = p.before ?? { ...s, pending: null };
  if (s.mode !== 'checkin' || p.step.id === 'symptoms') return before;
  const had = new Set(before.checkin.symptoms.map((h) => h.id));
  const added = s.checkin.symptoms.filter((h) => !h.negated && !had.has(h.id));
  if (!added.length) return before;
  const kept = triaged(before, { ...before.checkin, symptoms: mergeHits(before.checkin.symptoms, added) });
  return RANK[kept.triage.level] > RANK[before.checkin.triage.level] ? { ...before, checkin: kept, pending: null } : before;
}

/** Skipping a one-at-a-time medicine skips only that medicine; the next one is still asked. */
export function skip(s: Session, step: Step): Session {
  return { ...s, skipped: [...s.skipped, step.id], pending: null };
}

/** Mark done, stamp time; returns the finished check-in (or updated profile for onboarding). */
export function finish(s: Session, now: Date = new Date()): Session {
  const c: Checkin = { ...s.checkin, at: now.toISOString(), done: true };
  return { ...s, checkin: s.mode === 'checkin' ? triaged(s, c) : c, pending: null };
}
