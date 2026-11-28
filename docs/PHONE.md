# Nabz on any phone: the morning call

About 250 million Indians use feature phones, and many elders never open an app. Nabz therefore also works as a **voice call** in the patient's language. The patient does not need a smartphone, an app or internet. Nabz calls Paati, asks the same questions as the app, reads every number back, and hangs up with the same verdict. An emergency ends with "call 108 now", plus an offer to connect her son by pressing 1.

The phone path runs the **same pure engine** as the app (`src/checkin.ts`, `src/flags.ts`). Rules decide every alert, so the call can never be more or less cautious than the app.

## How it works

```
Twilio ──POST──▶ /api/call/start?s=<sealed state>   →  TwiML: <Gather> greeting + "BP?"
Twilio ──POST──▶ /api/call/step?s=…  SpeechResult="நூத்தி எம்பது by தொண்ணூறு", Confidence=0.86
                                    →  TwiML: <Play> BP · 180 · by · 90 (human clips) + "சரியா? 1 / 2"
… sugar, each tablet, symptoms …   →  verdict: logged / check today / EMERGENCY (108 + "press 1 for family")
```

| File | What it does |
|---|---|
| `api/call/start.ts` | Twilio's Voice webhook. With `?s=` (an outbound call) it greets and asks the first question. With `?lang=ta\|hi\|en` it runs the demo patient in that language. With neither, it plays a keypad language menu (1 Tamil, 2 Hindi, 3 English). |
| `api/call/step.ts` | Takes every `<Gather>` result and returns the next TwiML. |
| `api/call/outbound.ts` | `POST {to, lang, family?}` with `Authorization: Bearer $DEMO_CALL_KEY`. It places a real call through the Twilio REST API (fetch plus Basic auth, no SDK). |
| `api/call/_core.ts` | Sealed state, Twilio signature check, the call flow, and voice-clip lookup. |
| `api/call/_lines.ts` | Every sentence Nabz says on a call, in Tamil, Hindi and English. |
| `src/twiml.ts` | A tiny typed TwiML builder that escapes everything. |
| `src/callsim.ts` | The in-browser call simulator: the same webhooks, with the phone network simulated. |

**Stateless by design.** Vercel Functions keep nothing between requests, and Nabz stores nothing on a server (SPEC §5). The whole call state travels inside the `s` query parameter of each `<Gather action>`:

