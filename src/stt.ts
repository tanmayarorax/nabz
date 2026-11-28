// Which listening path a device uses, and the recorded fallback when Web Speech is missing or fails:
// record with MediaRecorder (<= 15 s, opus/webm or mp4), POST to /api/stt, get {text} from Scribe v2 with a language hint.
import type { Lang } from './types.js';
import { inAppBrowser, sttSupported } from './speech.js';

export type SttRoute = 'webspeech' | 'cloud' | 'none';

const MAX_MS = 15_000;
const MAX_BYTES = 1_500_000;
const SILENCE_MS = 1800;      // stop this long after speech has been heard and gone quiet
const NO_SPEECH_MS = 6000;    // give up waiting for the first sound after this
const UPLOAD_TIMEOUT_MS = 15_000;
const LEVEL_SPEECH = 0.04;    // RMS of the time-domain signal that counts as voice

const failed = new Set<Lang>();
const ua = (): string => (typeof navigator !== 'undefined' ? navigator.userAgent : '');

/** Apple WebKit (any iOS browser, desktop Safari): its recognition is unreliable for Indic languages, so record instead. */
function appleWebKit(): boolean {
  const u = ua();
  if (/iPhone|iPad|iPod/.test(u)) return true;
  return /Safari\//.test(u) && /Macintosh/.test(u) && !/Chrome\/|Chromium\/|Edg\//.test(u);
}

export function canRecord(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { MediaRecorder?: unknown }).MediaRecorder === 'function'
    && typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** Call when Web Speech reports 'language-not-supported' / 'network' / 'service-not-allowed' for a language: later turns record instead. */
export function noteWebSpeechFailure(lang: Lang): void { failed.add(lang); }

/** Which path listening will take for this language on this device. */
export function sttRoute(lang: Lang): SttRoute {
  if (sttSupported() && !appleWebKit() && !inAppBrowser() && !failed.has(lang)) return 'webspeech';
  return canRecord() ? 'cloud' : 'none';
}

function pickMime(): string {
  const MR = (window as unknown as { MediaRecorder: typeof MediaRecorder }).MediaRecorder;
  for (const t of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try { if (MR.isTypeSupported?.(t)) return t; } catch { /* keep looking */ }
  }
  return '';
}

export interface RecordOpts {
  maxMs?: number;                       // hard cap, default and maximum 15 s
  signal?: AbortSignal;                 // abort = stop recording now and transcribe what was said
  onState?: (s: 'recording' | 'uploading') => void;
  onLevel?: (rms: number) => void;      // 0..1, for a live meter
}

let cloudCheck: { at: number; ok: Promise<boolean> } | null = null;
/** Whether /api/stt can transcribe right now (GET reports false while the gateway refuses). Cached for a minute. */
export function cloudSttAvailable(): Promise<boolean> {
  if (cloudCheck && Date.now() - cloudCheck.at < 60_000) return cloudCheck.ok;
  const ok = (async () => {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 3000);
      const res = await fetch('/api/stt', { method: 'GET', signal: ctrl.signal }).finally(() => clearTimeout(t));
      return res.ok && (await res.json() as { stt?: unknown }).stt === true;
    } catch { return false; }
  })();
  cloudCheck = { at: Date.now(), ok };
  return ok;
}

/** Until the next minute's check, report cloud STT as unavailable, so callers offer Type instead of asking again. */
function markCloudDown(): void { cloudCheck = { at: Date.now(), ok: Promise.resolve(false) }; }

/** Record one answer and transcribe it in `lang`. Resolves null on denial, silence, oversize or any failure,
 *  and without opening the mic when the server cannot transcribe (so nobody speaks into the void). */
export async function recordAndTranscribe(lang: Lang, opts: RecordOpts = {}): Promise<string | null> {
  if (!canRecord() || opts.signal?.aborted) return null;
  if (!(await cloudSttAvailable())) return null;
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch { return null; }

  const stopTracks = (): void => { for (const t of stream.getTracks()) t.stop(); };
  const MR = (window as unknown as { MediaRecorder: typeof MediaRecorder }).MediaRecorder;
  const mime = pickMime();
  let rec: MediaRecorder;
  try { rec = new MR(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32_000 } : { audioBitsPerSecond: 32_000 }); } catch { stopTracks(); return null; }

  const chunks: Blob[] = [];
  let heard = false;
  const blob = await new Promise<Blob | null>((resolve) => {
    let ended = false;
    let ctx: AudioContext | null = null;
    let raf: ReturnType<typeof setInterval> | undefined;
    const end = (): void => {
      if (ended) return;
      ended = true;
      clearTimeout(cap); clearTimeout(noSpeech); clearInterval(raf);
      opts.signal?.removeEventListener('abort', end);
      try { if (rec.state !== 'inactive') rec.stop(); else resolve(null); } catch { resolve(null); }
      void ctx?.close().catch(() => {});
    };
    rec.ondataavailable = (e: BlobEvent) => { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = () => { stopTracks(); resolve(chunks.length ? new Blob(chunks, { type: (rec.mimeType || mime || 'audio/webm') }) : null); };
    rec.onerror = () => end();
    const cap = setTimeout(end, Math.min(opts.maxMs ?? MAX_MS, MAX_MS));
    const noSpeech = setTimeout(() => { if (!heard) end(); }, NO_SPEECH_MS);
    opts.signal?.addEventListener('abort', end);

    // Voice-activity end-pointing where Web Audio exists; elsewhere the cap or the caller's abort ends the take.
    const AC = (window as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext });
    const Ctor = AC.AudioContext ?? AC.webkitAudioContext;
    if (Ctor) {
      try {
        ctx = new Ctor();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        let quietSince = 0;
        raf = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += v * v;
          const rms = Math.sqrt(sum / buf.length);
          opts.onLevel?.(Math.min(1, rms * 4));
          const now = Date.now();
          if (rms >= LEVEL_SPEECH) { heard = true; quietSince = 0; }
          else if (heard) { quietSince ||= now; if (now - quietSince > SILENCE_MS) end(); }
        }, 100);
      } catch { /* no analyser: rely on the cap */ }
    } else {
      heard = true; // cannot measure; don't let the no-speech timer cut a real answer
    }
    try { rec.start(); opts.onState?.('recording'); } catch { end(); }
  });
  stopTracks();
  if (!blob || blob.size < 200 || blob.size > MAX_BYTES) return null;

  opts.onState?.('uploading');
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), UPLOAD_TIMEOUT_MS);
  try {
    const res = await fetch(`/api/stt?lang=${lang}`, {
      method: 'POST',
      headers: { 'content-type': (blob.type || 'audio/webm').split(';')[0] },
      body: blob,
      signal: ctrl.signal,
    });
    if (!res.ok) { markCloudDown(); return null; }
    const j = await res.json() as { text?: unknown; reason?: unknown };
    if (typeof j.text === 'string' && j.text.trim()) return j.text.trim();
    // Silence or an oversize take is the patient's; any other reason (403, down, auth, rate, timeout) is the server's.
    if (typeof j.reason === 'string' && j.reason !== 'empty' && j.reason !== 'too_large') markCloudDown();
    return null;
  } catch {
    markCloudDown();
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Test hook. */
export function _reset(): void { failed.clear(); cloudCheck = null; }
