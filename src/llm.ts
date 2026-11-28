// Client for the optional AI assist (/api/assist). Every failure resolves to null: the rules never wait on this,
// and nothing here can lower or create an alert (that is flags.mergeAi's job, and it only raises to check_today).
// Sends transcript text only: no name, phone or age (SPEC §5).
import type { Lang } from './types.js';

const ENDPOINT = '/api/assist';
const CLIENT_TIMEOUT_MS = 6000;
const MAX_TEXTS = 12;
const MAX_TEXT = 600; // matches api/assist.ts

export interface CleanResult { clean_en: string | null; symptoms: string[]; check_today: boolean; reason_en: string | null }

/**
 * texts: the patient's raw utterances (original language). allowed: symptom ids the AI may return (SYMPTOMS ids).
 * known: numbers the rules already parsed (BP, sugar), so the server accepts them in the English note.
 */
export async function assistClean(
  texts: string[], lang: Lang, opts: { allowed: string[]; known?: number[] },
): Promise<CleanResult | null> {
  const said = texts.map((t) => t.trim().slice(0, MAX_TEXT)).filter(Boolean).slice(-MAX_TEXTS);
  if (!said.length) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), CLIENT_TIMEOUT_MS);
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ task: 'clean', texts: said, lang, allowed: opts.allowed, known: opts.known ?? [] }),
    });
    if (!res.ok) return null;
    const r = (await res.json()) as { ok?: unknown; data?: unknown };
    if (r.ok !== true || !r.data || typeof r.data !== 'object') return null;
    const d = r.data as Record<string, unknown>;
    // Network data: re-check the shape here even though the server validated it.
    const allowed = new Set(opts.allowed);
    return {
      clean_en: typeof d.clean_en === 'string' && d.clean_en.trim() ? d.clean_en.trim() : null,
      symptoms: Array.isArray(d.symptoms) ? [...new Set(d.symptoms.filter((x): x is string => typeof x === 'string' && allowed.has(x)))] : [],
      check_today: d.check_today === true,
      reason_en: typeof d.reason_en === 'string' && d.reason_en.trim() ? d.reason_en.trim() : null,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
