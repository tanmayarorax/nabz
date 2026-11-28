# Nabz (नब्ज़, "pulse"): a daily voice companion for BP and sugar, in your own language

Entry for **India Runs on Voice** (Scaler × Wispr Flow), Healthcare track. It also serves the Everyday access track ("hands-free apps for older users").

Track brief (Madurai): *"Paatikku English theriyaadhu, uh, symptoms-a Tamil-la sonna podhum, doctor-ku like English summary varanum."* ("Grandma doesn't speak English; she should describe her symptoms in Tamil, and the doctor should get an English summary.")

Nabz goes further. It covers every day between visits, not one visit: the patient speaks, the family is alerted, and the doctor gets a month in English.

## 1. Problem (pitch numbers come only from docs/MARKET.md, sourced)
- **Scale:** 315 M Indians have hypertension and 101 M have diabetes, plus 136 M with prediabetes (ICMR-INDIAB, Lancet Diabetes & Endocrinology 2023).
- **Control is the gap, not diagnosis.** WHO (2023) says only 37% of hypertensive Indians are diagnosed and 30% are treated. Another 67 M would need effective treatment to reach 50% control. Better control could avert 4.6 M deaths by 2040.
- **NCDs cause about 60% of deaths in India** (SRS 2024; WHO coverage cites up to 63%).
- **The users can't use forms.** About 10.6% of Indians speak English (Census 2011). The 60+ population grows from 149 M (2022) to 347 M (2050) (UNFPA 2023). Elders can't type readings into English apps, and family members live in other cities.
- **Today's apps (BeatO, Sugar.fit, Fitterfly and others) are English-first, use forms or sensors, and are built for the patient alone.** The builder must verify this before the pitch claims it.

## 2. Users
- **Patient: Meenakshi Paati, 72, Madurai.** Hypertension and type 2 diabetes. Takes Amlong 5 (amlodipine) and Glycomet 500 (metformin). Speaks Tamil mixed with English ("BP", "sugar", "tablet"). Can't type.
- **Family: her son Karthik, in Pune.** Gets WhatsApp nudges and alerts.
- **Doctor: Dr Rao.** Sees Paati monthly. Wants a 30-day English trend in 15 seconds.

## 3. Daily check-in (the core loop, about 60 seconds, voice only)
1. **The greeting.** Nabz greets her by voice, in a warm human voice in her language, not a robotic one: "வணக்கம் பாட்டி! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க." ("Good morning, Paati! Did you check your BP today? Tell me the number.")
2. **She says:** "nooththi enbadhu by thoNNooru" (180 by 90). Nabz parses 180/90 and reads it back: "180 by 90, சரியா?" ("180 by 90, right?"). She says ஆமா ("yes").
3. **Sugar,** if diabetic: "Sugar 210, saapdradhukku munnaadi" ("Sugar 210, before eating"). Nabz parses 210 mg/dL, fasting.
4. **Medicines:** "BP maathirai pottacha? Sugar maathirai?" ("Did you take your BP tablet? Your sugar tablet?") She answers yes or no for each.
5. **Symptoms:** "ஏதாவது கஷ்டம் இருக்கா?" ("Any trouble today?") She answers freely, and symptoms are extracted with negation ("thalai vali illa" means headache is DENIED).
6. **The verdict, spoken and shown.** There are 3 levels, and none of them is "safe" or "normal":
   - **EMERGENCY:** a full-screen takeover with "Call 108 now". A big tel:108 button, and the family alert is pre-filled.
   - **CHECK TODAY:** "Call your doctor today", with a family nudge.
   - **LOGGED:** "Noted. See you tomorrow." It shows today's tile and the streak.
7. Every value is read back for a yes/no. Large yes/no buttons are always shown. "Don't know" skips the step. Type is always available.

