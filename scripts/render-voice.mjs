#!/usr/bin/env node
// Pre-renders Nabz's human voice (SPEC §8) into public/voice/:
//   <lang>/<key>.mp3       every line of VOICE_LINES in src/content.ts
//   <lang>/num/<n>.mp3     numbers 0..300 (ta, hi, en) so read-backs like "180 by 90, சரியா?" need no API call
//   <lang>/join/<id>.mp3   joiners: "by", "சரியா?" / "सही है?" / "right?", "BP", "sugar"
//   manifest.json          what the client (src/voice.ts) may play, with a version hash and the provider per clip
//   renders.json           build bookkeeping: hash, provider, voice, characters and duration per file
// Idempotent: a clip is re-rendered only when its text, voice or settings hash changed (or --force).
//
// Usage: node scripts/render-voice.mjs [--provider edge|elevenlabs] [--langs ta,hi,en] [--only lines|nums]
//                                      [--dry] [--force] [--budget 2.0] [--concurrency 6] [--python /path/to/python]
//   edge:       Microsoft neural voices through the `edge-tts` Python package (free; unofficial Edge read-aloud API,
//               see docs/VOICE.md). Needs a Python with edge_tts installed: --python or EDGE_TTS_PYTHON or python3.
//   elevenlabs: ElevenLabs through the Vercel AI Gateway (VOICES in api/tts.ts), OIDC token from .env.local.
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, mkdtempSync, statSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'voice');
const LANGS = ['ta', 'hi', 'en', 'bn', 'te', 'kn', 'mr'];
export const NUM_LANGS = ['ta', 'hi', 'en'];
export const NUM_MAX = 300;
const POST_VERSION = 'p2'; // bump when post-processing changes, to re-encode everything
const PRICE_PER_CHAR = { 'elevenlabs/eleven-v3': 0.00008, 'elevenlabs/eleven-v4': 0.00008, 'elevenlabs/eleven-multilingual-v2': 0.00008, 'elevenlabs/eleven-v4-turbo': 0.00004, 'elevenlabs/eleven-flash-v2.5': 0.00004 };

// ---------- number words (what a nurse would say aloud, not digits) ----------
const TA_UNITS = ['பூஜ்ஜியம்', 'ஒன்று', 'இரண்டு', 'மூன்று', 'நான்கு', 'ஐந்து', 'ஆறு', 'ஏழு', 'எட்டு', 'ஒன்பது', 'பத்து',
  'பதினொன்று', 'பன்னிரண்டு', 'பதிமூன்று', 'பதினான்கு', 'பதினைந்து', 'பதினாறு', 'பதினேழு', 'பதினெட்டு', 'பத்தொன்பது'];
const TA_TENS = { 2: ['இருபது', 'இருபத்தி'], 3: ['முப்பது', 'முப்பத்தி'], 4: ['நாற்பது', 'நாற்பத்தி'], 5: ['ஐம்பது', 'ஐம்பத்தி'],
  6: ['அறுபது', 'அறுபத்தி'], 7: ['எழுபது', 'எழுபத்தி'], 8: ['எண்பது', 'எண்பத்தி'], 9: ['தொண்ணூறு', 'தொண்ணூற்றி'] };
const TA_HUNDREDS = { 1: ['நூறு', 'நூற்றி'], 2: ['இருநூறு', 'இருநூற்றி'], 3: ['முன்னூறு', 'முன்னூற்றி'] };
const HI_0_99 = ('शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस ' +
  'पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस ' +
  'तैंतालीस चवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ ' +
  'इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर ' +
  'उनासी अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे ' +
  'छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');
const HI_HUNDREDS = ['', 'एक सौ', 'दो सौ', 'तीन सौ'];

function ta(n) {
  if (n < 20) return TA_UNITS[n];
  if (n < 100) { const [whole, pre] = TA_TENS[Math.floor(n / 10)]; return n % 10 ? `${pre} ${TA_UNITS[n % 10]}` : whole; }
  const [whole, pre] = TA_HUNDREDS[Math.floor(n / 100)];
  return n % 100 ? `${pre} ${ta(n % 100)}` : whole;
}
function hi(n) {
  if (n < 100) return HI_0_99[n];
  return n % 100 ? `${HI_HUNDREDS[Math.floor(n / 100)]} ${HI_0_99[n % 100]}` : HI_HUNDREDS[Math.floor(n / 100)];
}
/** The spoken form of n (0..300) in a first-class language. English stays digits: every engine reads them naturally. */
export function numberWords(lang, n) {
  if (!Number.isInteger(n) || n < 0 || n > NUM_MAX) throw new Error(`number out of range: ${n}`);
  if (lang === 'ta') return ta(n);
  if (lang === 'hi') return hi(n);
  if (lang === 'en') return String(n);
  throw new Error(`no number words for ${lang}`);
}

