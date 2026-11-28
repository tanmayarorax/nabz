// A tiny typed TwiML builder (and the matching parser the call simulator uses).
// Only the verbs Nabz needs. Every text node and attribute is escaped, so words a patient speaks can never become markup;
// URLs must be a relative path or http(s), and Dial takes only a phone number. TeXML (Telnyx) accepts the same output.

export interface GatherOpts {
  input: 'speech' | 'dtmf' | 'speech dtmf';
  action: string;
  language?: string;          // BCP-47, e.g. 'ta-IN'
  speechTimeout?: 'auto' | number;
  timeout?: number;           // seconds of silence before giving up
  numDigits?: number;
  finishOnKey?: string;       // '#' by default on Twilio; '' disables
  actionOnEmptyResult?: boolean;
  hints?: string;
}
export type Prompt = { play: string } | { say: string; lang: string; voice?: string } | { pause: number };
export type Verb =
  | Prompt
  | { gather: GatherOpts; prompts: Prompt[] }
  | { dial: string; timeout?: number; callerId?: string }
  | { redirect: string }
  | { hangup: true };

// XML 1.0 allows tab, LF, CR, U+0020–U+D7FF, U+E000–U+FFFD and U+10000–U+10FFFF; everything else is dropped.
const INVALID = /[^\t\n\r\u{20}-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu; // with /u a lone surrogate is its own code point
const ENT: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

export function esc(s: string): string {
  return String(s).replace(INVALID, '').replace(/[&<>"']/g, (c) => ENT[c]);
}

function url(u: string): string {
  if (!/^(\/(?!\/)|https?:\/\/)/i.test(u)) throw new Error(`TwiML: refusing url ${JSON.stringify(u.slice(0, 40))}`);
  return u;
}
function num(n: number): string {
  if (!Number.isFinite(n) || n < 0) throw new Error(`TwiML: bad number ${n}`);
  return String(n);
}
const PHONE = /^\+?[0-9]{6,15}$/;

function attrs(a: Record<string, string | undefined>): string {
  return Object.entries(a).filter(([, v]) => v !== undefined).map(([k, v]) => ` ${k}="${esc(v!)}"`).join('');
}

function verb(v: Verb): string {
  if ('play' in v) return `<Play>${esc(url(v.play))}</Play>`;
  if ('say' in v) return `<Say${attrs({ language: v.lang, voice: v.voice })}>${esc(v.say)}</Say>`;
  if ('pause' in v) return `<Pause length="${num(v.pause)}"/>`;
  if ('gather' in v) {
    const g = v.gather;
    const a = attrs({
      input: g.input, action: url(g.action), method: 'POST', language: g.language,
      speechTimeout: g.speechTimeout === undefined ? undefined : g.speechTimeout === 'auto' ? 'auto' : num(g.speechTimeout),
      timeout: g.timeout === undefined ? undefined : num(g.timeout),
      numDigits: g.numDigits === undefined ? undefined : num(g.numDigits),
      finishOnKey: g.finishOnKey, actionOnEmptyResult: g.actionOnEmptyResult ? 'true' : undefined, hints: g.hints,
    });
    return `<Gather${a}>${v.prompts.map(verb).join('')}</Gather>`;
  }
  if ('dial' in v) {
    if (!PHONE.test(v.dial) || (v.callerId && !PHONE.test(v.callerId))) throw new Error('TwiML: Dial takes only a phone number');
    return `<Dial${attrs({ timeout: v.timeout === undefined ? undefined : num(v.timeout), callerId: v.callerId })}>${v.dial}</Dial>`;
  }
  if ('redirect' in v) return `<Redirect method="POST">${esc(url(v.redirect))}</Redirect>`;
  return '<Hangup/>';
}

export function twiml(verbs: Verb[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>${verbs.map(verb).join('')}</Response>`;
}

// ---------- parsing (for the in-browser simulator; handles exactly what twiml() emits, which is all our server sends) ----------
interface Node { name: string; attrs: Record<string, string>; kids: Node[]; text: string }
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!);

function tree(xml: string): Node {
  const root: Node = { name: '#root', attrs: {}, kids: [], text: '' };
  const stack = [root];
  const re = /<\?[^>]*\?>|<(\/?)([A-Za-z]+)((?:\s+[A-Za-z]+="[^"]*")*)\s*(\/?)>|([^<]+)|(<)/g;
  for (const m of xml.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[6]) throw new Error('TwiML: malformed markup');
    if (m[5] !== undefined) { top.text += unesc(m[5]); continue; }
    if (!m[2]) continue; // XML declaration
    if (m[1]) {
      if (top.name !== m[2]) throw new Error(`TwiML: unexpected </${m[2]}>`);
      stack.pop();
      continue;
    }
    const node: Node = { name: m[2], attrs: {}, kids: [], text: '' };
    for (const a of m[3].matchAll(/([A-Za-z]+)="([^"]*)"/g)) node.attrs[a[1]] = unesc(a[2]);
    top.kids.push(node);
    if (!m[4]) stack.push(node);
  }
  if (stack.length !== 1) throw new Error('TwiML: unclosed element');
  return root;
}

const n = (s: string | undefined) => (s === undefined ? undefined : Number(s));
function toVerb(x: Node): Verb {
  const a = x.attrs;
  switch (x.name) {
    case 'Play': return { play: x.text };
    case 'Say': return { say: x.text, lang: a.language ?? '', ...(a.voice ? { voice: a.voice } : {}) };
    case 'Pause': return { pause: Number(a.length ?? 1) };
    case 'Gather': {
      const g: GatherOpts = { input: a.input as GatherOpts['input'], action: a.action };
      if (a.language) g.language = a.language;
      if (a.speechTimeout) g.speechTimeout = a.speechTimeout === 'auto' ? 'auto' : Number(a.speechTimeout);
      if (a.timeout) g.timeout = n(a.timeout);
      if (a.numDigits) g.numDigits = n(a.numDigits);
      if (a.finishOnKey !== undefined) g.finishOnKey = a.finishOnKey;
      if (a.actionOnEmptyResult === 'true') g.actionOnEmptyResult = true;
      if (a.hints) g.hints = a.hints;
      return { gather: g, prompts: x.kids.map(toVerb) as Prompt[] };
    }
    case 'Dial': return { dial: x.text.trim(), ...(a.timeout ? { timeout: Number(a.timeout) } : {}), ...(a.callerId ? { callerId: a.callerId } : {}) };
    case 'Redirect': return { redirect: x.text };
    case 'Hangup': return { hangup: true };
    default: throw new Error(`TwiML: unsupported verb <${x.name}>`);
  }
}

/** Parse a TwiML document (as returned by /api/call/*) into verbs. Throws on anything that is not a <Response>. */
export function parseTwiml(xml: string): Verb[] {
  const root = tree(xml);
  const resp = root.kids[0];
  if (!resp || resp.name !== 'Response' || root.kids.length !== 1) throw new Error('TwiML: no <Response> root');
  return resp.kids.map(toVerb);
}
