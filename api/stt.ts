// Listening fallback where Chrome Web Speech is missing or fails (iOS, Safari, Firefox, some languages).
// POST /api/stt?lang=ta with the raw recording as the body (audio/webm or audio/mp4, <= 1.5 MB)
// -> 200 {text} from ElevenLabs Scribe v2 via the AI Gateway, or 200 {text:null, reason} on any failure.
// No storage, no logging of audio or text.
// `.js` suffix: package.json is "type":"module", so Node ESM needs the extension at runtime; TS maps it to tts.ts.
import { gatewayToken } from './tts.js';

export const TRANSCRIBE_URL = 'https://ai-gateway.vercel.sh/v4/ai/transcription-model';
export const STT_MODEL = 'elevenlabs/scribe-v2';
export const MAX_AUDIO = 1_500_000;
const LANG_SET = new Set<string>(['ta', 'hi', 'en', 'bn', 'te', 'kn', 'mr']);
const TYPES = new Set(['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg', 'audio/wav', 'audio/x-m4a', 'audio/aac']);
const TIMEOUT_MS = 12000;
const RATE_MAX = 20;
const RATE_WINDOW_MS = 60_000;
const DOWN_MS = 5 * 60_000;

// shortcut: per-instance memory, so the limit multiplies with instances; upgrade to Vercel Firewall rate limiting if abused.
const hits = new Map<string, { n: number; start: number }>();
let downUntil = 0;
export function _reset(): void { hits.clear(); downUntil = 0; }

const json = (body: unknown): Response =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const fail = (reason: string): Response => json({ text: null, reason });

function rateLimited(req: Request, now: number): boolean {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > RATE_WINDOW_MS) hits.delete(k);
  const e = hits.get(ip);
  if (!e || now - e.start > RATE_WINDOW_MS) { hits.set(ip, { n: 1, start: now }); return false; }
  e.n += 1;
  return e.n > RATE_MAX;
}

/** Drop Scribe's audio-event tags such as "(cough)" or "[music]"; collapse whitespace. */
export function cleanTranscript(s: string): string {
  return s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

export type TranscribeResult = { ok: true; text: string } | { ok: false; status: number; reason: string };

/** One gateway transcription call. Shared with the voice-selection round trip in scripts/render-voice.mjs. */
export async function gatewayTranscribe(audio: Uint8Array, mediaType: string, lang: string, bearer: string, signal?: AbortSignal): Promise<TranscribeResult> {
  try {
    const res = await fetch(TRANSCRIBE_URL, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${bearer}`,
        'ai-gateway-protocol-version': '0.0.1',
        'ai-transcription-model-specification-version': '4',
        'ai-model-id': STT_MODEL,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        audio: Buffer.from(audio).toString('base64'),
        mediaType,
        providerOptions: { elevenlabs: { languageCode: lang, tagAudioEvents: false } },
      }),
    });
    if (!res.ok) return { ok: false, status: res.status, reason: String(res.status) };
    const j = await res.json() as { text?: unknown };
    return typeof j.text === 'string' ? { ok: true, text: cleanTranscript(j.text) } : { ok: false, status: 502, reason: 'parse' };
  } catch (e) {
    return { ok: false, status: 0, reason: (e as Error).name === 'AbortError' ? 'timeout' : 'network' };
  }
}

export async function handle(req: Request): Promise<Response> {
  const now = Date.now();
  if (req.method === 'GET') return json({ stt: now >= downUntil });
  if (req.method !== 'POST') return fail('method');
  const lang = new URL(req.url, 'http://x').searchParams.get('lang') ?? '';
  const type = (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!LANG_SET.has(lang) || !TYPES.has(type)) return fail('input');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO) return fail('too_large');
  if (rateLimited(req, now)) return fail('rate');
  let audio: Uint8Array;
  try { audio = new Uint8Array(await req.arrayBuffer()); } catch { return fail('input'); }
  if (audio.length > MAX_AUDIO) return fail('too_large');
  if (audio.length < 200) return fail('empty');
  if (now < downUntil) return fail('down');

  const bearer = await gatewayToken();
  if (!bearer) return fail('auth');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await gatewayTranscribe(audio, type, lang, bearer, ctrl.signal);
    if (!r.ok) {
      if ([401, 402, 403].includes(r.status)) downUntil = Date.now() + DOWN_MS;
      return fail(r.reason);
    }
    return json({ text: r.text || null });
  } finally {
    clearTimeout(timer);
  }
}

export default { fetch: handle };