export const JOINERS = {
  ta: { by: 'by', ok: 'சரியா?', bp: 'BP', sugar: 'sugar' },
  hi: { by: 'by', ok: 'सही है?', bp: 'BP', sugar: 'sugar' },
  en: { by: 'by', ok: 'right?', bp: 'BP', sugar: 'sugar' },
};

// ---------- providers ----------
export const EDGE = {
  rate: '-8%', // a little slower than default for elders, still natural
  voices: {
    ta: 'ta-IN-PallaviNeural', hi: 'hi-IN-SwaraNeural', en: 'en-IN-NeerjaNeural', bn: 'bn-IN-TanishaaNeural',
    te: 'te-IN-ShrutiNeural', kn: 'kn-IN-SapnaNeural', mr: 'mr-IN-AarohiNeural',
  },
};

const EDGE_PY = `
import asyncio, json, sys
import edge_tts
jobs = json.load(open(sys.argv[1], encoding='utf-8'))
async def one(j, sem):
    err = ''
    async with sem:
        for attempt in range(4):
            try:
                await edge_tts.Communicate(j['text'], j['voice'], rate=j['rate']).save(j['out'])
                print(json.dumps({'ok': True, 'out': j['out']}), flush=True)
                return
            except Exception as e:
                err = str(e)[:200]
                await asyncio.sleep(1 + attempt * 2)
    print(json.dumps({'ok': False, 'out': j['out'], 'err': err}), flush=True)
async def main():
    sem = asyncio.Semaphore(int(sys.argv[2]))  # created inside the running loop (Python 3.9 binds it at creation)
    await asyncio.gather(*(one(j, sem) for j in jobs))
asyncio.run(main())
`;

function findPython(explicit) {
  const cands = [explicit, process.env.EDGE_TTS_PYTHON, 'python3'].filter(Boolean);
  for (const py of cands) {
    const r = spawnSync(py, ['-c', 'import edge_tts'], { stdio: 'ignore' });
    if (r.status === 0) return py;
  }
  throw new Error('edge provider needs a Python with edge_tts: python3 -m venv v && v/bin/pip install edge-tts, then --python v/bin/python');
}

async function renderEdge(jobs, tmp, opts) {
  const py = findPython(opts.python);
  const spec = jobs.map((j) => ({ text: j.text, voice: j.voice, rate: j.rate, out: j.raw }));
  const file = join(tmp, 'jobs.json');
  writeFileSync(file, JSON.stringify(spec));
  const script = join(tmp, 'edge_batch.py');
  writeFileSync(script, EDGE_PY);
  const failed = [];
  let done = 0;
  await new Promise((res, rej) => {
    const p = spawn(py, [script, file, String(opts.concurrency)], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        try { const r = JSON.parse(line); done++; if (!r.ok) failed.push(`${relative(tmp, r.out)}: ${r.err}`); } catch { /* ignore */ }
        if (done % 50 === 0) process.stdout.write(`  ${done}/${jobs.length}\n`);
      }
    });
    p.on('error', rej);
    p.on('close', (code) => (code === 0 ? res() : rej(new Error(`edge-tts exited ${code}`))));
  });
  return failed;
}

function loadEnvLocal() {
  const f = join(ROOT, '.env.local');
  if (!existsSync(f)) return;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

async function renderEleven(jobs, opts, tts) {
  loadEnvLocal();
  const bearer = await tts.gatewayToken();
  if (!bearer) throw new Error('no AI Gateway token (.env.local VERCEL_OIDC_TOKEN or AI_GATEWAY_API_KEY)');
  const failed = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const j = jobs[next++];
      const r = await tts.gatewaySpeech(j.spec, j.spec.model, j.text, j.lang, bearer);
      if (r.ok) writeFileSync(j.raw, r.audio);
      else {
        failed.push(`${j.path}: ${r.reason}`);
        if ([401, 402, 403].includes(r.status)) { next = jobs.length; break; } // account-level refusal: stop spending attempts
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency }, worker));
  return failed;
}

