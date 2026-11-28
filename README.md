# Nabz (नब्ज़, "pulse")

**A daily voice check-in for blood pressure and sugar, in your own language.** The patient speaks. Her family is alerted when it matters. Her doctor gets the month in English.

Built for **India Runs on Voice** (Scaler × Wispr Flow), Healthcare track. It also fits the Everyday access track ("hands-free apps for older users").

- **Live:** https://nabz-health.vercel.app
- **Demo video (3 min):** https://nabz-health.vercel.app/demo.mp4
- **Try it in 30 seconds:** https://nabz-health.vercel.app/app?demo=ta (Tamil), https://nabz-health.vercel.app/app?demo=hi (Hindi), https://nabz-health.vercel.app/app?demo=en (English). https://nabz-health.vercel.app/app?demo=ta-red shows an emergency day.
- **Investor deck:** [docs/Nabz-Investor-Deck.pdf](docs/Nabz-Investor-Deck.pdf) · **Demo script:** [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) · **Market sources:** [docs/MARKET.md](docs/MARKET.md)

> Not a medical device. In an emergency call 108 / 112.

## Why

India has 315 million people with hypertension and 101 million with diabetes (ICMR-INDIAB, *Lancet Diabetes & Endocrinology*, 2023). Diagnosis isn't the main gap. Control is: WHO (2023) estimates that only about 37% of hypertensive Indians are diagnosed and 30% are treated.

Control happens at home, every day, between doctor visits. The people who most need daily tracking are the least able to use today's apps:

- About 10.6% of Indians speak English (Census 2011).
- The 60+ population will grow from 149 million (2022) to 347 million (2050) (UNFPA India Ageing Report 2023).
- Elders often can't type, and their children often live in another city.

The track brief from Madurai puts it in one line:

> *"Paatikku English theriyaadhu… symptoms-a Tamil-la sonna podhum, doctor-ku English summary varanum."*
> ("Grandma doesn't speak English. She should describe her symptoms in Tamil, and the doctor should get an English summary.")

Nabz goes further than one visit. It covers every day in between.

## The demo in 30 seconds

1. Nabz greets Meenakshi Paati, 72, in Madurai, in a warm, natural Tamil voice: *"வணக்கம் பாட்டி! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க."* ("Good morning, Paati! Did you check your BP today? Tell me the number.")
2. She says *"nooththi enbadhu by thoNNooru"* (180 by 90). Nabz reads it back for a yes or no: *"180 by 90, சரியா?"* ("180 by 90, right?")
3. Sugar, medicines and symptoms are handled the same way. "Thalai vali illa" ("no headache") is recorded as a **denied** symptom.
4. A deterministic rule decides the level: **CHECK TODAY**, which means "Call your doctor today". Her son Karthik in Pune gets a pre-filled WhatsApp message, and she taps send.
5. At the monthly visit, Dr Rao scans a QR code. He gets a 30-day English summary: a one-liner, trend charts, adherence, flags with dates, what she said next to the clean English, and a FHIR R4 export.

## How it works

```
 voice (Web Speech, ta-IN / hi-IN / en-IN …)
   │
   ▼
 parse.ts      spoken numbers in every form: "nooththi enbadhu", "ek sau assi", "upar 150 neeche 90"
 symptoms.ts   lexicon cues in native script + romanised, with negation ("illa", "nahi", "no")
 drugs.ts      Indian brand → generic ("Amlong" → amlodipine)
   │
   ▼  every value is read back for a yes or no
 checkin.ts    the step engine: BP → sugar → meds → symptoms
   │
   ▼
 flags.ts      deterministic rules → EMERGENCY / CHECK TODAY / LOGGED
   │                  ▲
   │                  └─ optional AI (api/assist.ts) may only RAISE to CHECK TODAY, never lower, never EMERGENCY
   ▼
 history.ts    localStorage on the phone, no server database
 summary.ts    doctor one-liner, family WhatsApp text
 handoff.ts    {profile, history} → compressed URL fragment (#d=…) → doctor view
 fhir.ts       FHIR R4 bundle (LOINC 8480-6, 8462-4, 2339-0, 1558-6)
 voice.ts      pre-rendered neural-voice clips per language, exact-language browser voice as fallback
 api/call/*    the same check-in over an ordinary phone call (Twilio webhooks, speech or keypad), same engine and rules
```

- **Stack:** Vite multi-page, vanilla TypeScript, Vitest, Vercel Functions.
- **Dependencies:** two runtime dependencies, `@vercel/oidc` (the AI Gateway token) and `qrcode-generator` (the doctor QR).
- **Pages:** `/` is the landing page. `/app` is the patient app. `/app#d=<payload>` is the doctor view, `/app#label` is the Language Nutrition Label, and `/app?demo=call` is the phone-call simulator.
- **Phone calls:** the call flow runs end to end in the simulator against the real call endpoints. A live phone number needs Twilio keys (`TWILIO_*`, `CALL_STATE_SECRET`), and none are set yet.

## Safety

These rules are enforced in code and tests:

- **Rules decide every alert.** `src/flags.ts` is plain code with thresholds from common clinical guidance. The optional language model can raise a day to CHECK TODAY at most. It can never lower a level and can never create EMERGENCY.
- **No reassurance verdicts.** No content string in any language says "safe", "normal", "fine" or their equivalents. A test greps every string. The three levels are EMERGENCY, CHECK TODAY and LOGGED.
- **No diagnosis and no dose advice.** The only medicine line is "Ask your doctor before changing medicines." The single instruction Nabz gives is standard hypoglycaemia first aid.
- **Emergency means a full-screen takeover** with a large `tel:108` button.
- **Every number is read back** before it is saved. Large yes/no buttons and typing are always available. "Don't know" skips the step.

