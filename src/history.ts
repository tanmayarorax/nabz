// Persistence + stats. Only this module touches localStorage (keys 'nabz.profile', 'nabz.history').
import type { BP, Checkin, Lang, Level, Med, Profile, Stats, StepId, SymptomHit, Utterance } from './types.js';
import { LANGS } from './types.js';
import { assess, sugarBelow, trendFlags } from './flags.js';
import { extractSymptoms } from './symptoms.js';

const KEY_PROFILE = 'nabz.profile';
const KEY_HISTORY = 'nabz.history';
const KEEP_DAYS = 180;

// ---------- dates (patient's local calendar; arithmetic on the YYYY-MM-DD string avoids DST drift) ----------
const pad = (n: number) => String(n).padStart(2, '0');
export function ymd(d: Date): string { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const utcOf = (date: string) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export function addDays(date: string, n: number): string {
  const x = new Date(utcOf(date) + n * 86_400_000);
  return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`;
}
/** b − a in whole days. */
export function dayDiff(a: string, b: string): number { return Math.round((utcOf(b) - utcOf(a)) / 86_400_000); }

// ---------- storage ----------
function store(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  try { return typeof localStorage === 'undefined' || !localStorage ? null : localStorage; } catch { return null; } // the getter itself throws in some sandboxed iframes
}
function read(key: string): unknown {
  try { const raw = store()?.getItem(key); return raw == null ? null : JSON.parse(raw); } catch { return null; }
}
function write(key: string, v: unknown): void {
  try { store()?.setItem(key, JSON.stringify(v)); } catch (e) { console.warn('[nabz] could not save', key, e); } // quota/private mode: keep the UI alive
}
const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
// Deep enough that a half-written save or an old schema is dropped here instead of crashing the app on that phone.
const isCheckin = (c: unknown): c is Checkin => isObj(c) && c.v === 1 && typeof c.date === 'string' && isObj(c.medsTaken)
  && Array.isArray(c.symptoms) && Array.isArray(c.utterances) && isObj(c.triage) && Array.isArray(c.triage.flags);
const isMed = (m: unknown): m is Med => isObj(m) && typeof m.id === 'string' && typeof m.raw === 'string';

export function loadProfile(): Profile | null {
  const p = read(KEY_PROFILE) as Profile | null;
  return p && p.v === 1 && LANGS.includes(p.lang) && Array.isArray(p.conditions) && Array.isArray(p.meds) && p.meds.every(isMed) ? p : null;
}
export function saveProfile(p: Profile): void { write(KEY_PROFILE, p); }
export function loadHistory(): Checkin[] {
  const h = read(KEY_HISTORY);
  return Array.isArray(h) ? h.filter(isCheckin).sort(byDate) : [];
}
const RANK: Record<Level, number> = { logged: 0, check_today: 1, emergency: 2 };
/** Upsert by date (one check-in per day; a later one the same day replaces, unless the earlier one was more serious:
 *  a calm redo after "Call 108" must not erase the emergency from the doctor view and trends). Keeps the last 180 days. */
export function saveCheckin(c: Checkin): void {
  const old = loadHistory();
  const prev = old.find((x) => x.date === c.date);
  if (prev && RANK[prev.triage.level] > RANK[c.triage.level]) return;
  const h = [...old.filter((x) => x.date !== c.date), c].sort(byDate);
  const cutoff = addDays(h[h.length - 1].date, -(KEEP_DAYS - 1));
  write(KEY_HISTORY, h.filter((x) => x.date >= cutoff));
}
export function clearAll(): void {
  try { const s = store(); s?.removeItem(KEY_PROFILE); s?.removeItem(KEY_HISTORY); } catch { /* nothing stored to clear */ }
}
const byDate = (a: Checkin, b: Checkin) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

// ---------- stats ----------
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function avgBP(bps: BP[]): BP | undefined {
  return bps.length ? { sys: Math.round(mean(bps.map((b) => b.sys))), dia: Math.round(mean(bps.map((b) => b.dia))) } : undefined;
}
export const isHighBP = (b: BP) => b.sys >= 180 || b.dia >= 110;

function streakOf(history: Checkin[], today: string): number {
  const days = new Set(history.map((c) => c.date));
  let d = days.has(today) ? today : addDays(today, -1);
  let n = 0;
  while (days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

/** Window = the `days` calendar days ending today. Stats.days = first check-in in the window → today, inclusive (0 if none). */
export function stats(history: Checkin[], profile: Profile, days = 30, now: Date = new Date()): Stats {
  const today = ymd(now);
  const start = addDays(today, -(days - 1));
  const start7 = addDays(today, -6);
  const win = history.filter((c) => c.date >= start && c.date <= today).sort(byDate);
  const bps = win.flatMap((c) => (c.bp ? [c.bp] : []));
  const sugars = win.flatMap((c) => (c.sugar ? [c.sugar] : []));
  const sugarAvg = (kind: string) => { const xs = sugars.filter((s) => s.kind === kind).map((s) => s.mgdl); return xs.length ? Math.round(mean(xs)) : undefined; };
  const adherence: Record<string, number> = {};
  for (const m of profile.meds) {
    const answered = win.filter((c) => typeof c.medsTaken[m.id] === 'boolean');
    if (answered.length) adherence[m.id] = answered.filter((c) => c.medsTaken[m.id]).length / answered.length;
  }
  const symptomDays: Record<string, number> = {};
  for (const c of win) for (const id of new Set(c.symptoms.filter((h) => !h.negated).map((h) => h.id))) symptomDays[id] = (symptomDays[id] ?? 0) + 1;
  const base: Omit<Stats, 'trendFlags'> = {
    days: win.length ? dayDiff(win[0].date, today) + 1 : 0,
    checkins: win.length,
    streak: streakOf(history, today),
    bpAvg: avgBP(bps),
    bpAvg7: avgBP(win.filter((c) => c.date >= start7).flatMap((c) => (c.bp ? [c.bp] : []))),
    bpHighCount: bps.filter(isHighBP).length,
    sugarAvgFasting: sugarAvg('fasting'),
    sugarAvgPost: sugarAvg('post_meal'),
    hypoCount: sugars.filter((s) => sugarBelow(s, 70)).length,
    adherence,
    symptomDays,
  };
  return { ...base, trendFlags: trendFlags(win, profile, base) };
}

// ---------- demo story (SPEC §2) ----------
interface Story {
  name: string; age: number; sex: Profile['sex']; familyName: string; meds: Med[];
  bp: string[]; sugar: string[];
  meds_ok: string; miss_bp: string; miss_sugar: string; miss_both: string;
  dizzy: [string, string]; headache: string; denied: string; nothing: string;
}
const AMLONG: Med = { id: 'm1', raw: 'Amlong 5', generic: 'amlodipine', drugClass: 'calcium channel blocker (antihypertensive)', strength: '5 mg', forCondition: 'hypertension' };
const TELMA: Med = { id: 'm1', raw: 'Telma 40', generic: 'telmisartan', drugClass: 'angiotensin receptor blocker (antihypertensive)', strength: '40 mg', forCondition: 'hypertension' };
const GLYCOMET: Med = { id: 'm2', raw: 'Glycomet 500', generic: 'metformin', drugClass: 'biguanide (antidiabetic)', strength: '500 mg', forCondition: 'diabetes' };

// {s}/{d} systolic/diastolic, {g} sugar. Spoken, with the fillers real people use (the doctor's raw → clean panel needs them).
const STORIES: Partial<Record<Lang, Story>> = {
  ta: {
    name: 'Meenakshi', age: 72, sex: 'female', familyName: 'Karthik', meds: [AMLONG, GLYCOMET],
    bp: ['காலையில BP பார்த்தேன், {s} by {d}', 'adhu vandhu... BP {s} by {d} irukku', 'um, {s} by {d} nu kaattudhu', 'BP {s} by {d}, konjam jaasthi dhaan pola'],
    sugar: ['sugar {g}, saapdradhukku munnaadi', 'வெறும் வயித்துல சுகர் {g}'],
    meds_ok: 'ரெண்டு மாத்திரையும் போட்டாச்சு', miss_bp: 'BP maathirai marandhuten', miss_sugar: 'sugar maathirai podala', miss_both: 'rendu maathiraiyum marandhuten',
    dizzy: ['adhu vandhu, kaalaila ezhundhappo konjam mayakkamaa irundhuchu', 'தலை சுத்துது, கொஞ்சம் மயக்கமா இருக்கு'],
    headache: 'um, konjam thalai vali irukku', denied: 'onnum illa, thalai vali kooda illa', nothing: 'ஒண்ணும் இல்ல',
  },
  hi: {
    name: 'Ramesh', age: 66, sex: 'male', familyName: 'Rohit', meds: [TELMA, GLYCOMET],
    bp: ['haan ji, BP {s} by {d} aaya', 'matlab upar {s} neeche {d}', 'बीपी {s} बाई {d} आया', 'BP {s} by {d} hai aaj'],
    sugar: ['sugar khaali pet {g}', 'खाली पेट शुगर {g}'],
    meds_ok: 'दोनों दवा ले ली', miss_bp: 'BP ki goli bhool gaya', miss_sugar: 'sugar ki dawai nahi li', miss_both: 'dono goli reh gayi',
    dizzy: ['matlab subah uthte hi thoda chakkar aaya', 'सुबह से चक्कर आ रहा है'],
    headache: 'haan, thoda sar dard hai', denied: 'nahi, sar dard nahi hai', nothing: 'कुछ नहीं',
  },
  en: {
    name: 'Joseph', age: 70, sex: 'male', familyName: 'Anita', meds: [AMLONG, GLYCOMET],
    bp: ['um, BP was {s} by {d} this morning', 'it says {s} by {d}', 'so, like, {s} by {d} today', 'BP {s} by {d}, a bit high I think'],
    sugar: ['fasting sugar {g}', 'sugar {g} before breakfast'],
    meds_ok: 'took both tablets', miss_bp: 'forgot the BP tablet', miss_sugar: 'missed the sugar tablet', miss_both: 'forgot both tablets',
    dizzy: ['um, felt a bit dizzy when I got up', 'basically feeling giddy since morning'],
    headache: 'slight headache, basically', denied: 'no headache, nothing', nothing: 'nothing really',
  },
};

// Day index i = 0..29 is (yesterday − 29) .. yesterday, so today's live demo check-in comes on top.
const HIGH: Record<number, [number, number]> = { 21: [182, 112], 24: [186, 111], 27: [184, 114], 29: [188, 116] };
const MISS_BP = new Set([4, 9, 15, 19, 26]);                   // 25/30 = 83%
const MISS_SUGAR = new Set([2, 5, 8, 11, 14, 17, 20, 23, 26]); // 21/30 = 70%; never 3 days running
const DIZZY = [12, 24], HEADACHE = 27, DENIED = [3, 16];
const SPOKEN = new Set([3, 9, 12, 16, 21, 24, 27, 29]);          // days that carry raw speech

function rng(seed: string): () => number { // mulberry32 over an FNV-1a hash of the seed
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const fill = (t: string, v: Record<string, number>) => t.replace(/\{(\w)\}/g, (_, k: string) => String(v[k]));

/** Deterministic 30-day story for the demo patient (SPEC §2), ending yesterday, seeded by today's date: BP 140–165/85–98 rising
 *  over the last 10 days, 4 readings ≥180/110, fasting sugar 130–220, adherence 83% / 70%, 2 dizziness days, 1 headache day,
 *  raw speech on 8 days. ta = Meenakshi Paati (72F), hi = Ramesh ji (66M), en (and any other lang) = Joseph (70M). Never touches storage. */
export function seedDemo(lang: Lang, now: Date = new Date()): { profile: Profile; history: Checkin[] } {
  const st = STORIES[lang] ?? STORIES.en!;
  const today = ymd(now);
  const r = rng(`nabz:${lang}:${today}`);
  const first = addDays(today, -30);
  const profile: Profile = {
    v: 1, lang, name: st.name, age: st.age, sex: st.sex, conditions: ['hypertension', 'diabetes'],
    meds: st.meds.map((m) => ({ ...m })), familyName: st.familyName, createdAt: new Date(utcOf(addDays(first, -3))).toISOString(),
  };
  const [mBP, mSugar] = profile.meds.map((m) => m.id);
  const history: Checkin[] = [];
  for (let i = 0; i < 30; i++) {
    const date = addDays(first, i);
    const late = i >= 20;
    const bp: BP = HIGH[i]
      ? { sys: HIGH[i][0], dia: HIGH[i][1] }
      : { sys: (late ? 152 : 140) + Math.floor(r() * (late ? 14 : 13)), dia: (late ? 90 : 85) + Math.floor(r() * (late ? 9 : 8)) };
    const mgdl = Math.min(218, 132 + Math.floor(r() * 55) + Math.floor(i * 0.9) + (MISS_SUGAR.has(i) ? 8 : 0));
    const medsTaken = { [mBP]: !MISS_BP.has(i), [mSugar]: !MISS_SUGAR.has(i) };
    const [y, mo, d] = date.split('-').map(Number);
    const at = new Date(y, mo - 1, d, 7, Math.floor(r() * 80)); // local morning
    const said = (step: StepId, raw: string, k: number): Utterance => ({ step, raw, at: new Date(at.getTime() - (4 - k) * 25_000).toISOString() });
    let symText = '';
    if (DIZZY.includes(i)) symText = st.dizzy[DIZZY.indexOf(i)];
    else if (i === HEADACHE) symText = st.headache;
    else if (DENIED.includes(i)) symText = st.denied;
    const symptoms: SymptomHit[] = symText ? extractSymptoms(symText, lang) : [];
    const utterances: Utterance[] = [];
    if (SPOKEN.has(i)) {
      const medLine = MISS_BP.has(i) && MISS_SUGAR.has(i) ? st.miss_both : MISS_BP.has(i) ? st.miss_bp : MISS_SUGAR.has(i) ? st.miss_sugar : st.meds_ok;
      utterances.push(
        said('bp', fill(st.bp[i % st.bp.length], { s: bp.sys, d: bp.dia }), 0),
        said('sugar', fill(st.sugar[i % st.sugar.length], { g: mgdl }), 1),
        said('meds', medLine, 2),
        said('symptoms', symText || st.nothing, 3),
      );
    }
    const sugar = { mgdl, kind: 'fasting' as const };
    const triage = assess({ bp, sugar, symptoms, profile, history: [...history], medsTaken });
    history.push({ v: 1, date, at: at.toISOString(), bp, sugar, medsTaken, symptoms, utterances, triage, done: true });
  }
  return { profile, history };
}