1. The session (profile without the name, today's answers, the last 3 days of history without speech) is serialised as JSON.
2. It is compressed with deflate-raw.
3. It is encrypted with **AES-256-GCM** using a key derived from `CALL_STATE_SECRET`.
4. It is encoded as base64url, about 1.1–1.4 KB.

GCM's tag does the job of the HMAC signature (tamper-proof), and it also *encrypts*. Readings and the family number therefore never appear in clear text in Twilio's request logs. A flipped byte, the wrong key or a state older than 2 hours is refused. A tampered `/step` request politely hangs up.

**Listening on a noisy line.**
- Every question accepts speech *or* the keypad:
  - BP: `180*90#`. `18090#` also works, split after the systolic.
  - Sugar: `210#`.
  - Yes/no: 1 or 2.
- If a spoken "yes" arrives with Twilio `Confidence < 0.3`, it is not trusted to confirm a reading, so Nabz reads the value back again.
- Two silences or misunderstandings re-ask with the keypad hint. The third moves on.
- "Don't know" skips the question at once.
- An emergency is never delayed for a read-back.

**Human voice.**
- Fixed lines play the pre-rendered pre-rendered human clips (`public/voice/<lang>/call_<key>.mp3`).
- Read-backs are assembled from its number and joiner clips (`join/bp`, `num/180`, `join/by`, `num/90`).
- The server reads `public/voice/manifest.json` once per instance, so `<Play>` never points at a missing file (Twilio would end the call). When a clip doesn't exist, it falls back to Twilio `<Say>` with Google's Chirp3-HD voices (`Google.ta-IN-Chirp3-HD-Aoede`, and the same voice for hi-IN and en-IN), the most human-sounding voices Twilio lists for these languages ([Twilio TTS voices](https://www.twilio.com/docs/voice/twiml/say/text-speech)).

**Safety.** The family connect is `<Dial>` to `profile.familyPhone` and happens **only when the patient presses 1** after the emergency instruction. The number comes only from the sealed state, and the server re-validates it as an Indian mobile number (`+91` followed by 6–9 and nine more digits) before every Dial. This limits toll fraud to the numbers this product serves.

**Request authenticity.** When `TWILIO_AUTH_TOKEN` is set, a request carrying `X-Twilio-Signature` must verify, or it gets 403. The signature is the base64 HMAC-SHA1 of the full URL plus the sorted POST params, and the URL is also tried without an explicit port, as Twilio signs it ([Twilio webhook security](https://www.twilio.com/docs/usage/security)). Unsigned requests are served as the simulator. TwiML returned to anything other than Twilio has no effect: it cannot place or bridge a call, and a client cannot forge the Dial target inside the sealed state.

## The simulator (works today, no account needed)

`mountCallSim(root, { lang: 'ta', demo: true })` shows a keypad phone ringing. Answer it, and it POSTs to `/api/call/start` exactly as Twilio would. It then executes the TwiML (plays the clips, speaks `<Say>`), listens with the browser mic (or takes the keypad or a typed answer), and POSTs `SpeechResult`/`Digits` to the action URL. The transcript panel shows each line in the patient's language with an English gloss. The **Webhook trace** shows every request and the TwiML that came back, with the state shown as `‹sealed 1.2 KB›`.

- `demo: true` plays a hands-free Tamil, Hindi or English check-in, for the video.
- `demo: 'red'` plays stroke signs, then EMERGENCY, then "press 1", then connecting the family (simulated).

## Owner setup: from zero to a real call

1. **Create a Twilio account** at twilio.com/try-twilio.
   - **Sign up with your Indian mobile number** if you can. A trial can call only **verified** numbers (up to 5), and only in the **sign-up country**, so a US-signup trial likely cannot call India ([Twilio trials](https://www.twilio.com/docs/usage/trials)).
   - Trial calls reportedly play a short Twilio notice before Nabz speaks (community reports; not on Twilio's trial page). Upgrading (adding a card) removes the verified-only limit.
2. **Get a number.** Console → Phone Numbers → Buy a number: a US local number costs about **$1.15/month** ([US pricing](https://www.twilio.com/en-us/voice/pricing/us)). You need it as `TWILIO_FROM` (the caller ID) and for inbound demo calls.
3. **Verify your phone.** Console → Phone Numbers → Verified Caller IDs → add the mobile Nabz will call (the owner's, and the family number for the emergency demo).
4. **Set the environment variables** (Production, and Preview if you test there):
   ```bash
   vercel env add TWILIO_ACCOUNT_SID      # AC… from the Console dashboard
   vercel env add TWILIO_AUTH_TOKEN       # primary auth token (also used to verify webhook signatures)
   vercel env add TWILIO_FROM             # your Twilio number, E.164, e.g. +1415…
   vercel env add CALL_STATE_SECRET       # any long random string: openssl rand -base64 32
   vercel env add DEMO_CALL_KEY           # a long random string; protects /api/call/outbound
   ```
   Redeploy after adding them.
5. **Point the number at Nabz.** Console → the number → Voice Configuration → "A call comes in" → Webhook → `https://<domain>/api/call/start`, HTTP POST.
   - Anyone who calls the number then hears the language menu and the demo patient's check-in.
   - To skip the menu, use `https://<domain>/api/call/start?lang=ta`.
6. **Place a call:**
   ```bash
   curl -X POST https://<domain>/api/call/outbound \
     -H "Authorization: Bearer $DEMO_CALL_KEY" -H 'content-type: application/json' \
     -d '{"to":"98xxxxxxxx","lang":"ta","family":"98yyyyyyyy"}'
   ```
   The response is `{ok:true, sid}`. Without the env vars it is `503 {configured:false}`. A wrong key gets 401. There are 3 calls per IP and 20 calls in total per 10 minutes per instance.

## The daily schedule (designed, not built: there is no database by design)

**Vercel Schedules** (public beta; it replaces legacy Cron Jobs) runs a function every morning in IST ([Vercel Schedules](https://vercel.com/docs/schedules/configuration)):

```json
"schedules": { "morning-call": { "schedule": "0 8 * * *", "timezone": "Asia/Kolkata", "path": "/api/call/daily", "requestMethod": "POST" } }
```

Legacy Cron Jobs run only in UTC, so 08:00 IST would be `30 2 * * *` ([Cron Jobs](https://vercel.com/docs/cron-jobs)). On Hobby, Schedules carry a jitter of up to 15 minutes.

**Privacy-preserving roster.** The server must know whom to call, but Nabz keeps no patient database.
- Each roster entry is a **sealed blob**: the same AES-GCM sealing as the call state, holding `{phone, lang, profile without name, familyPhone, call time}`.
- The family creates the blob in the app ("Call Amma every morning"). The phone encrypts nothing itself: it POSTs once to a key-protected `/api/call/enrol`, which returns the sealed blob. The blob is then stored as one entry in a Vercel environment variable or Global Config item.
- The schedule decrypts each entry only in memory, places the call, and forgets.
- No readings are stored server-side. The call's result leaves only as the family WhatsApp/SMS message the patient's verdict triggers, the same message the app pre-fills.
- Revoking means deleting one entry.
- Retry: if the call is not answered (Twilio `StatusCallback` with `no-answer`), retry once 30 minutes later, then tell the family "Amma did not pick up today".

Not built: `/api/call/enrol`, `/api/call/daily`, writing phone check-ins back into the phone's history (planned: SMS the family a `/app#d=` link), and Twilio StatusCallback handling.

## Indian regulatory notes

- **Calls to India come from non-Indian numbers.** Twilio's India guidelines say outbound calls to India can only be made from non-Indian numbers ([Twilio India voice guidelines](https://www.twilio.com/en-us/guidelines/in/voice)). Since 22 Oct 2024, DoT's spoofed-call prevention system blocks international calls that show a +91 caller ID, and telcos label genuine international calls as "International Call" ([PIB](https://pib.gov.in/PressReleasePage.aspx?PRID=2095917)). Expect Paati's phone to show a foreign number and that label, so the family should save the number as "Nabz".
- **Consent.** Calls without consent count as unsolicited commercial communication under TRAI rules and can lead to blocking or account termination ([Twilio India voice guidelines](https://www.twilio.com/en-us/guidelines/in/voice)). Nabz calls only patients a family member enrolled, and every call is a requested service call.
- **An Indian Twilio number** needs a regulatory bundle. The only Twilio page found covers +91 800 toll-free numbers ([Twilio India regulatory](https://www.twilio.com/en-us/guidelines/in/regulatory)). Requirements for local or mobile numbers were not confirmed (third-party sources mention an Indian entity's incorporation and GST certificates). For a +91 caller ID at scale, use an India-native provider:
  - **Exotel:** Indian numbers. Its native IVR applets are keypad-only, so speech needs its voicebot/stream route with an external STT ([Exotel + Sarvam](https://docs.sarvam.ai/api/integration/build-voice-agent-with-exotel.md)).
  - **Plivo:** XML `GetInput` supports `inputType="speech"` and "dtmf speech" ([Plivo GetInput](https://www.plivo.com/docs/voice/xml/getinput/)). Whether its Indian language codes work was not confirmed.

## Costs per minute (cited, Nov 2026)

| Route | Price | Source |
|---|---|---|
| Twilio outbound to an Indian mobile | **$0.0496/min** (≈ ₹4.2) | [twilio.com/en-us/voice/pricing/in](https://www.twilio.com/en-us/voice/pricing/in) |
| Twilio outbound to an Indian landline | $0.0699/min | same |
| Twilio inbound to a US local number | $0.0085/min | [twilio.com/en-us/voice/pricing/us](https://www.twilio.com/en-us/voice/pricing/us) |
| Twilio US local number | $1.15/month | same |
| Plivo, India domestic outbound | ₹0.38/min; Indian number ₹200/month | [plivo.com/voice/pricing/in](https://www.plivo.com/voice/pricing/in/) |
| Exotel | ≈ ₹0.5–1.0/min (third-party estimates, no official figure) | [Exotel pricing model](https://developer.exotel.com/docs/billing/pricing-model) |

A Nabz call lasts about 90 seconds, so Twilio costs about **$0.075 (≈ ₹6.3) per patient per day**, plus speech recognition. Twilio bills `<Gather input="speech">` separately; it was not looked up here, so check the Console. An India-native provider at ₹0.38/min would cost about ₹0.6 per call.

## Porting to Telnyx or Vonage

- **Telnyx TeXML** is described as TwiML-compatible ([Telnyx TwiML compatibility](https://developers.telnyx.com/docs/voice/programmable-voice/twiml-compatibility)). The TwiML from `src/twiml.ts` uses only `Gather`, `Play`, `Say`, `Pause`, `Dial`, `Redirect` and `Hangup`, so the webhooks should work unchanged.
  - Point a TeXML Application's voice URL at `/api/call/start`.
  - In `outbound.ts`, change the REST call to `POST https://api.telnyx.com/v2/texml/Accounts/{account_sid}/Calls`. It takes a JSON body `{To, From, ApplicationSid, Url}` and a Bearer API key ([Telnyx initiate call](https://developers.telnyx.com/api-reference/texml-rest-commands/initiate-an-outbound-call.md)).
  - Replace the signature check with Telnyx's own webhook signature scheme (check which one TeXML callbacks use).
  - Still to check: Gather-speech parity for ta-IN/hi-IN, and India per-minute pricing (not published on the pages read).
- **Vonage** uses NCCO (JSON), not TwiML ([NCCO reference](https://developer.vonage.com/voice/voice-api/ncco-reference)).
  - Port by mapping verbs: `Play` → `stream`, `Say` → `talk`, and `Gather` → `input` with `type: ["speech","dtmf"]` and `speech.language` ([Vonage ASR](https://developer.vonage.com/en/voice/voice-api/guides/asr)).
  - `twiml()` is one function over the `Verb` union, so an `ncco()` beside it is about 40 lines. The flow in `_core.ts` returns `Verb[]` and does not change.

## Known limits

- Calls are first-class in **Tamil, Hindi and English** only. Bengali, Telugu, Kannada and Marathi need native-reviewed call lines, plus checks of Twilio Gather and voice support for them.
- **Twilio-dependent behaviour not yet seen on a live call:**
  - whether `*` reaches `Digits` (Twilio does not document it; the no-star fallback covers it)
  - Chirp3-HD voice names for ta-IN
  - `speechTimeout="auto"` with Indian languages

  Test all three on the first real call.
- Rate limits are per function instance (Fluid Compute reuses instances, but limits are not global). The global backstop is Twilio's geo-permissions: enable only India.
- Server dates use the function's clock (UTC). A call before 05:30 IST is dated the previous day.
