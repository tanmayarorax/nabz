// POST /api/call/start: Twilio's Voice webhook (inbound calls) and the Url of every outbound call.
// ?s=<state> (outbound: the patient's profile, sealed) → greeting + first question.
// ?lang=ta|hi|en[&family=<Indian mobile>] (simulator, or a number configured per language) → the demo patient's check-in.
// Neither → a language menu on the keypad (1 Tamil, 2 Hindi, 3 English).
import { clipFinder, decodeState, demoSession, formOf, opening, originOf, requestOrigin, xml, type CallState } from './_core.js';
import { isCallLang } from './_lines.js';

export async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST' && req.method !== 'GET') return new Response('method not allowed', { status: 405 });
  let form: URLSearchParams;
  try { form = await formOf(req); } catch { return new Response('bad request', { status: 400 }); }
  if (requestOrigin(req, form) === 'bad') return new Response('forbidden', { status: 403 });
  const q = new URL(req.url).searchParams;
  const origin = originOf(req);
  const ctx = { origin, clip: clipFinder(origin) };
  const now = Date.now();
  let st: CallState;
  if (q.has('s')) {
    const d = decodeState(q.get('s'), now);
    if (!d) return xml([{ hangup: true }]);
    st = d;
  } else {
    const lang = q.get('lang');
    st = isCallLang(lang)
      ? { v: 1, ph: 'flow', tries: 0, lang, t: now, s: demoSession(lang, q.get('family') ?? undefined) }
      : { v: 1, ph: 'lang', tries: 0, lang: 'ta', t: now };
  }
  return xml((await opening(ctx, st)).verbs);
}

export default { fetch: handle };