// ---------- post-processing ----------
const hasFfmpeg = () => spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
/** Trim leading/trailing silence (tighter for number/joiner clips that get assembled), mono 48 kbps MP3. */
function post(raw, out, kind) {
  const tail = kind === 'line' ? 0.25 : 0.06;
  const trim = `silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.03,areverse,silenceremove=start_periods=1:start_threshold=-48dB:start_silence=${tail},areverse`;
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-af', trim, '-ac', '1', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '48k', out]);
  if (r.status !== 0) throw new Error(`ffmpeg failed on ${raw}: ${r.stderr}`);
}
function durationSec(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' });
  const d = Number.parseFloat(r.stdout);
  return Number.isFinite(d) ? Math.round(d * 1000) / 1000 : null;
}

// ---------- jobs ----------
const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);

export async function loadVoiceLines() {
  try {
    const { runnerImport } = await import('vite');
    const { module } = await runnerImport(join(ROOT, 'src', 'content.ts'));
    const v = module.VOICE_LINES;
    if (!v || typeof v !== 'object') return null;
    // Phone-call lines (api/call/_lines.ts) render as call_<key>; dynamic read-backs are assembled from number clips instead.
    const call = (await runnerImport(join(ROOT, 'api', 'call', '_lines.ts'))).module;
    const out = structuredClone(v);
    for (const [lang, lines] of Object.entries(call.CALL_LINES ?? {})) {
      for (const [key, text] of Object.entries(lines)) if (!call.DYNAMIC?.has(key)) (out[lang] ??= {})[`call_${key}`] = text;
    }
    // The ?demo= read-backs render whole (demo_<hash>): src/voice.ts matches them by text, so the video never drops to a device voice.
    const [checkin, history] = await Promise.all(['checkin', 'history'].map(async (f) => (await runnerImport(join(ROOT, 'src', `${f}.ts`))).module));
    for (const { lang, text } of demoReadbacks({ content: module, checkin, history })) (out[lang] ??= {})[`demo_${sha(text)}`] = text;
    return out;
  } catch (e) {
    console.warn(`! could not load VOICE_LINES from src/content.ts (${e.message.split('\n')[0]})`);
    return null;
  }
}

/** The read-backs each ?demo= script speaks, mirroring src/main.ts (demoAnswer, onAnswer) over the same engine. Pure but for `now`. */
export function demoReadbacks({ content, checkin, history }, now = new Date()) {
  const out = [];
  for (const id of content.DEMO_IDS) {
    const d = content.DEMO[id];
    const seeded = history.seedDemo(d.lang, now);
    let s = checkin.startCheckin(seeded.profile, seeded.history, now);
    for (let step, guard = 0; (step = checkin.nextStep(s)) && guard < 20; guard++) {
      const text = step.id === 'bp' ? d.bp : step.id === 'sugar' ? d.sugar : step.id === 'symptoms' ? d.symptoms
        : step.medId ? d.med[Math.max(0, s.profile.meds.findIndex((m) => m.id === step.medId))] ?? d.yes : d.meds_all;
      const a = checkin.applyAnswer(s, step, text, now);
      if (!a.readback) { s = a.session.skipped.length > s.skipped.length ? a.session : checkin.skip(s, step); continue; }
      const all = checkin.readbacks(a.session);
      const rbs = all.length ? all : [a.readback];
      s = checkin.confirm(a.session);
      if (rbs.every((r) => r.kind === 'bp' || r.kind === 'sugar')) continue; // already assembled from the number-word clips
      // Same normalisation as voice.say(): the on-screen '·' is spoken as a pause.
      const said = content.spokenReadback(rbs, d.lang, a.session.profile).replace(/\s*·\s*/g, ', ').replace(/\s+/g, ' ').trim();
      if (!out.some((r) => r.lang === d.lang && r.text === said)) out.push({ lang: d.lang, text: said });
    }
  }
  return out;
}

async function loadTts() {
  const { runnerImport } = await import('vite');
  return (await runnerImport(join(ROOT, 'api', 'tts.ts'))).module;
}

/** Every clip the app can play, with the text to speak. Pure: used by the tests too. */
export function planJobs(voiceLines, { langs = LANGS, only = null } = {}) {
  const jobs = [];
  for (const lang of langs) {
    if (only !== 'nums') for (const [key, text] of Object.entries(voiceLines?.[lang] ?? {})) {
      if (!/^[a-z0-9_]+$/i.test(key) || typeof text !== 'string' || !text.trim()) continue;
      jobs.push({ lang, kind: 'line', id: key, path: `${lang}/${key}.mp3`, text: text.trim() });
    }
    if (only !== 'lines' && NUM_LANGS.includes(lang)) {
      for (let n = 0; n <= NUM_MAX; n++) jobs.push({ lang, kind: 'num', id: String(n), path: `${lang}/num/${n}.mp3`, text: numberWords(lang, n) });
      for (const [id, text] of Object.entries(JOINERS[lang])) jobs.push({ lang, kind: 'join', id, path: `${lang}/join/${id}.mp3`, text });
    }
  }
  return jobs;
}

