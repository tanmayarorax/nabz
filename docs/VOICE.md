# Nabz voice: human voice out, forgiving voice in

Code: `src/voice.ts`, `src/stt.ts`, `api/tts.ts`, `api/stt.ts`, `scripts/render-voice.mjs`, `public/voice/**`.

## What a patient hears, in priority order

1. **A pre-rendered human clip.** Every fixed line in `VOICE_LINES` (src/content.ts) is at `public/voice/<lang>/<key>.mp3`.
2. **A read-back assembled from human clips.** "180 by 90, சரியா?" plays `num/180` + `join/by` + `num/90` + `join/ok`, with no API call. This works for any text made only of numbers 0–300, the joiners (by, ok, BP, sugar) and whole voice lines.
3. **`/api/tts`.** This is ElevenLabs through the Vercel AI Gateway, for other dynamic text. It returns 204 on any failure.
4. **An exact-language device voice.** It is `ta-IN` for Tamil, never an English voice for Indic text.
5. **Nothing.** `say()` returns `'none'` and the UI shows big text and a badge.

`say()` resolves with the tier it used, `stop()` cancels everything, `prime()` runs on the first tap, and `preload()` warms the next clip. `voiceAvailability()` and `clipStats()` feed the Language Nutrition Label.

## Current state (2026-11-24)

| | Clips | Provider |
|---|---|---|
| ta, hi, en | 22 lines, numbers 0–300, 4 joiners | Microsoft neural via edge-tts |
| bn, te, kn, mr | 22 lines | Microsoft neural via edge-tts |

- **Total:** 1,069 clips, 14 MB, mono 48 kbps MP3 with silence trimmed.
- **The AI Gateway is blocked.** Team `prequates-projects` has no card on file. The gateway returns `403 customer_verification_required` for every speech and transcription call, and Higgsfield has 0 credits.
- **Plan B (lead-approved): Microsoft neural voices through the `edge-tts` Python package.** This is free, and Microsoft documents these voices for their locales.
  - **Caveat:** edge-tts drives the *unofficial* Edge "Read Aloud" endpoint. It is not a licensed API, and Microsoft can change or block it.
  - Clips already rendered keep working because they are static files. Treat this as a hackathon bridge, not production.
  - The licensed path is the same voices through Azure Speech, or ElevenLabs through the gateway once billing exists.
- **Switching to ElevenLabs** is one command once the gateway answers: `node scripts/render-voice.mjs --provider elevenlabs`.
  - The provider is part of every clip's hash, so everything re-renders.
  - Estimated cost: 17,300 characters × $0.00008 ≈ **$1.40**, with a `--budget` guard (default $2).
  - The provider is recorded per clip in `manifest.json` (`p`) and in `renders.json`.

## Voice choice and evidence

I can't listen, so the choice rests on three kinds of evidence:

- Microsoft documents each voice for its locale. These are native-locale neural voices, not multilingual voices stretched to Indic.
- Measured pace.
- The Scribe round trip, which is ready (`--verify`) but blocked by the gateway (below).

**Candidates.** For ta, hi and en, I rendered two test lines with every Indian-locale voice Microsoft offers at three rates (durations in `durations.txt`):

- ta: Pallavi (F), Valluvar (M)
- hi: Swara (F), Madhur (M)
- en: Neerja (F), Neerja Expressive (F), Prabhat (M)

**Relative pace** is approximate syllables per second, including edge padding. It compares voices and rates and is not an absolute speech rate.

| Voice | +0% | −8% | −15% |
|---|---|---|---|
| ta-IN-PallaviNeural | 3.48 | **3.21** | 2.97 |
| ta-IN-ValluvarNeural | 3.52 | 3.24 | 3.00 |
| hi-IN-SwaraNeural | 2.66 | **2.45** | 2.27 |
| hi-IN-MadhurNeural | 2.73 | 2.51 | 2.32 |
| en-IN-NeerjaNeural | 2.05 | **1.89** | 1.74 |
| en-IN-NeerjaExpressiveNeural | 2.09 | 1.93 | 1.78 |
| en-IN-PrabhatNeural | 2.09 | 1.92 | 1.78 |

**Chosen voices** (female, the "warm granddaughter or nurse" brief), all at **−8%**:

| Language | Voice |
|---|---|
| ta | Pallavi |
| hi | Swara |
| en | Neerja |
| bn | Tanishaa |
| te | Shruti |
| kn | Sapna |
| mr | Aarohi |

