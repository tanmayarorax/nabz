// POST /api/call/outbound {to, lang, family?} with `Authorization: Bearer <DEMO_CALL_KEY>`:
// places a real call through the Twilio REST API (fetch + Basic auth, no SDK). The call's Url carries the demo patient's
// sealed state, so the webhooks need no database. 503 {configured:false} until TWILIO_* and DEMO_CALL_KEY are set.
import { timingSafeEqual } from 'node:crypto';
import { demoSession, encodeState, indianMobile, originOf } from './_core.js';
import { isCallLang } from './_lines.js';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

// Per-instance limits: a stolen key can place at most a few calls before someone notices (Twilio geo-permissions are the backstop).
const PER_IP = 3, GLOBAL = 20, WINDOW_MS = 10 * 60_000;
const hits = new Map<string, number[]>();
function limited(key: string, max: number, now: number): boolean {
  const xs = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (xs.length >= max) { hits.set(key, xs); return true; }
  xs.push(now);
  hits.set(key, xs);
  return false;
}
export function _reset(): void { hits.clear(); }

function keyOk(req: Request, want: string): boolean {
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got), b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json(405, { error: 'POST only' });
  const { TWILIO_ACCOUNT_SID: sid, TWILIO_AUTH_TOKEN: token, TWILIO_FROM: from, DEMO_CALL_KEY: key } = process.env;
  if (!sid || !token || !from || !key) return json(503, { configured: false });
  if (!keyOk(req, key)) return json(401, { error: 'unauthorized' });
  const now = Date.now();
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim() || 'unknown';
  if (limited(`ip:${ip}`, PER_IP, now) || limited('global', GLOBAL, now)) return json(429, { error: 'rate limited' });

  let body: { to?: unknown; lang?: unknown; family?: unknown };
  try {
    const raw = await req.text();
    if (raw.length > 2000) return json(413, { error: 'too large' });
    body = JSON.parse(raw) as typeof body;
  } catch { return json(400, { error: 'invalid JSON' }); }
  const to = indianMobile(typeof body.to === 'string' ? body.to : undefined);
  if (!to) return json(400, { error: 'to must be an Indian mobile number' });
  if (!isCallLang(body.lang)) return json(400, { error: 'lang must be ta, hi or en' });
  const family = typeof body.family === 'string' ? body.family : undefined;
  if (family && !indianMobile(family)) return json(400, { error: 'family must be an Indian mobile number' });

  const s = encodeState({ v: 1, ph: 'flow', tries: 0, lang: body.lang, t: now, s: demoSession(body.lang, family) });
  const url = `${originOf(req)}/api/call/start?s=${s}`;
  const form = new URLSearchParams({ To: to, From: from, Url: url, Method: 'POST', Timeout: '40' });
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Calls.json`, {
      method: 'POST',
      headers: { Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form,
      signal: AbortSignal.timeout(10_000),
    });
    const out = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (!res.ok) return json(502, { ok: false, twilioStatus: res.status, code: out.code ?? null, message: out.message ?? null });
    return json(200, { ok: true, sid: out.sid ?? null });
  } catch {
    return json(504, { ok: false, error: 'twilio unreachable' });
  }
}

export default { fetch: handle };