## 4. Other screens
- **Onboarding by voice (once):** language, conditions ("sugar, BP irukku": "I have sugar and BP"), and medicines ("Amlong, Glycomet": brand to generic, read back), plus an optional family WhatsApp number and age/sex. Everything is stored only on the phone (localStorage).
- **Home:** a big mic, "Today's check-in", the streak, the last 7 days as large readable tiles, and "Show my doctor".
- **Family alert:** a `wa.me/<number>?text=` prefilled message in the family's language or English. The patient taps send. Nabz sends nothing itself.
- **Doctor view** (`/app#d=<payload>`), English:
  - a one-liner: "72F · HTN + T2DM · 30 d: BP avg 152/94 (↑), 4 readings ≥180/110 · FBS avg 168 · Adherence: amlodipine 83%, metformin 70% · 2 dizziness episodes"
  - trend charts (BP sys/dia, sugar), an adherence strip, the flags list with dates
  - a "What she said → Clean English" panel with the raw words, fillers struck through. This is the sponsor's "Filler removed" motif.
  - meds as brand → generic
  - Print, Copy, and FHIR R4 download (Observations with LOINC 8480-6 / 8462-4 / 2339-0 / 1558-6, MedicationStatement, Condition)
- **Language Nutrition Label** (`/app#label`, see §9).
- **Landing page** (`/`): the product story for judges and investors.

## 5. Safety (non-negotiable)
- **Deterministic rules (src/flags.ts) decide every alert.** The LLM can never lower a level and never creates EMERGENCY. Its maximum effect is to raise to CHECK TODAY or add a symptom marked AI.
- **Words that never appear:** "safe", "normal", "fine", "சரியாக உள்ளது" ("it's all right"), "सुरक्षित" ("safe"), "ठीक है" ("it's okay") as a verdict, and their equivalents. A test greps every content string.
- **Never diagnose. Never advise a dose change.** The only medicine wording allowed is "Ask your doctor before changing medicines." Hypoglycaemia first aid ("eat 3 spoons of sugar or glucose, recheck in 15 minutes") is the single allowed instruction, because it is standard first aid.
- **No server storage.** History lives on the phone. The doctor link carries data in the URL fragment, which the server never sees. The optional AI calls send only transcript text: no name, number or age, never logged.
- **Footer:** "Not a medical device. In an emergency call 108 / 112."

## 6. Alert rules (src/flags.ts; thresholds from common clinical guidance, stated in docs)
- **EMERGENCY:**
  - BP ≥180 systolic or ≥120 diastolic WITH any of: chest pain, breathlessness, severe headache, confusion, one-side weakness, face droop, slurred speech, vision loss or blurred vision
  - any stroke sign on its own
  - chest pain with sweating, breathlessness or arm/jaw pain
  - sugar <54 mg/dL, or sugar <70 with confusion or fainting
  - sugar >400 with vomiting, confusion or breathlessness
  - unconscious, seizure, vomiting blood
- **CHECK TODAY:**
  - BP ≥180/110 without symptoms
  - BP <90/60 with dizziness or fainting
  - sugar 54–69 (show the first-aid steps)
  - sugar >300
  - fever ≥3 days in a diabetic
  - a foot wound in a diabetic
  - 3+ consecutive days of missed meds (this triggers a family nudge, not the doctor)
  - chest pain, breathlessness, severe headache, confusion or fainting when no EMERGENCY rule is met
- **Trend flags (doctor view only):**
  - 7-day average BP ≥160/100
  - 3+ readings ≥180/110 in 30 days
  - 2+ sugars <70 in 30 days
  - adherence <80%

## 7. Languages
- **First-class** (full lexicon, demo, tests, human voice): Tamil (Tamil script plus Tanglish), Hindi (Devanagari plus Hinglish), English.
- **Supported** (UI, core lexicon, human voice where the provider supports it): Bengali, Telugu, Kannada, Marathi.
- Numbers are spoken in every way people really say them: "nooththi enbadhu" (180, Tamil), "ek sau assi" (180, Hindi), "one eighty", "180 by 90", "upar 150 neeche 90" ("150 on top, 90 below"), "sugar do sau das" (sugar 210).

