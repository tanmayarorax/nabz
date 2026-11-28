// {profile, history} <-> URL fragment: deflate-raw (CompressionStream) + base64url. Strips name and familyPhone before encoding.
// Wire format v1 is a positional JSON array (field names would cost ~3× the bytes), then deflate-raw, then base64url:
//   [1, profile, baseDate, checkins]
//   profile  = [lang, age|null, sex|null, conditions, meds[[id, raw, generic|0, drugClass|0, strength|0, forCondition|0]], createdAt]
//   checkin  = [dayDelta, at, bp[sys,dia(,pulse)]|0, sugar[mgdl, kind]|0, meds, symptoms, utterances, triage, cleanEn|0, done]
// Times are seconds after the previous check-in (exact to the ms); symptom labels are dropped when the lexicon supplies the same.
// Round-trips exactly apart from name, familyPhone and familyName, which never leave the phone.
import type { Checkin, Condition, Flag, Lang, Med, Profile, Sex, StepId, SugarKind, SymptomHit, Triage, Utterance } from './types.js';
import { LANGS } from './types.js';
import { SYMPTOMS } from './lexicon.js';
import { addDays, dayDiff } from './history.js';

const VERSION = 1;
const SEXES: Sex[] = ['female', 'male', 'other'];
const KINDS: SugarKind[] = ['fasting', 'post_meal', 'random'];
const LEVELS: Triage['level'][] = ['logged', 'check_today', 'emergency'];
const STEPS: StepId[] = ['onb_lang', 'onb_conditions', 'onb_meds', 'onb_family', 'onb_age_sex', 'bp', 'sugar', 'meds', 'symptoms', 'done'];
const CONDITIONS: Condition[] = ['hypertension', 'diabetes', 'heart_disease', 'kidney_disease', 'thyroid', 'asthma_copd', 'stroke_history', 'high_cholesterol'];

type J = unknown;
class Bad extends Error {}
const need = (ok: unknown): void => { if (!ok) throw new Bad(); };
const str = (x: J): string => { need(typeof x === 'string'); return x as string; };
const num = (x: J): number => { need(typeof x === 'number' && Number.isFinite(x)); return x as number; };
const arr = (x: J): J[] => { need(Array.isArray(x)); return x as J[]; };
const opt = <T>(x: J, f: (y: J) => T): T | undefined => (x === 0 || x === null ? undefined : f(x));
const pick = <T>(list: readonly T[], i: J): T => { const v = list[num(i)]; need(v !== undefined); return v; };

// ---------- time: a delta in seconds when the ISO string is canonical, else the string itself ----------
const ms = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) && new Date(t).toISOString() === iso ? t : null; };
const encTime = (iso: string, ref: number | null): J => { const t = ms(iso); return t === null ? iso : (t - (ref ?? 0)) / 1000; };
const decTime = (x: J, ref: number | null): string => (typeof x === 'string' ? x : new Date(Math.round(num(x) * 1000) + (ref ?? 0)).toISOString());

// ---------- encode ----------
function encProfile(p: Profile): J {
  const meds = p.meds.map((m) => [m.id, m.raw, m.generic ?? 0, m.drugClass ?? 0, m.strength ?? 0, m.forCondition ?? 0]);
  return [p.lang, p.age ?? null, p.sex ? SEXES.indexOf(p.sex) : null, p.conditions.map((c) => CONDITIONS.indexOf(c)), meds, p.createdAt];
}
function encMeds(taken: Record<string, boolean>, meds: Med[]): J {
  const ids = meds.map((m) => m.id);
  if (Object.keys(taken).some((k) => !ids.includes(k))) return taken; // unknown ids: keep the full object
  return ids.map((id) => (taken[id] === undefined ? '-' : taken[id] ? '1' : '0')).join('');
}
function encSymptom(h: SymptomHit): J {
  const def = SYMPTOMS.find((d) => d.id === h.id);
  const out: J[] = [h.id, (h.negated ? 1 : 0) | (h.source === 'ai' ? 2 : 0), h.span];
  if (!def || def.en !== h.en || def.family !== h.family) out.push(h.en, h.family);
  return out;
}
function encCheckin(c: Checkin, prevDate: string, prevAt: number | null, meds: Med[]): J {
  const at = ms(c.at);
  return [
    dayDiff(prevDate, c.date),
    encTime(c.at, prevAt),
    c.bp ? (c.bp.pulse !== undefined ? [c.bp.sys, c.bp.dia, c.bp.pulse] : [c.bp.sys, c.bp.dia]) : 0,
    c.sugar ? [c.sugar.mgdl, KINDS.indexOf(c.sugar.kind)] : 0,
    encMeds(c.medsTaken, meds),
    c.symptoms.map(encSymptom),
    c.utterances.map((u) => [STEPS.indexOf(u.step), u.raw, encTime(u.at, at)]),
    c.triage.flags.length ? [LEVELS.indexOf(c.triage.level), c.triage.flags.map((f) => [f.id, LEVELS.indexOf(f.level), f.en, f.because])] : LEVELS.indexOf(c.triage.level),
    c.cleanEn ?? 0,
    c.done ? 1 : 0,
  ];
}

