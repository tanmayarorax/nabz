// POST {text, lang} -> audio/mpeg in Nabz's human voice, through the Vercel AI Gateway (SPEC §8).
// Contract: 200 audio/mpeg on success; 204 (empty) on ANY failure, so the client falls back to the device voice.
// GET -> {tts: boolean}: false while the gateway recently failed (e.g. the team has no billing yet), so the UI can badge.
// Never logs request text. Web-signature function (`export default { fetch }`), Node.js runtime.
import { createHash } from 'node:crypto';
import { getVercelOidcToken } from '@vercel/oidc';
import type { Lang } from '../src/types.js';

export const SPEECH_URL = 'https://ai-gateway.vercel.sh/v4/ai/speech-model';

export interface VoiceSpec {
  model: string;            // exact AI Gateway model id
  voice: string;            // provider voice id
  speed?: number;           // < 1 is slower; elders prefer unhurried speech
  fallbackModel?: string;   // same voice, faster/cheaper model, tried once if the main one fails
}

// The live (dynamic) voice per language. Chosen and evidenced in docs/VOICE.md; the pre-rendered clips record their own
// provider in public/voice/manifest.json. The same ElevenLabs voice speaks every language so read-backs match the clips' warmth.
const ELEVEN_FEMALE = 'hpp4J3VqNfWAUOO0d1Us'; // ElevenLabs "Bella" (premade, warm, documented in the AI Gateway speech docs)
const live = (speed = 0.92): VoiceSpec => ({ model: 'elevenlabs/eleven-v3', voice: ELEVEN_FEMALE, speed, fallbackModel: 'elevenlabs/eleven-flash-v2.5' });
export const VOICES: Record<Lang, VoiceSpec> = {
  ta: live(), hi: live(), en: live(), bn: live(), te: live(), kn: live(), mr: live(),
};

const LANG_SET = new Set<string>(['ta', 'hi', 'en', 'bn', 'te', 'kn', 'mr']);
export const MAX_TEXT = 300;
const MAX_BODY = 4096;
const TIMEOUT_MS = 8000;
const RATE_MAX = 30;
const RATE_WINDOW_MS = 60_000;
const CACHE_MAX = 120;
const DOWN_MS = 5 * 60_000;

/** Bearer for the gateway: an API key if configured, else the Vercel OIDC token (deployments and linked local dev). */
export async function gatewayToken(): Promise<string | null> {
  const key = process.env.AI_GATEWAY_API_KEY;
  if (key) return key;
  try { return await getVercelOidcToken(); } catch { return null; }
}

export type GatewayResult = { ok: true; audio: Uint8Array } | { ok: false; status: number; reason: string };

/** One gateway speech call. Shared with scripts/render-voice.mjs so the build and the live route speak identically. */
export async function gatewaySpeech(spec: VoiceSpec, model: string, text: string, lang: Lang, bearer: string, signal?: AbortSignal): Promise<GatewayResult> {
  try {
    const res = await fetch(SPEECH_URL, {
      method: 'POST',
      signal,
      headers: {
        Authorization: `Bearer ${bearer}`,
        'ai-gateway-protocol-version': '0.0.1',
        'ai-speech-model-specification-version': '4',
        'ai-model-id': model,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        text,
        voice: spec.voice,
        outputFormat: 'mp3',
        speed: spec.speed,
        language: lang,
        providerOptions: { elevenlabs: { languageCode: lang } },
      }),
    });
    if (!res.ok) {
      let reason = String(res.status);
      try { const j = await res.json() as { error?: { type?: string } }; if (j.error?.type) reason = j.error.type; } catch { /* non-JSON error */ }
      return { ok: false, status: res.status, reason };
    }
    const j = await res.json() as { audio?: unknown };
    if (typeof j.audio !== 'string' || !j.audio) return { ok: false, status: 502, reason: 'no_audio' };
    const audio = new Uint8Array(Buffer.from(j.audio, 'base64'));
    return audio.length > 64 ? { ok: true, audio } : { ok: false, status: 502, reason: 'short_audio' };
  } catch (e) {
    return { ok: false, status: 0, reason: (e as Error).name === 'AbortError' ? 'timeout' : 'network' };
  }
}

// ---- per-instance state (Fluid compute keeps it warm between requests) ----
// shortcut: per-instance memory, so the limit and cache multiply with instances; upgrade to Vercel Firewall rate limiting / Blob cache if abused.
const hits = new Map<string, { n: number; start: number }>();
const cache = new Map<string, Uint8Array>();
let downUntil = 0;

export function _reset(): void { hits.clear(); cache.clear(); downUntil = 0; }

function rateLimited(req: Request, now: number): boolean {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start > RATE_WINDOW_MS) hits.delete(k);
  const e = hits.get(ip);
  if (!e || now - e.start > RATE_WINDOW_MS) { hits.set(ip, { n: 1, start: now }); return false; }
  e.n += 1;
  return e.n > RATE_MAX;
}

const noContent = (reason: string): Response =>
  new Response(null, { status: 204, headers: { 'cache-control': 'no-store', 'x-nabz-tts': reason } });

export function textHash(spec: VoiceSpec, lang: string, text: string): string {
  return createHash('sha256').update(`${spec.model}|${spec.voice}|${spec.speed}|${lang}|${text}`).digest('hex').slice(0, 32);
}

function audioResponse(bytes: Uint8Array, etag: string): Response {
  return new Response(bytes as unknown as BodyInit, {
    status: 200,
    headers: { 'content-type': 'audio/mpeg', 'cache-control': 'private, max-age=604800, immutable', etag: `"${etag}"` },
  });
}

export async function handle(req: Request): Promise<Response> {
  const now = Date.now();
  if (req.method === 'GET') {
    return new Response(JSON.stringify({ tts: now >= downUntil }), { status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
  }
  if (req.method !== 'POST') return noContent('method');
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return noContent('input');
  let text = '';
  let lang = '';
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return noContent('input');
    const body = JSON.parse(raw) as { text?: unknown; lang?: unknown };
    text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim() : '';
    lang = typeof body.lang === 'string' ? body.lang : '';
  } catch { return noContent('input'); }
  if (!text || text.length > MAX_TEXT || !LANG_SET.has(lang)) return noContent('input');
  if (rateLimited(req, now)) return noContent('rate');

  const spec = VOICES[lang as Lang];
  const etag = textHash(spec, lang, text);
  if ((req.headers.get('if-none-match') ?? '').replace(/"/g, '') === etag) {
    return new Response(null, { status: 304, headers: { etag: `"${etag}"` } });
  }
  const hit = cache.get(etag);
  if (hit) { cache.delete(etag); cache.set(etag, hit); return audioResponse(hit, etag); }
  if (now < downUntil) return noContent('down');

  const bearer = await gatewayToken();
  if (!bearer) return noContent('auth');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    let r = await gatewaySpeech(spec, spec.model, text, lang as Lang, bearer, ctrl.signal);
    if (!r.ok && spec.fallbackModel && r.status !== 403 && r.status !== 401 && r.reason !== 'timeout') {
      r = await gatewaySpeech(spec, spec.fallbackModel, text, lang as Lang, bearer, ctrl.signal);
    }
    if (!r.ok) {
      // Account-level refusals (no card, no credits, bad auth) will not fix themselves per request: stop calling for a while.
      if ([401, 402, 403].includes(r.status)) downUntil = Date.now() + DOWN_MS;
      return noContent(r.reason);
    }
    cache.set(etag, r.audio);
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
    return audioResponse(r.audio, etag);
  } finally {
    clearTimeout(timer);
  }
}

export default { fetch: handle };