## 8. Human voice 
- **Fixed lines** (greetings, questions, verdicts, first aid) are pre-rendered at build time into `public/voice/<lang>/<key>.mp3`. They use a human-quality multilingual TTS: ElevenLabs v3 or multilingual v2, or the best Indic voice available through the Vercel AI Gateway or Higgsfield. Each is checked per language.
- **Dynamic read-backs** ("180 by 90, சரியா?") are either assembled from pre-rendered number clips or produced by `/api/tts`, a server route to the same provider with caching.
- **The fallback** is the browser voice, but only an exact-language voice, never an English voice for Indic text. Without one, show big text and a badge.
- `src/voice.ts` is the single entry point: `say(key | {text}, lang): Promise<void>`, `stop()`, `prime()`.

## 9. Language-fair by construction ("The English Default", Arora et al., 2026, the owner's paper)
- Indian languages pay 4.08–13.04× English per interaction under a common tokenizer. Nabz therefore runs its whole patient path natively and with no tokens: rules, parsers and pre-rendered voice.
- English appears only on the doctor's screen, through one optional direct call from the patient's language to English. There is no English pivot.
- **The `/app#label` page:** a Language Nutrition Label card for each language. Every number is computed from the code, not typed by hand:
  - recognition support
  - human voice clips present
  - device voice
  - lexicon cue count
  - number-word coverage
  - fixture count, all of which pass in CI before deploy
- The deck self-scores Nabz on the paper's 100-point Language-Fair Procurement Standard, honestly.

## 10. Architecture
- **Stack:** Vite multi-page plus vanilla TypeScript, vitest, and Vercel Functions.
- **Dependencies:**
  - `@vercel/oidc`: the gateway token
  - `qrcode-generator`: the doctor QR
- **Pages:** `index.html` is the landing page and `app.html` is the app. The app's routes are: home and check-in, `#onboard`, `#d=<payload>` (doctor), `#label`, and `?demo=ta|hi|en|ta-red` (autoplay demo with a seeded 30-day history).

```
src/types.ts        contracts (lead)
src/speech.ts       recognition (from Ruko; TTS parts superseded by voice.ts)
src/demo.ts         feed() word-by-word (from Ruko)
src/lexicon.ts      SYMPTOMS (cues per language, native + romanised), NEGATORS, FILLERS             [engine-A]
src/symptoms.ts     normalize, extractSymptoms (negation), stripFillers                              [engine-A]
src/flags.ts        assess(checkin, profile) -> Triage; trendFlags(history, profile); mergeAi           [engine-A]
src/parse.ts        parseNumber, parseBP, parseSugar, parseYesNo, isDontKnow, parseDuration,
                    parseConditions, parseAge, parseSex, parsePhone                                   [engine-B]
src/drugs.ts        BRANDS (>=150 Indian brands -> generic + class), parseMeds                        [engine-B]
src/checkin.ts      step engine: newCheckin, nextStep, applyAnswer, confirm, reject, skip, finish;
                    onboarding steps too                                                               [engine-C]
src/history.ts      load/save (localStorage), streak, stats(history) (avgs, adherence), seedDemo()   [engine-C]
src/summary.ts      oneLiner, doctorSummary, familyMessage(lang)                                       [engine-C]
src/fhir.ts         toFhirBundle(profile, history)                                                     [engine-C]
src/handoff.ts      encode/decode {profile, history} <-> URL fragment (deflate-raw + base64url)        [engine-C]
src/content.ts      per-language UI strings and voice line keys                                         [app]
src/main.ts         patient app                                                                         [app]
src/styles.css      design tokens + patient app                                                         [app]
src/doctor.ts, src/doctor.css, src/label.ts, src/llm.ts, api/assist.ts                                 [doctor]
src/voice.ts, api/tts.ts, scripts/render-voice.mjs, public/voice/**                                     [voice]
index.html (landing), src/landing.ts, src/landing.css, public/landing/**                               [landing]
docs/** (DECK.md, README draft, ROUND1.md, ONE_PAGER), MARKET.md update                                [pitch]
```
