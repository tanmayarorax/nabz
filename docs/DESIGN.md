# Nabz design direction: "aurora calm" (from the owner's GENIE mood board)

The owner judged v1 "mediocre". v2 takes its direction from the GENIE mood board (95 reference pages: genie health app, Noon pill reminders for elderly parents, glucose tiles, voice-recording screens). Key pages are rendered at `docs/design-ref/*.jpg`: look at them before designing.

## The look in one line
A calm, luminous health companion. It has soft aurora light (teal, blue and violet) behind glassy white cards, one glowing voice orb at the centre of everything, big confident numerals, and an elegant serif wordmark. It should feel premium and human, never clinical and never "startup purple".

## Ingredients (all in `src/tokens.css`)
1. **Aurora backgrounds.** Layered, blurred radial gradients (`--aurora-*` tokens) on a cool airy base (`--mist`), with fine grain (the `--grain` SVG noise) so they read as light, not as a CSS gradient. Animate them slowly (20–40 s drift). The aurora sits behind content and never sits behind small text without a glass card between.
2. **Glass cards.** Use `--glass-bg`, `--glass-border`, `backdrop-filter: blur(24px) saturate(1.5)`, radius `--r-3` (28 px) and the soft, large `--shadow-glass`. Every card holding text must reach 4.5:1 contrast. Test it.
3. **The voice orb** (`--orb-*`). A glowing sphere (radial teal → blue → violet with a white specular highlight, like genie's p02 globe and p04 droplet) replaces the flat mic button. It has three states:
   - idle: a slow breath (scale 1 → 1.04, 4 s);
   - listening: concentric rings plus live level bars radiating, like HEALA p32;
   - speaking: a gentle swirl.

   Respect `prefers-reduced-motion`. The orb is at least 96 px in the patient app, and 160 px or more where it is the hero.
4. **Type.**
   - **Wordmark:** lowercase serif **nabz** in Instrument Serif (`--font-display`), optionally filled with the aurora gradient (`background-clip: text`), like genie p01 and p84.
   - **Big English display:** Instrument Serif.
   - **Indic scripts:** Anek, because Instrument Serif has no Tamil or Devanagari. Weight 600–800 for headings.
   - **Numerals:** huge and confident (BP 180/90 at 64–96 px), Anek Latin 700, tabular, tight tracking. Units are small and quiet beside them (genie p30, Noon p33).
5. **Verdicts are aurora cards** (genie p84, "EMPTY / genie / WARNING"):
   - **LOGGED:** a cool teal-blue aurora card (`--aurora-calm`) with dark ink text.
   - **CHECK TODAY:** a warm amber-to-orange aurora (`--aurora-warm`) with dark ink text (contrast-checked). It feels urgent but not alarming.
   - **EMERGENCY:** a **solid sindoor red takeover** (`--emergency`) with a subtle deeper radial and white text. It has no pastel prettiness, and it must stay unmistakable. The 108 button is a huge white glass tile with a red numeral.
6. **Floating proof cards** on the landing page and in the film, like genie p06 and Noon p33: small glass tiles that float around a phone, e.g. "BP 180/90 · read back ✓", "Karthik · WhatsApp alert", "Dr Rao · 30 days in 15 s".
7. **Phones in hands / device frames:** the landing hero and the film show the real app inside a clean device frame (CSS, rounded 54 px, thin dark bezel, dynamic-island pill), floating on aurora.

## Non-negotiables (from SPEC §5 and the tests)
- No green that reads as "all clear". The mint and teal in the aurora are atmosphere only. Never colour a verdict green, and never use the words "safe", "normal" or "fine".
- Emergency red is reserved for EMERGENCY.
- Elder-first sizing:
  - patient app body text ≥ 18 px (`--t-1`);
  - tap targets ≥ 56 px (`--tap`);
  - yes/no buttons are huge and always visible.
- Keep **every** class name, id, data attribute, ARIA role and DOM hook the code, tests, demo autoplay and video recorder use (e.g. `.v-verdict.is-check`, `.v-verdict.is-emergency`, `.is-logged`). Restyle and add wrappers; don't rename or remove hooks.
- Behaviour, copy and safety logic are unchanged: this is a visual redesign. `npm test`, `npx tsc --noEmit` and `npm run build` must stay green.
- Performance: no new runtime dependencies. Aurora is CSS (gradients, filters) or a small inline SVG; no video backgrounds and no WebGL.
