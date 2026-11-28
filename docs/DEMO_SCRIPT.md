# Nabz: 3-minute demo screen recording (Round 2, `r2Video`)

**What the judges asked for:** "Show the core flow working end to end by voice". The recording length is 3 minutes.
**What this recording is:** a real screen recording of the live app (https://nabz-health.vercel.app) in Chrome, with real speech into the microphone. Nothing is typed, except the one fallback shown on purpose in segment C. Any segment recorded from a `?demo=` autoplay is not live speech, so caption it "Demo".
**Who records it:** the lead, after deploy. The app's hands-free demos (`?demo=ta` gives CHECK TODAY in about 65 s; `?demo=ta-red` gives EMERGENCY) can stand in for live speech in any segment; record them in Chrome with `--autoplay-policy=no-user-gesture-required` so the first clips play. Use the `make-film` skill only for the title card, captions and end card. The middle is unedited screen capture, with cuts only between segments.

## Setup
- **Screen:** Chrome at 1440×900 with the phone frame. Use DevTools device mode, iPhone 14 size, 390×844, centred on a paper-coloured background. Show the patient app in the phone frame and the doctor view full width.
- **Sound:** capture the system audio, so Nabz's voice is recorded, and the microphone.
- **Picture-in-picture:** a small circle in the bottom left showing the speaker's face. It proves the voice is live.
- **Speakers:**
  - **Tamil:** a real older Tamil speaker, playing Paati. If none is available, the owner speaks and the caption says "Owner speaking as Paati".
  - **Hindi:** a real Hindi speaker.
- **Language check:** have a native speaker check every Tamil and Hindi line below. Romanisation is a pronunciation guide only.
- **If the app differs:** where a line in the app differs from this script on recording day, the app wins. Change the caption, not the app.
- **Captions:** English, burned in, sentence case, no em dashes, at most about 8 words on screen. Native-script lines appear with a small English gloss underneath.

## Segments

### A. Title and problem (0:00–0:12)
| Time | Screen | Spoken | Caption |
|---|---|---|---|
| 0:00–0:06 | The landing page at https://nabz-health.vercel.app, hero in view. | Narrator (English): "315 million Indians have high blood pressure. Most can't type their readings into an English app." | **315 M with hypertension. 10.6% speak English.** |
| 0:06–0:12 | Click "Open the app". The phone frame opens on the language chips. | Narrator: "Nabz lets them say it instead, in their own language." | *Nabz · नब्ज़ · pulse* |

### B. Onboarding by voice, in Tamil (0:12–0:40)
| Time | Screen | Spoken (exact) | English gloss | Caption |
|---|---|---|---|---|
| 0:12–0:17 | Language step. Tap the big mic. | Paati: "தமிழ்." (*Tamil.*) | "Tamil." | *Language: spoken, not picked from a list.* |
| 0:17–0:24 | Conditions step. The chips "BP" and "Sugar" light up, then the read-back. | Paati: "சுகர், BP இருக்கு." (*Sugar, BP irukku.*) Nabz reads back. Paati: "ஆமா." (*Aamaa.*) | "I have sugar and BP." "Yes." | *Hypertension + type 2 diabetes.* |
| 0:24–0:33 | Medicines step. Two cards appear: **Amlong → amlodipine 5 mg**, **Glycomet → metformin 500 mg**. | Paati: "Amlong, Glycomet." Nabz reads back. Paati: "ஆமா." | | *Indian brand names, matched to generics.* |
| 0:33–0:40 | Family step. Karthik's number is read back digit by digit. | Paati: "என் பையன் கார்த்திக், நம்பர் 98… (demo number)." (*En paiyan Karthik, number…*) Paati: "ஆமா." | "My son Karthik, the number is…" | *Stored only on this phone.* |

Use a clearly fake number (for example 98765 43210) and blur it in the edit.

### C. The daily check-in, in Tamil, end to end (0:40–1:35)
| Time | Screen | Spoken (exact) | English gloss | Caption |
|---|---|---|---|---|
| 0:40–0:46 | Home: the big mic and "Today's check-in". Nabz greets her. | Nabz: "வணக்கம் பாட்டி! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க." (*Vanakkam Paati! Innaikku BP paartheengalaa? Number sollunga.*) | "Good morning, Paati! Did you check your BP today? Tell me the number." | *A natural voice, in her language.* |
| 0:46–0:52 | Her words appear live, then the tile snaps to **180 / 90**. | Paati: "BP நூத்தி எண்பது by தொண்ணூறு." (*BP nooththi enbadhu by thoNNooru.*) | "BP one eighty by ninety." | *Numbers as people say them.* |
| 0:52–0:56 | The read-back card with big Yes / No buttons. | Nabz: "BP 180 by 90, சரியா?" Paati: "ஆமா." | "180 by 90, right?" "Yes." | *Every number is read back.* |
| 0:56–1:05 | **Not understood, on purpose.** Paati mumbles while the TV is loud. Nabz says it didn't catch that and asks again. Then tap the keyboard icon so the type box shows for a second, close it, and speak again. | Paati (unclear): "…ம்ம்… இருநூ…" Nabz: "மன்னிச்சுக்கோங்க, சரியா கேக்கல. இன்னொரு தடவை சொல்லுங்க." (*Mannichukkonga, sariyaa kekkala. Innoru thadavai sollunga.*) Paati, clearly: "சுகர் இருநூத்தி பத்து, சாப்பாட்டுக்கு முன்னாடி." (*Sugar irunooththi paththu, saappaattukku munnaadi.*) | "Sorry, I didn't catch that. Please say it once more." "Sugar two-ten, before food." | *Didn't catch it? It asks again. Typing is always there.* |
| 1:05–1:09 | The tile shows **210 mg/dL · before food**. Paati confirms. | Paati: "ஆமா." | | *Sugar 210, fasting.* |
| 1:09–1:17 | Medicines: Amlong ✓, Glycomet ✗. | Nabz: "BP மாத்திரை போட்டாச்சா?" Paati: "போட்டாச்சு." Nabz: "சுகர் மாத்திரை?" Paati: "மறந்துட்டேன்." (*Marandhutten.*) | "Did you take your BP tablet?" "Yes." "Your sugar tablet?" "I forgot." | *Amlodipine taken. Metformin missed.* |
| 1:17–1:25 | Symptoms: **headache, denied** with a strike-through, then the **dizziness** chip. | Nabz: "இன்னைக்கு ஏதாவது கஷ்டம் இருக்கா?…" Paati: "தலை வலி இல்ல, ஆனா கொஞ்சம் தலை சுத்துது." (*Thalai vali illa, aana konjam thalai suththudhu.*) | "Any trouble today?" "No headache, but I'm a little dizzy." | *"Illa" means no. Nabz hears the no.* |
| 1:25–1:35 | Verdict: amber **CHECK TODAY**. Hold on "Ask your doctor before changing medicines." | Nabz: "இன்னைக்கே உங்க டாக்டரை கூப்பிட்டு பேசுங்க. குடும்பத்துக்கும் சொல்லிடலாம்." (*Innaikke unga doctor-ai koopittu pesunga. Kudumbaththukkum sollidalaam.*) | "Call your doctor today and talk to them. We can tell the family too." | **CHECK TODAY** *· decided by written rules, not AI.* |

### D. The family loop (1:35–1:45)
| Time | Screen | Spoken | Caption |
|---|---|---|---|
| 1:35–1:45 | Tap "Tell Karthik". WhatsApp opens (WhatsApp Web in a second window) with the message already written. Paati taps send. | (WhatsApp send sound) | *Pre-filled. She taps send. Nabz sends nothing on its own.* |

### E. The emergency path, in Hindi (1:45–2:08)
| Time | Screen | Spoken (exact) | English gloss | Caption |
|---|---|---|---|---|
| 1:45–1:50 | Switch to a Hindi profile, set up beforehand by onboarding in Hindi (BP + sugar). Don't use `?demo=hi`: it autoplays its own LOGGED day. Nabz greets in Hindi. | Nabz: (the app's Hindi greeting) | | *Same app, Hindi.* |
| 1:50–1:58 | The patient speaks. Tiles: **200 / 110**, then the **chest pain** and **sweating** chips. | Patient: "ऊपर दो सौ, नीचे एक सौ दस… और सीने में दर्द है, पसीना भी आ रहा है." (*Upar do sau, neeche ek sau das… aur seene mein dard hai, paseena bhi aa raha hai.*) | "Top two hundred, bottom one-ten… and there's chest pain, I'm sweating too." | *"Upar/neeche": how Hindi speakers say BP.* |
| 1:58–2:08 | Full-screen red takeover: **EMERGENCY · Call 108 now**, with a huge 108 button and the family alert pre-filled. Hover over the button but don't place a real call. | Nabz: "यह तुरंत देखने वाली बात है। अभी 108 पर फ़ोन कीजिए। परिवार के लिए मैसेज तैयार है।" (*Yeh turant dekhne waali baat hai. Abhi 108 par phone keejiye. Parivaar ke liye message taiyaar hai.*) | "This needs attention right now. Call 108 now. A message for your family is ready." | *Chest pain + sweating = EMERGENCY. The AI can never set or lower this.* |