// ---------- decode (any surprise throws Bad → null) ----------
function decProfile(x: J): Profile {
  const [lang, age, sex, conds, meds, createdAt] = arr(x);
  need(LANGS.includes(lang as Lang));
  return {
    v: 1, lang: lang as Lang,
    ...(age === null ? {} : { age: num(age) }),
    ...(sex === null ? {} : { sex: pick(SEXES, sex) }),
    conditions: arr(conds).map((i) => pick(CONDITIONS, i)),
    meds: arr(meds).map((m) => {
      const [id, raw, generic, drugClass, strength, forCondition] = arr(m);
      const g = opt(generic, str), d = opt(drugClass, str), s = opt(strength, str), f = opt(forCondition, str);
      if (f !== undefined) need(CONDITIONS.includes(f as Condition));
      return { id: str(id), raw: str(raw), ...(g ? { generic: g } : {}), ...(d ? { drugClass: d } : {}), ...(s ? { strength: s } : {}), ...(f ? { forCondition: f as Condition } : {}) };
    }),
    createdAt: str(createdAt),
  };
}
function decMeds(x: J, meds: Med[]): Record<string, boolean> {
  if (typeof x === 'string') {
    need(x.length === meds.length);
    const out: Record<string, boolean> = {};
    [...x].forEach((ch, i) => { need('-01'.includes(ch)); if (ch !== '-') out[meds[i].id] = ch === '1'; });
    return out;
  }
  need(x && typeof x === 'object' && !Array.isArray(x) && Object.values(x as object).every((v) => typeof v === 'boolean'));
  return { ...(x as Record<string, boolean>) };
}
function decSymptom(x: J): SymptomHit {
  const [id, bits, span, en, family] = arr(x);
  const def = SYMPTOMS.find((d) => d.id === id);
  const b = num(bits);
  const label = en === undefined ? def?.en : str(en);
  const fam = family === undefined ? def?.family : str(family);
  need(label !== undefined && fam !== undefined);
  return { id: str(id), en: label!, family: fam as SymptomHit['family'], span: str(span), negated: (b & 1) === 1, source: b & 2 ? 'ai' : 'rules' };
}
function decTriage(x: J): Triage {
  if (typeof x === 'number') return { level: pick(LEVELS, x), flags: [] };
  const [level, flags] = arr(x);
  return {
    level: pick(LEVELS, level),
    flags: arr(flags).map((f): Flag => {
      const [id, lv, en, because] = arr(f);
      const l = pick(LEVELS, lv);
      need(l !== 'logged');
      return { id: str(id), level: l as Flag['level'], en: str(en), because: arr(because).map(str) };
    }),
  };
}

// ---------- base64url + deflate-raw ----------
function toB64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(s: string): Uint8Array {
  need(/^[A-Za-z0-9_-]+$/.test(s));
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
}
async function pipe(bytes: Uint8Array, t: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  return new Uint8Array(await new Response(new Blob([bytes.slice()]).stream().pipeThrough(t)).arrayBuffer());
}
/** Inflate, giving up past `cap` bytes: a tiny link must not be able to inflate into gigabytes in the doctor's tab. */
async function inflateCapped(bytes: Uint8Array, cap: number): Promise<Uint8Array> {
  const reader = new Blob([bytes.slice()]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) { await reader.cancel().catch(() => undefined); throw new Error('handoff too large'); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}
const MAX_LINK = 64 * 1024, MAX_JSON = 1024 * 1024;   // a 180-day history is ~15 KB of link and well under 1 MB of JSON

export async function encodeHandoff(p: Profile, history: Checkin[]): Promise<string> {
  const base = history[0]?.date ?? p.createdAt.slice(0, 10);
  let prevDate = base, prevAt: number | null = null;
  const checkins = history.map((c) => {
    const out = encCheckin(c, prevDate, prevAt, p.meds);
    prevDate = c.date; prevAt = ms(c.at) ?? prevAt;
    return out;
  });
  const json = JSON.stringify([VERSION, encProfile(p), base, checkins]); // encProfile never reads name, familyPhone or familyName
  return toB64url(await pipe(new TextEncoder().encode(json), new CompressionStream('deflate-raw')));
}

export async function decodeHandoff(s: string): Promise<{ profile: Profile; history: Checkin[] } | null> {
  try {
    const raw = s.trim().replace(/^#?d=/, '');
    need(raw.length <= MAX_LINK);
    const json = new TextDecoder('utf-8', { fatal: true }).decode(await inflateCapped(fromB64url(raw), MAX_JSON));
    const [v, prof, base, checkins] = arr(JSON.parse(json));
    need(v === VERSION);
    const profile = decProfile(prof);
    let prevDate = str(base), prevAt: number | null = null;
    need(/^\d{4}-\d{2}-\d{2}$/.test(prevDate));
    const history = arr(checkins).map((x): Checkin => {
      const [dd, at, bp, sugar, meds, symptoms, utterances, triage, cleanEn, done] = arr(x);
      const date = addDays(prevDate, num(dd));
      const atIso = decTime(at, prevAt);
      const atMs = ms(atIso);
      prevDate = date; prevAt = atMs ?? prevAt;
      const b = opt(bp, arr), g = opt(sugar, arr), clean = opt(cleanEn, str);
      return {
        v: 1, date, at: atIso,
        ...(b ? { bp: { sys: num(b[0]), dia: num(b[1]), ...(b.length > 2 ? { pulse: num(b[2]) } : {}) } } : {}),
        ...(g ? { sugar: { mgdl: num(g[0]), kind: pick(KINDS, g[1]) } } : {}),
        medsTaken: decMeds(meds, profile.meds),
        symptoms: arr(symptoms).map(decSymptom),
        utterances: arr(utterances).map((u): Utterance => { const [step, r, t] = arr(u); return { step: pick(STEPS, step), raw: str(r), at: decTime(t, atMs) }; }),
        ...(clean ? { cleanEn: clean } : {}),
        triage: decTriage(triage),
        done: done === 1,
      };
    });
    return { profile, history };
  } catch {
    return null; // corrupt, truncated, foreign or future-version payload
  }
}