- **Why −8%:** −8% slows speech by about 8% while staying inside the range where neural prosody holds. −15% starts to sound drawn out. The final rendered lines measure about 3.9–4.3 syllables/s on trimmed audio (ta 4.02, hi 3.85, bn 4.33, te 3.89, kn 3.96, mr 3.93). That is unhurried next to typical conversational Indian-language speech of about 5–6.
- **Code-mixing:** "BP", "sugar", "tablet", "Amlong" and "WhatsApp" stay in Latin script inside the Tamil and Hindi lines, as patients say them. Microsoft's Indian-locale voices read embedded English words with an Indian accent.
- **Numbers are spoken as words a nurse would say.** In Tamil, 180 is "நூற்றி எண்பது"; in Hindi it is "एक सौ अस्सी". English keeps digits.
  - The tables are in `numberWords()` in the render script, and tests check all 301 values per language are distinct.
  - Colloquial Tamil ("நூத்தி") is understood but not used, because written forms give the cleanest pronunciation.

**Pronunciation round trip (pending).** `node scripts/render-voice.mjs --verify 6 --langs ta,hi,en` transcribes 6 lines and 3 number clips per language with Scribe v2. It reports the character error rate (CER) against the source text and the pace. It can't run until the gateway has billing. The first attempt returned the 403 above.

**Live `/api/tts` voice** (`VOICES` in `api/tts.ts`):

- It uses ElevenLabs `eleven-v3` with the premade warm female voice "Bella" (`hpp4J3VqNfWAUOO0d1Us`, the voice the gateway docs use), at speed 0.92, with `eleven-flash-v2.5` as the fallback model.
- It is untested live (blocked).
- When billing exists, compare 2–3 ElevenLabs voices with `--verify` and update `VOICES` in one place. The render script reads the same config.

## Latency (measured, headless Chrome 390×844 and 1440×900, local dev server)

| Case | Tap to first audio |
|---|---|
| First clip, cold | 160–553 ms (fetching about 40 KB of MP3) |
| Repeated clip | about 16 ms |
| Assembled read-back "180 by 90, சரியா?" | 22–106 ms to the first clip |

- **Assembled read-back total:** 3.6 s, of which 3.2 s is audio and about 130 ms is the gap between clips. The next clip is warmed while the current one plays.
- **`stop()`:** cut a 6.5 s greeting at 0.88 s, and a new `say()` cancels an assembled read-back mid-way.
- **Tip for the app:** call `preload({ key: 'greet_f' }, lang)` on load so the first tap is warm.

## Listening

`sttRoute(lang)` decides the path:

- **`'webspeech'`:** Chrome/Edge/Android Chrome, unless `noteWebSpeechFailure(lang)` was called after a `language-not-supported` or `network` error.
- **`'cloud'`:** iOS (every browser is WebKit), desktop Safari, Firefox, in-app browsers, or after a Web Speech failure. Requires MediaRecorder.
- **`'none'`:** neither is available, so the app offers Type.

`recordAndTranscribe(lang, opts)` works like this:

- **Recording:** opus/webm (or mp4 on Safari) at 32 kbps, so 15 s is about 60 KB, far under the 1.5 MB cap.
- **End-pointing:** the take ends after 1.8 s of silence once speech has been heard, at 6 s with no speech, at 15 s, or on `opts.signal` abort.
- **Upload:** it POSTs the raw bytes to `/api/stt?lang=ta`.
- **`/api/stt`:**
  - calls Scribe v2 with `languageCode` and `tagAudioEvents: false`, and strips any `(cough)` tags
  - caps the body at 1.5 MB and rate-limits to 20 per minute per IP
  - stores nothing and logs nothing
  - returns `{text}`, or `{text: null, reason}`
- **While the gateway is blocked,** `/api/stt` answers `{text: null}` and the app falls back to Type. GET `/api/stt` and GET `/api/tts` report `{stt|tts: false}` for 5 minutes after a 401, 402 or 403.

## Re-rendering

```bash
python3 -m venv /tmp/edge && /tmp/edge/bin/pip install edge-tts         # once
node scripts/render-voice.mjs --python /tmp/edge/bin/python --dry       # see what changed
node scripts/render-voice.mjs --python /tmp/edge/bin/python --concurrency 8
```

- **Idempotent:** only lines whose text, voice, rate or post-processing changed are re-rendered.
- **Pruning:** keys removed from `VOICE_LINES` are deleted.
- **Stale-clip test:** `tests/voice.test.ts` fails if any clip's text differs from `VOICE_LINES`, so a stale clip can't ship silently.
- **Timing:** about 0.6 s per clip at concurrency 8.