/** The client manifest: only clips that exist on disk, each with a short version hash for cache-busting. */
export function buildManifest(renders) {
  const langs = {};
  for (const [path, r] of Object.entries(renders)) {
    const L = (langs[r.lang] ??= { lines: {}, joins: {}, nums: null });
    if (r.kind === 'line') L.lines[r.id] = { text: r.text, h: r.h, p: r.provider };
    else if (r.kind === 'join') L.joins[r.id] = { text: r.text, h: r.h, p: r.provider };
    else if (r.kind === 'num') {
      const n = Number(r.id);
      L._nums ??= new Set();
      L._nums.add(n);
      L._numH = sha(`${L._numH ?? ''}${path}${r.h}`);
      L._numP = r.provider;
    }
  }
  for (const L of Object.values(langs)) {
    if (L._nums) {
      // Contiguous from 0: the client trusts the range, so a gap means no range at all rather than a 404 mid-sentence.
      let to = -1;
      while (L._nums.has(to + 1)) to++;
      L.nums = to >= 0 ? { from: 0, to, h: L._numH, p: L._numP } : null;
    }
    delete L._nums; delete L._numH; delete L._numP;
  }
  return { v: 1, generated: new Date().toISOString(), langs };
}

function parseArgs(argv) {
  const o = { provider: 'edge', langs: LANGS, only: null, dry: false, force: false, budget: 2.0, concurrency: 6, python: null, verify: 0 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => argv[++i];
    if (a === '--provider') o.provider = val();
    else if (a === '--langs') o.langs = val().split(',').filter((l) => LANGS.includes(l));
    else if (a === '--only') o.only = val();
    else if (a === '--dry') o.dry = true;
    else if (a === '--force') o.force = true;
    else if (a === '--budget') o.budget = Number(val());
    else if (a === '--concurrency') o.concurrency = Math.max(1, Number(val()) || 1);
    else if (a === '--python') o.python = val();
    else if (a === '--verify') o.verify = Math.max(1, Number(val()) || 6);
    else throw new Error(`unknown argument ${a}`);
  }
  if (!['edge', 'elevenlabs'].includes(o.provider)) throw new Error('--provider must be edge or elevenlabs');
  return o;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.verify) return verify(opts);
  const lines = await loadVoiceLines();
  if (!lines) console.warn('! VOICE_LINES missing: rendering numbers and joiners only');
  const tts = opts.provider === 'elevenlabs' ? await loadTts() : null;
  const rendersFile = join(OUT, 'renders.json');
  const renders = existsSync(rendersFile) ? JSON.parse(readFileSync(rendersFile, 'utf8')) : {};

  const all = planJobs(lines, opts).map((j) => {
    if (opts.provider === 'edge') {
      const voice = EDGE.voices[j.lang];
      return { ...j, provider: 'edge', voice, rate: EDGE.rate, h: sha(`edge|${voice}|${EDGE.rate}|${j.text}|${POST_VERSION}`) };
    }
    const spec = tts.VOICES[j.lang];
    return { ...j, provider: `elevenlabs:${spec.model}`, voice: spec.voice, spec, h: sha(`el|${spec.model}|${spec.voice}|${spec.speed}|${j.text}|${POST_VERSION}`) };
  });
  const pending = all.filter((j) => opts.force || renders[j.path]?.h !== j.h || !existsSync(join(OUT, j.path)));
  const chars = pending.reduce((n, j) => n + j.text.length, 0);
  const price = opts.provider === 'elevenlabs' ? PRICE_PER_CHAR[tts.VOICES.ta.model] ?? 0.00008 : 0;
  const est = chars * price;
  console.log(`provider=${opts.provider} clips=${all.length} pending=${pending.length} chars=${chars} est=$${est.toFixed(4)}`);
  if (opts.dry) { for (const j of pending.slice(0, 20)) console.log(`  ${j.path}  ${j.text}`); return; }
  if (est > opts.budget) throw new Error(`estimated $${est.toFixed(2)} exceeds --budget ${opts.budget}`);

  const tmp = mkdtempSync(join(tmpdir(), 'nabz-voice-'));
  const failed = new Set();
  if (pending.length) {
    for (const j of pending) j.raw = join(tmp, j.path.replace(/\//g, '__'));
    const errs = opts.provider === 'edge' ? await renderEdge(pending, tmp, opts) : await renderEleven(pending, opts, tts);
    for (const e of errs) { console.warn(`  ! ${e}`); failed.add(e.split(':')[0]); }
    const ff = hasFfmpeg();
    if (!ff) console.warn('! ffmpeg missing: clips are written untrimmed');
    let ok = 0;
    for (const j of pending) {
      if (!existsSync(j.raw) || statSync(j.raw).size < 64) continue;
      const out = join(OUT, j.path);
      mkdirSync(dirname(out), { recursive: true });
      if (ff) post(j.raw, out, j.kind); else renameSync(j.raw, out);
      renders[j.path] = { lang: j.lang, kind: j.kind, id: j.id, text: j.text, h: j.h, provider: j.provider, voice: j.voice, chars: j.text.length, sec: ff ? durationSec(out) : null };
      ok++;
    }
    console.log(`rendered ${ok}/${pending.length}`);
  }
  rmSync(tmp, { recursive: true, force: true });

  // Forget clips that are no longer planned in the rendered languages (a key removed from VOICE_LINES), and delete their files.
  const planned = new Set(planJobs(lines, { langs: LANGS }).map((j) => j.path));
  for (const path of Object.keys(renders)) {
    if (!planned.has(path) && (lines || renders[path].kind !== 'line')) {
      rmSync(join(OUT, path), { force: true });
      delete renders[path];
    }
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(rendersFile, `${JSON.stringify(renders, null, 1)}\n`);
  const manifest = buildManifest(renders);
  writeFileSync(join(OUT, 'manifest.json'), `${JSON.stringify(manifest)}\n`);
  const summary = Object.fromEntries(Object.entries(manifest.langs).map(([l, L]) => [l, `${Object.keys(L.lines).length} lines, nums ${L.nums ? `0-${L.nums.to}` : 'none'}, ${Object.keys(L.joins).length} joiners`]));
  console.log('manifest:', summary);
  if (failed.size) process.exitCode = 1;
}

// ---------- --verify N: pronunciation round trip ----------
/** Character error rate after dropping punctuation, case and spaces (scripts differ in spacing conventions). */
export function cer(ref, hyp) {
  const norm = (x) => x.toLowerCase().normalize('NFC').replace(/[\s.,!?।॥;:"'“”‘’()…\-]/g, '');
  const a = [...norm(ref)], b = [...norm(hyp)];
  if (!a.length) return b.length ? 1 : 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return Math.min(1, prev[b.length] / a.length);
}

/** Transcribe N rendered lines (+ 3 number clips) per language with Scribe v2 and report CER and pace. */
async function verify(opts) {
  loadEnvLocal();
  const { runnerImport } = await import('vite');
  const stt = (await runnerImport(join(ROOT, 'api', 'stt.ts'))).module;
  const tts = await loadTts();
  const bearer = await tts.gatewayToken();
  if (!bearer) throw new Error('no AI Gateway token');
  const renders = JSON.parse(readFileSync(join(OUT, 'renders.json'), 'utf8'));
  const rows = [];
  for (const lang of opts.langs) {
    const mine = Object.entries(renders).filter(([, r]) => r.lang === lang);
    const pick = [...mine.filter(([, r]) => r.kind === 'line').slice(0, opts.verify), ...mine.filter(([, r]) => r.kind === 'num' && ['180', '90', '210'].includes(r.id))];
    for (const [path, r] of pick) {
      const t = await stt.gatewayTranscribe(new Uint8Array(readFileSync(join(OUT, path))), 'audio/mpeg', lang, bearer);
      if (!t.ok) { console.log(`${path}  transcription failed: ${t.reason}`); if ([401, 402, 403].includes(t.status)) return; continue; }
      const numOk = r.kind === 'num' && t.text.replace(/\D/g, '') === r.id;
      const e = numOk ? 0 : cer(r.text, t.text);
      rows.push({ lang, path, cer: e, cps: r.sec ? r.chars / r.sec : null });
      console.log(`${path}  CER ${(e * 100).toFixed(0)}%  "${t.text}"`);
    }
  }
  for (const lang of opts.langs) {
    const R = rows.filter((x) => x.lang === lang);
    if (!R.length) continue;
    const avg = (k) => R.map((x) => x[k]).filter((v) => v != null).reduce((a, b, _, all) => a + b / all.length, 0);
    console.log(`${lang}: ${R.length} clips, mean CER ${(avg('cer') * 100).toFixed(1)}%, ${avg('cps').toFixed(1)} chars/s`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