### F. The doctor view, in English (2:08–2:42)
| Time | Screen | Spoken | Caption |
|---|---|---|---|
| 2:08–2:14 | Back on Paati's phone, tap "Show my doctor". A QR appears. Scan it with a second phone, or open the link on the laptop. | Narrator: "Once a month, Dr Rao scans this." | *All the data is in the link. No server stores it.* |
| 2:14–2:22 | The doctor view loads at full width. The one-liner is at the top. | Narrator: "Thirty days, in fifteen seconds." | *(read whatever the one-liner shows)* |
| 2:22–2:30 | Scroll: the BP trend, the sugar trend, the adherence strip and the flags list with dates. | (none) | *Trend flags: 3+ readings ≥180/110 · adherence <80%* |
| 2:30–2:37 | The "What she said → Clean English" panel. Fillers strike through and the clean English settles. | (none) | *Her words in Tamil. His notes in English. Fillers removed.* |
| 2:37–2:42 | Medicines listed as brand → generic. Click "FHIR R4" and show the downloaded JSON for a moment. | (none) | *FHIR R4 with LOINC codes.* |

### G. Language Nutrition Label (2:42–2:54)
| Time | Screen | Spoken | Caption |
|---|---|---|---|
| 2:42–2:54 | `https://nabz-health.vercel.app/app#label`: cards for Tamil, Hindi and English, then the supported languages. Hover over number-word coverage and fixture count. | Narrator: "Indian languages need up to thirteen times the AI tokens of English. So every decision and every prompt in Nabz uses none. Every number on this label is computed from the code." | *Language-fair by construction. Numbers computed, not typed.* |