The alert thresholds are in [SPEC.md §6](SPEC.md).

## Privacy

- History lives only on the phone, in `localStorage`. There is no server database.
- The doctor link carries the data in the URL **fragment** (`#d=…`). Browsers don't send the fragment to the server.
- The name and the family phone number are not stored on any server, and they never enter the doctor link or the optional AI call.
- The optional AI call sends transcript text only. It sends no name, number or age, and it is not logged.
- Nabz sends nothing on its own. Family messages open WhatsApp pre-filled, and the patient taps send.

## Languages (honest)

| Level | Languages | What that means |
|---|---|---|
| First-class | Tamil (script + Tanglish), Hindi (Devanagari + Hinglish), English | Full lexicon, spoken-number parsing, demo, tests, pre-rendered voice clips |
| Supported | Bengali, Telugu, Kannada, Marathi | UI and core lexicon, pre-rendered voice clips |

Recognition uses the browser's speech engine, and its quality varies by language and device. Where an exact-language voice is missing, Nabz shows large text and a badge. It never reads Indic text in an English voice. The `/app#label` page computes each language's coverage from the code: recognition support, human-voice clips, device voice, lexicon cues, number-word coverage and passing fixtures.

The Tamil and Hindi copy still needs review by native speakers before any real-patient use.

## Language-fair by construction

*The English Default* (Arora et al., 2026) measured that Indian languages need from 3.45 (Urdu) to 13.04 (Malayalam) times the tokens of English per interaction under a widely used tokenizer, which rations what a model can do for them. So in Nabz every decision and every spoken prompt uses no AI tokens: rules, parsers and pre-rendered voice. One optional AI pass after the check-in turns her words into clean English for the doctor, and it can only raise the level. Cloud transcription is a fallback only on browsers without speech recognition. The deck scores Nabz on the paper's 100-point Language-Fair Procurement Standard.

## Run it

### With Docker (one command)

```bash
docker compose up --build
```

Open http://localhost:3000. That's all: no keys, no extra steps.

| URL | What |
|---|---|
| http://localhost:3000 | Landing page |
| http://localhost:3000/app?demo=ta | Tamil check-in demo (plays by itself, with sound) |
| http://localhost:3000/app?demo=hi | Hindi demo |
| http://localhost:3000/app?demo=ta-red | An emergency day |
| http://localhost:3000/app#label | Language Nutrition Label |
| http://localhost:3000/app?demo=call | Phone-call simulator |

The container builds the Vite site, bundles the `/api` functions, and serves both from `server.mjs` (Node, no extra dependencies) with the same clean URLs and security headers as `vercel.json`.

### Environment variables

**All optional.** Without any of them, the patient app, the doctor view, the label and the call simulator all work. To use them, copy `.env.example` to `.env`; `docker compose` reads it automatically.

| Variable | Used by | Effect |
|---|---|---|
| `AI_GATEWAY_API_KEY` | `api/assist.ts`, `api/tts.ts`, `api/stt.ts` | Vercel AI Gateway key. Turns on the optional clean-English note for the doctor, live neural TTS for dynamic lines, and cloud transcription on browsers without speech recognition. |
| `LLM_MODEL` | `api/assist.ts` | Overrides the first model tried (default `google/gemini-2.5-flash-lite`, then fallbacks). |
| `CALL_STATE_SECRET` | `api/call/*` | Signs phone-call state. Set any long random string for real calls. |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` | `api/call/*` | Real phone calls through Twilio Voice. |
| `DEMO_CALL_KEY` | `api/call/outbound.ts` | Bearer key that protects the outbound-call endpoint. |

### Without Docker

```bash
npm install
npx vite            # http://localhost:5173 (landing), /app.html (app)
npx vitest run      # tests
npm run build       # type-check + production build
```

### Third-party services (downstream dependencies)

| Layer | Provider | Required? |
|---|---|---|
| Speech-to-text | Browser Web Speech API; ElevenLabs Scribe v2 via Vercel AI Gateway as fallback | Browser only |
| Voice | Pre-rendered Microsoft neural voices (static files in `public/voice/`); ElevenLabs v3 via AI Gateway for live lines | No key needed for the clips |
| Language model | Gemini 2.5 Flash-Lite via AI Gateway (with fallbacks) for the optional doctor note | Optional |
| Telephony | Twilio Voice | Optional |
| Family messages | WhatsApp click-to-chat links (`wa.me`) | No key |

## Tests

Vitest covers:

- the spoken-number parsers
- symptom extraction with negation
- every alert rule
- the step engine
- history and streaks
- the doctor summary and the FHIR bundle
- the handoff round-trip
- the banned-words grep over all content

Run `npx vitest run`: 2,921 tests across 33 files pass.

## Credits

- **Team:**
  - **Tanmay Arora** (Kresera Technologies), lead author of *The English Default*.
  - **Himani Todi**, co-author of *The English Default*.
- **Built by voice** with Wispr Flow.
- **Data sources** are listed in [docs/MARKET.md](docs/MARKET.md): ICMR-INDIAB 2023, WHO hypertension report 2023, Census of India 2011, UNFPA India Ageing Report 2023.
- **Clinical thresholds** follow common published guidance and are stated in SPEC.md §6. They are not a substitute for a clinician.
