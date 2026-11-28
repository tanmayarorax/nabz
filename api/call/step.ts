// POST /api/call/step?s=<state>: every <Gather> result (SpeechResult, Confidence, Digits) → the next TwiML.
import { clipFinder, decodeState, formOf, inputOf, originOf, requestOrigin, turn, xml } from './_core.js';

export async function handle(req: Request): Promise<Response> {
  if (req.method !== 'POST') return new Response('method not allowed', { status: 405 });
  let form: URLSearchParams;
  try { form = await formOf(req); } catch { return new Response('bad request', { status: 400 }); }
  if (requestOrigin(req, form) === 'bad') return new Response('forbidden', { status: 403 });
  const st = decodeState(new URL(req.url).searchParams.get('s'));
  if (!st) return xml([{ hangup: true }]); // tampered or expired: end the call politely rather than error
  const origin = originOf(req);
  return xml((await turn({ origin, clip: clipFinder(origin) }, st, inputOf(form))).verbs);
}

export default { fetch: handle };