### Optional: the phone call (swap in for part of segment G if time allows)
The same check-in also runs over an ordinary phone call. `https://nabz-health.vercel.app/app?demo=call` opens the call simulator, which drives the real call endpoints. A real line needs the owner's Twilio keys. If it's shown, the caption says "Same rules, on a keypad phone" and makes clear it is the simulator unless a real call is placed.

### H. End card (2:54–3:00)
| Time | Screen | Spoken | Caption |
|---|---|---|---|
| 2:54–3:00 | Paper-white card: the NABZ wordmark pulses once, then https://nabz-health.vercel.app and the QR code. | Narrator: "Nabz. Every day between visits." | **Nabz** · https://nabz-health.vercel.app · *Not a medical device. In an emergency call 108 / 112.* |

The total runs to 3:00 exactly. If the recording runs long, trim segment B first (keep conditions and medicines), then segment G.

## Safety check for the edit
- **Banned words:** no frame, caption or spoken line says "safe", "normal" or "fine", in any language. A logged day says "Noted. See you tomorrow."
- **No real call:** the emergency segment never places a real call to 108.
- **The footer** "Not a medical device. In an emergency call 108 / 112." is visible in segment C and on the end card.

## What the lead must verify before recording
1. The lines in segments B, C and E match `src/content.ts` and the clips in `public/voice/`.
2. The check-in in segment C produces CHECK TODAY. Under SPEC §6, 180 systolic without an emergency symptom is CHECK TODAY, and dizziness is not on the emergency list.
3. 200/110 with chest pain and sweating produces EMERGENCY. Under SPEC §6, chest pain with sweating is an emergency on its own. If live Hindi recognition fails on the day, record `?demo=ta-red` instead. It autoplays a Tamil stroke-sign EMERGENCY in about 67 s.
4. Chrome desktop recognises ta-IN and hi-IN on the recording machine, including the deliberate "didn't catch that" retry in segment C.
5. A profile made live in segment B has one day of history, so record segment F from the seeded demo patient: open `https://nabz-health.vercel.app/app?demo=ta`, let it finish, then tap "Show my doctor". Captions in segment F quote what the screen shows.

## Short cut for social (optional, about 75 s)
Use C (0:40–1:35, trimmed to the first read-back plus the verdict), 10 s of E (1:58–2:08) and 10 s of F (2:14–2:22), with the end card.
