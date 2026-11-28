// Content strings and voice line keys
// Every patient-facing string, in all 7 languages, plus the exact sentences The voice pipeline pre-renders
// (VOICE_LINES -> public/voice/<lang>/<key>.mp3). Lines are written the way a warm grandchild or nurse would
// SAY them, code-mixed the way people really talk ("BP", "sugar", "tablet" stay in English).
// SPEC §5: no "safe"/"normal"/"fine" verdicts, no diagnosis, no dose advice (tests/content.test.ts greps all of it).
import type { Condition, Lang, Med, Profile, Readback, Sex, Step } from './types.js';
import { SYMPTOMS } from './lexicon.js';

export const LANG_NAME: Record<Lang, string> = {
  ta: 'தமிழ்', hi: 'हिन्दी', en: 'English', bn: 'বাংলা', te: 'తెలుగు', kn: 'ಕನ್ನಡ', mr: 'मराठी',
};

/** Keys of the fixed lines The voice pipeline renders as human audio. No placeholders: they are audio files. */
export const VOICE_KEYS = [
  'welcome', 'ask_conditions', 'ask_meds_list', 'ask_family', 'ask_age_sex', 'onb_done',
  'greet_f', 'greet_m', 'greet_x', 'ask_sugar', 'ask_med_bp', 'ask_med_sugar', 'ask_meds_all', 'ask_symptoms',
  'didnt_catch', 'say_yes_no',
  'verdict_emergency', 'verdict_check', 'verdict_missed', 'verdict_logged', 'hypo_aid', 'meds_note',
] as const;
export type VoiceKey = (typeof VOICE_KEYS)[number];

const en = {
  hello_f: 'Namaste!', hello_m: 'Namaste!', hello_x: 'Namaste!',
  home_cta: "Today's check-in", home_cta_sub: 'Just one minute', home_done: 'Today is noted', home_redo: 'Tell me again?',
  streak: '{n}-day streak', streak_zero: "Let's start today",
  week_title: 'Last 7 days', tile_bp: 'BP', tile_sugar: 'Sugar', tile_missing: 'No entry', today: 'Today',
  show_doctor: 'Show my doctor', tell_family: 'Tell family', settings: 'Settings', demo: 'Demo',
  q_bp: 'What is your BP today?', q_sugar: 'What is your sugar?', q_med: 'Did you take {med}?',
  q_meds_all: 'Did you take all your tablets today?', q_symptoms: 'Any trouble today?',
  q_onb_conditions: 'What do you have? BP, sugar…', q_onb_meds: 'Which tablets do you take?',
  q_onb_family: 'Who should we tell? WhatsApp number', q_onb_age_sex: 'How old are you?',
  hint_bp: 'Like: 140 by 90', hint_sugar: 'Like: sugar 180, before food', hint_symptoms: 'Dizzy, chest pain, numb feet…',
  hint_onb_meds: 'Like: Amlong, Glycomet', hint_onb_family: "Son's or daughter's name and number",
  tap_to_speak: 'Tap and speak', listening: 'Listening…', recording: 'Recording…', done_speaking: "I'm done", heard: 'You said',
  yes: 'Yes', no: 'No', dont_know: "Don't know", type: 'Type instead', send: 'Send', type_placeholder: 'Write here',
  skip_family: 'Not now', done: 'Done', name_label: 'Name', phone_label: 'WhatsApp number', phone_10: 'Please type the full 10-digit number', age_label: 'Age',
  didnt_catch: "Sorry, I didn't catch that. Please say it once more.", is_that_right: 'Is that right?',
  say_yes_no: 'Say yes or no, or tap a button below.',
  rb_sugar: 'Sugar {n}', rb_above: 'above {n}', rb_below: 'below {n}', kind_fasting: 'before food', kind_post_meal: 'after food',
  rb_meds_all_taken: 'All tablets taken', rb_meds_all_missed: 'Tablets not taken',
  rb_med_taken: '{med}: taken', rb_med_missed: '{med}: not taken',
  rb_symptoms_none: 'No trouble mentioned', rb_present: '{list}', rb_denied: 'Not present: {list}',
  rb_conditions_none: 'None', rb_med_list_none: 'No tablets', rb_age: '{n} years',
  sex_female: 'Woman', sex_male: 'Man', sex_other: 'Other',
  cond_hypertension: 'BP', cond_diabetes: 'Sugar', cond_heart_disease: 'Heart disease', cond_kidney_disease: 'Kidney disease',
  cond_thyroid: 'Thyroid', cond_asthma_copd: 'Asthma / COPD', cond_stroke_history: 'Past stroke', cond_high_cholesterol: 'Cholesterol',
  cond_none: 'None of these',
  v_em_title: 'Call 108 now', v_em_body: "This needs help right away. Don't stay alone.", v_em_call: 'Call 108',
  v_tell: 'Tell {name}', v_tell_family: 'Tell family',
  v_ck_title: 'Call your doctor today', v_ck_body: 'Speak to your doctor today and show them this record.',
  v_mm_title: 'Tablets missed for 3 days', v_mm_body: "Let's send your family a message.",
  v_lg_title: 'Noted. See you tomorrow.', v_lg_body: "Today's entry is saved on your phone.",
  hypo_title: 'If your sugar is low, right now:',
  hypo_aid: 'Eat 3 spoons of sugar or glucose. Check your sugar again in 15 minutes.',
  meds_note: 'Ask your doctor before changing medicines.',
  why: 'What you told me', back_home: 'Go home',
  share_title: 'Show my doctor', share_body: 'Let the doctor scan this QR. They see 30 days in English.',
  share_copy: 'Copy link', share_send: 'Send link', share_open: 'Open doctor view', demo_start: 'Start the demo (with sound)', copied: 'Copied', share_empty: 'No entries yet. Do one check-in first.',
  share_qr_too_long: 'The QR is too big; send the link instead.',
  set_title: 'Settings', set_lang: 'Language', set_reonboard: 'Set up again from the start', set_clear: 'Delete all records',
  set_clear_q: 'This deletes every record on this phone. Delete?', set_clear_yes: 'Yes, delete', cancel: 'Keep them', cleared: 'Deleted',
  b_mic_denied: 'Microphone is blocked',
  b_mic_denied_help: 'Tap the lock in the address bar and allow the microphone. You can type until then.',
  b_unsupported: "This browser can't listen directly. We'll record and send it, or you can type.",
  b_in_app: 'This is a browser inside another app. Open in Chrome so the mic works.', b_copy_link: 'Copy link',
  b_offline: 'No internet. Your check-in still works; AI help is off for now.',
  b_no_speech: "I didn't hear anything. Tap the mic and speak again.",
  b_no_voice: 'No English voice on this phone. Showing big text instead.',
  footer: 'Not a medical device. In an emergency call 108 / 112.',
  err_generic: 'Something went wrong. Please try again.', loading: 'Loading…',
  onb_title: "Namaste! I'm Nabz.",
  onb_sub: "Every day I'll ask about your BP and sugar and note it down. I'll help you keep your family and doctor in the loop.",
  onb_start: "Let's begin", onb_done_title: 'All noted!', onb_done_sub: 'From now on, one minute a day is enough.',
  chip_no: 'No {label}', step_of: 'Step {n} of {total}', demo_badge: 'Demo', stop_demo: 'Stop demo',
  choose_lang: 'Choose your language',
  family_note: 'You send the message yourself. Nabz never sends anything on its own.',
  privacy: 'Everything stays on your phone.',
};
export type Ui = typeof en;
export type UiKey = keyof Ui;

const ta: Ui = {
  hello_f: 'வணக்கம் பாட்டி!', hello_m: 'வணக்கம் தாத்தா!', hello_x: 'வணக்கம்!',
  home_cta: 'இன்னைக்கு check-in', home_cta_sub: 'ஒரு நிமிஷம் தான்', home_done: 'இன்னைக்கு பதிவு ஆச்சு', home_redo: 'மறுபடி சொல்லணுமா?',
  streak: '{n} நாள் தொடர்ந்து', streak_zero: 'இன்னைக்கு ஆரம்பிப்போம்',
  week_title: 'கடந்த 7 நாள்', tile_bp: 'BP', tile_sugar: 'சுகர்', tile_missing: 'பதிவு இல்ல', today: 'இன்னைக்கு',
  show_doctor: 'டாக்டர்கிட்ட காட்டுங்க', tell_family: 'குடும்பத்துக்கு சொல்லுங்க', settings: 'அமைப்புகள்', demo: 'Demo',
  q_bp: 'இன்னைக்கு BP எவ்வளவு?', q_sugar: 'சுகர் எவ்வளவு?', q_med: '{med} போட்டீங்களா?',
  q_meds_all: 'இன்னைக்கு மாத்திரை எல்லாம் போட்டீங்களா?', q_symptoms: 'ஏதாவது கஷ்டம் இருக்கா?',
  q_onb_conditions: 'உங்களுக்கு என்ன இருக்கு? BP, சுகர்…', q_onb_meds: 'என்ன மாத்திரை சாப்பிடுறீங்க?',
  q_onb_family: 'யாருக்கு சொல்லணும்? WhatsApp நம்பர்', q_onb_age_sex: 'உங்க வயசு என்ன?',
  hint_bp: 'உதாரணம்: 140 by 90', hint_sugar: 'உதாரணம்: சுகர் 180, சாப்பாட்டுக்கு முன்னாடி',
  hint_symptoms: 'தலை சுத்துது, நெஞ்சு வலி, கால் மரத்துப் போகுது…', hint_onb_meds: 'உதாரணம்: Amlong, Glycomet',
  hint_onb_family: 'மகன் / மகள் பேரும் நம்பரும்',
  tap_to_speak: 'தொட்டுட்டு பேசுங்க', listening: 'கேக்குறேன்…', recording: 'பதிவு பண்றேன்…', done_speaking: 'சொல்லி முடிச்சாச்சு', heard: 'நீங்க சொன்னது',
  yes: 'ஆமா', no: 'இல்ல', dont_know: 'தெரியல', type: 'டைப் பண்ணுங்க', send: 'அனுப்பு', type_placeholder: 'இங்கே எழுதுங்க',
  skip_family: 'இப்போ வேண்டாம்', done: 'முடிஞ்சது', name_label: 'பேரு', phone_label: 'WhatsApp நம்பர்', phone_10: 'முழு 10 இலக்க நம்பரை type பண்ணுங்க', age_label: 'வயசு',
  didnt_catch: 'மன்னிச்சுக்கோங்க, சரியா கேக்கல. இன்னொரு தடவை சொல்லுங்க.', is_that_right: 'சரியா?',
  say_yes_no: 'ஆமா-ன்னோ இல்ல-ன்னோ சொல்லுங்க. இல்லன்னா கீழ இருக்குற பட்டனை தொடுங்க.',
  rb_sugar: 'சுகர் {n}', rb_above: '{n}-க்கு மேல', rb_below: '{n}-க்கு கீழ', kind_fasting: 'சாப்பாட்டுக்கு முன்னாடி', kind_post_meal: 'சாப்பிட்ட அப்புறம்',
  rb_meds_all_taken: 'எல்லா மாத்திரையும் போட்டாச்சு', rb_meds_all_missed: 'மாத்திரை போடல',
  rb_med_taken: '{med}: போட்டாச்சு', rb_med_missed: '{med}: போடல',
  rb_symptoms_none: 'கஷ்டம் எதுவும் சொல்லல', rb_present: '{list} இருக்கு', rb_denied: '{list} இல்ல',
  rb_conditions_none: 'எதுவும் இல்ல', rb_med_list_none: 'மாத்திரை எதுவும் இல்ல', rb_age: '{n} வயசு',
  sex_female: 'பெண்', sex_male: 'ஆண்', sex_other: 'மற்றவர்',
  cond_hypertension: 'BP', cond_diabetes: 'சுகர்', cond_heart_disease: 'இதய நோய்', cond_kidney_disease: 'கிட்னி பிரச்சனை',
  cond_thyroid: 'தைராய்டு', cond_asthma_copd: 'ஆஸ்துமா', cond_stroke_history: 'முன்னாடி stroke', cond_high_cholesterol: 'கொலஸ்ட்ரால்',
  cond_none: 'இதுல எதுவும் இல்ல',
  v_em_title: 'உடனே 108-க்கு கூப்பிடுங்க', v_em_body: 'இதுக்கு இப்பவே உதவி வேணும். தனியா இருக்காதீங்க.', v_em_call: '108 கூப்பிடு',
  v_tell: '{name}-கிட்ட சொல்லுங்க', v_tell_family: 'குடும்பத்துக்கு சொல்லுங்க',
  v_ck_title: 'இன்னைக்கே டாக்டரை கூப்பிடுங்க', v_ck_body: 'இன்னைக்கே உங்க டாக்டர்கிட்ட பேசுங்க. இந்த பதிவை காட்டுங்க.',
  v_mm_title: '3 நாளா மாத்திரை விட்டுப்போச்சு', v_mm_body: 'குடும்பத்துக்கு ஒரு message அனுப்புவோம்.',
  v_lg_title: 'குறிச்சுக்கிட்டேன். நாளைக்கு பார்ப்போம்.', v_lg_body: 'இன்னைக்கு பதிவு உங்க phone-லயே இருக்கு.',
  hypo_title: 'சுகர் குறைவா இருந்தா இப்பவே:',
  hypo_aid: '3 ஸ்பூன் சர்க்கரை அல்லது குளுக்கோஸ் சாப்பிடுங்க. 15 நிமிஷம் கழிச்சு மறுபடி சுகர் பாருங்க.',
  meds_note: 'மாத்திரை மாத்துறதுக்கு முன்னாடி டாக்டர்கிட்ட கேளுங்க.',
  why: 'நீங்க சொன்னது', back_home: 'முகப்புக்கு போ',
  share_title: 'டாக்டர்கிட்ட காட்டுங்க', share_body: 'டாக்டர் இந்த QR-ஐ scan பண்ணட்டும். 30 நாள் பதிவு English-ல தெரியும்.',
  share_copy: 'Link copy பண்ணு', share_send: 'Link அனுப்பு', share_open: 'டாக்டர் பக்கத்தை திற', demo_start: 'Demo ஆரம்பிங்க (சத்தத்தோட)', copied: 'Copy ஆச்சு',
  share_empty: 'இன்னும் பதிவு இல்ல. முதல்ல ஒரு check-in பண்ணுங்க.', share_qr_too_long: 'QR ரொம்ப பெருசு; link-ஐ அனுப்புங்க.',
  set_title: 'அமைப்புகள்', set_lang: 'மொழி', set_reonboard: 'மறுபடி ஆரம்பத்துல இருந்து அமை', set_clear: 'எல்லா பதிவையும் அழி',
  set_clear_q: 'இந்த phone-ல இருக்குற எல்லா பதிவும் அழிஞ்சுடும். அழிக்கவா?', set_clear_yes: 'ஆமா, அழி', cancel: 'வேண்டாம்', cleared: 'அழிச்சாச்சு',
  b_mic_denied: 'Mic-க்கு அனுமதி இல்ல',
  b_mic_denied_help: 'மேல address bar-ல பூட்டு குறியை தொட்டு Microphone-ஐ Allow பண்ணுங்க. அது வரைக்கும் டைப் பண்ணலாம்.',
  b_unsupported: 'இந்த browser நேரடியா கேக்காது. பதிவு பண்ணி அனுப்புவோம், இல்லன்னா டைப் பண்ணுங்க.',
  b_in_app: 'இது வேற app-க்குள்ள இருக்குற browser. Chrome-ல திறந்தா mic வேலை செய்யும்.', b_copy_link: 'Link copy',
  b_offline: 'இணையம் இல்ல. Check-in வேலை செய்யும்; AI உதவி இப்போ off.',
  b_no_speech: 'எதுவும் கேக்கல. Mic-ஐ தொட்டு மறுபடி பேசுங்க.',
  b_no_voice: 'இந்த phone-ல தமிழ் குரல் இல்ல. பெரிய எழுத்தா காட்டுறேன்.',
  footer: 'இது மருத்துவக் கருவி அல்ல. அவசரத்துக்கு 108 / 112 கூப்பிடுங்க.',
  err_generic: 'ஏதோ தப்பா போச்சு. மறுபடி முயற்சி பண்ணுங்க.', loading: 'திறக்குது…',
  onb_title: 'வணக்கம்! நான் Nabz.',
  onb_sub: 'தினமும் உங்க BP, சுகர் கேட்டு குறிச்சு வைப்பேன். குடும்பத்துக்கும் டாக்டருக்கும் காட்ட உதவுவேன்.',
  onb_start: 'ஆரம்பிக்கலாம்', onb_done_title: 'எல்லாம் குறிச்சாச்சு!', onb_done_sub: 'இனிமே தினமும் ஒரு நிமிஷம் பேசுனா போதும்.',
  chip_no: '{label} இல்ல', step_of: '{total}-ல {n}', demo_badge: 'Demo', stop_demo: 'Demo நிறுத்து',
  choose_lang: 'உங்க மொழியை தேர்ந்தெடுங்க',
  family_note: 'Message-ஐ நீங்க தான் அனுப்புவீங்க. Nabz தானா எதுவும் அனுப்பாது.',
  privacy: 'எல்லாம் உங்க phone-ல மட்டும் தான் இருக்கும்.',
};

const hi: Ui = {
  hello_f: 'नमस्ते अम्मा जी!', hello_m: 'नमस्ते बाबूजी!', hello_x: 'नमस्ते जी!',
  home_cta: 'आज का check-in', home_cta_sub: 'बस एक मिनट', home_done: 'आज का check-in हो गया', home_redo: 'फिर से बताना है?',
  streak: 'लगातार {n} दिन', streak_zero: 'आज से शुरू करते हैं',
  week_title: 'पिछले 7 दिन', tile_bp: 'BP', tile_sugar: 'शुगर', tile_missing: 'दर्ज नहीं', today: 'आज',
  show_doctor: 'डॉक्टर को दिखाइए', tell_family: 'परिवार को बताइए', settings: 'सेटिंग्स', demo: 'Demo',
  q_bp: 'आज BP कितना है?', q_sugar: 'शुगर कितनी है?', q_med: '{med} ली?',
  q_meds_all: 'आज सारी दवाइयाँ लीं?', q_symptoms: 'आज कोई तकलीफ़?',
  q_onb_conditions: 'आपको क्या-क्या है? BP, शुगर…', q_onb_meds: 'कौन-सी दवाइयाँ लेते हैं?',
  q_onb_family: 'किसे बताना है? WhatsApp नंबर', q_onb_age_sex: 'आपकी उम्र कितनी है?',
  hint_bp: 'जैसे: 140 by 90, या ऊपर 140 नीचे 90', hint_sugar: 'जैसे: शुगर 180, खाने से पहले',
  hint_symptoms: 'चक्कर, सीने में दर्द, पैर सुन्न…', hint_onb_meds: 'जैसे: Amlong, Glycomet',
  hint_onb_family: 'बेटे / बेटी का नाम और नंबर',
  tap_to_speak: 'छूकर बोलिए', listening: 'सुन रही हूँ…', recording: 'रिकॉर्ड कर रही हूँ…', done_speaking: 'बोल दिया', heard: 'आपने कहा',
  yes: 'हाँ', no: 'नहीं', dont_know: 'पता नहीं', type: 'लिखकर बताइए', send: 'भेजिए', type_placeholder: 'यहाँ लिखिए',
  skip_family: 'अभी नहीं', done: 'हो गया', name_label: 'नाम', phone_label: 'WhatsApp नंबर', phone_10: 'पूरा 10 अंकों का नंबर लिखिए', age_label: 'उम्र',
  didnt_catch: 'माफ़ कीजिए, साफ़ सुनाई नहीं दिया। एक बार फिर बोलिए।', is_that_right: 'सही है?',
  say_yes_no: 'हाँ या नहीं बोलिए, या नीचे बटन दबाइए।',
  rb_sugar: 'शुगर {n}', rb_above: '{n} से ज़्यादा', rb_below: '{n} से कम', kind_fasting: 'खाने से पहले', kind_post_meal: 'खाने के बाद',
  rb_meds_all_taken: 'सारी दवाइयाँ ले लीं', rb_meds_all_missed: 'दवाई नहीं ली',
  rb_med_taken: '{med}: ले ली', rb_med_missed: '{med}: नहीं ली',
  rb_symptoms_none: 'कोई तकलीफ़ नहीं बताई', rb_present: '{list} है', rb_denied: '{list} नहीं है',
  rb_conditions_none: 'कुछ नहीं', rb_med_list_none: 'कोई दवाई नहीं', rb_age: '{n} साल',
  sex_female: 'महिला', sex_male: 'पुरुष', sex_other: 'अन्य',
  cond_hypertension: 'BP', cond_diabetes: 'शुगर', cond_heart_disease: 'दिल की बीमारी', cond_kidney_disease: 'किडनी की बीमारी',
  cond_thyroid: 'थायरॉइड', cond_asthma_copd: 'दमा', cond_stroke_history: 'पहले स्ट्रोक', cond_high_cholesterol: 'कोलेस्ट्रॉल',
  cond_none: 'इनमें से कुछ नहीं',
  v_em_title: 'अभी 108 पर फ़ोन कीजिए', v_em_body: 'इसमें तुरंत मदद चाहिए। अकेले मत रहिए।', v_em_call: '108 पर फ़ोन',
  v_tell: '{name} को बताइए', v_tell_family: 'परिवार को बताइए',
  v_ck_title: 'आज ही डॉक्टर को फ़ोन कीजिए', v_ck_body: 'आज ही अपने डॉक्टर से बात कीजिए और यह रिकॉर्ड दिखाइए।',
  v_mm_title: '3 दिन से दवाई छूट रही है', v_mm_body: 'परिवार को एक मैसेज भेजते हैं।',
  v_lg_title: 'लिख लिया। कल फिर मिलते हैं।', v_lg_body: 'आज का रिकॉर्ड आपके फ़ोन में ही है।',
  hypo_title: 'शुगर कम हो तो अभी:',
  hypo_aid: '3 चम्मच चीनी या ग्लूकोज़ खाइए। 15 मिनट बाद शुगर फिर से जाँचिए।',
  meds_note: 'दवाई बदलने से पहले डॉक्टर से पूछिए।',
  why: 'आपने बताया', back_home: 'होम पर जाइए',
  share_title: 'डॉक्टर को दिखाइए', share_body: 'डॉक्टर यह QR स्कैन करें। 30 दिन का रिकॉर्ड अंग्रेज़ी में दिखेगा।',
  share_copy: 'लिंक कॉपी करें', share_send: 'लिंक भेजें', share_open: 'डॉक्टर वाला पेज खोलें', demo_start: 'डेमो शुरू करें (आवाज़ के साथ)', copied: 'कॉपी हो गया',
  share_empty: 'अभी कोई रिकॉर्ड नहीं। पहले एक check-in कीजिए।', share_qr_too_long: 'QR बहुत बड़ा है; लिंक भेजिए।',
  set_title: 'सेटिंग्स', set_lang: 'भाषा', set_reonboard: 'फिर से शुरू से सेट करें', set_clear: 'सारा रिकॉर्ड मिटाएँ',
  set_clear_q: 'इस फ़ोन से सारा रिकॉर्ड मिट जाएगा। मिटाएँ?', set_clear_yes: 'हाँ, मिटाएँ', cancel: 'रहने दीजिए', cleared: 'मिटा दिया',
  b_mic_denied: 'माइक की अनुमति नहीं है',
  b_mic_denied_help: 'ऊपर पते वाली पट्टी में ताले का निशान छूकर Microphone को Allow कीजिए। तब तक लिखकर बता सकते हैं।',
  b_unsupported: 'यह ब्राउज़र सीधे नहीं सुन सकता। रिकॉर्ड करके भेजेंगे, या लिखकर बताइए।',
  b_in_app: 'यह किसी ऐप के अंदर का ब्राउज़र है। Chrome में खोलिए, तब माइक चलेगा।', b_copy_link: 'लिंक कॉपी',
  b_offline: 'इंटरनेट नहीं है। Check-in चलेगा; AI मदद अभी बंद है।',
  b_no_speech: 'कुछ सुनाई नहीं दिया। माइक छूकर फिर बोलिए।',
  b_no_voice: 'इस फ़ोन में हिंदी आवाज़ नहीं है। बड़े अक्षरों में दिखा रहे हैं।',
  footer: 'यह मेडिकल उपकरण नहीं है। इमरजेंसी में 108 / 112 पर फ़ोन करें।',
  err_generic: 'कुछ गड़बड़ हुई। फिर से कोशिश कीजिए।', loading: 'खुल रहा है…',
  onb_title: 'नमस्ते! मैं Nabz हूँ।',
  onb_sub: 'रोज़ आपका BP और शुगर पूछकर लिख लूँगी। परिवार और डॉक्टर को बताने में आपकी मदद करूँगी।',
  onb_start: 'शुरू करें', onb_done_title: 'सब लिख लिया!', onb_done_sub: 'अब रोज़ बस एक मिनट बात कीजिए।',
  chip_no: '{label} नहीं', step_of: '{total} में से {n}', demo_badge: 'Demo', stop_demo: 'Demo रोकें',
  choose_lang: 'अपनी भाषा चुनिए',
  family_note: 'मैसेज आप ख़ुद भेजेंगे। Nabz अपने-आप कुछ नहीं भेजती।',
  privacy: 'सब कुछ सिर्फ़ आपके फ़ोन में रहता है।',
};

const bn: Ui = {
  hello_f: 'নমস্কার দিদা!', hello_m: 'নমস্কার দাদু!', hello_x: 'নমস্কার!',
  home_cta: 'আজকের check-in', home_cta_sub: 'মাত্র এক মিনিট', home_done: 'আজকেরটা লেখা হয়ে গেছে', home_redo: 'আবার বলবেন?',
  streak: 'টানা {n} দিন', streak_zero: 'আজ থেকে শুরু করি',
  week_title: 'গত 7 দিন', tile_bp: 'BP', tile_sugar: 'সুগার', tile_missing: 'লেখা নেই', today: 'আজ',
  show_doctor: 'ডাক্তারকে দেখান', tell_family: 'পরিবারকে জানান', settings: 'সেটিংস', demo: 'Demo',
  q_bp: 'আজ BP কত?', q_sugar: 'সুগার কত?', q_med: '{med} খেয়েছেন?',
  q_meds_all: 'আজ সব ওষুধ খেয়েছেন?', q_symptoms: 'আজ কোনো কষ্ট হচ্ছে?',
  q_onb_conditions: 'আপনার কী কী আছে? BP, সুগার…', q_onb_meds: 'কোন কোন ওষুধ খান?',
  q_onb_family: 'কাকে জানাতে হবে? WhatsApp নম্বর', q_onb_age_sex: 'আপনার বয়স কত?',
  hint_bp: 'যেমন: 140 by 90', hint_sugar: 'যেমন: সুগার 180, খাওয়ার আগে',
  hint_symptoms: 'মাথা ঘোরা, বুকে ব্যথা, পা অবশ…', hint_onb_meds: 'যেমন: Amlong, Glycomet',
  hint_onb_family: 'ছেলে / মেয়ের নাম আর নম্বর',
  tap_to_speak: 'ছুঁয়ে বলুন', listening: 'শুনছি…', recording: 'রেকর্ড করছি…', done_speaking: 'বলা হয়ে গেছে', heard: 'আপনি বললেন',
  yes: 'হ্যাঁ', no: 'না', dont_know: 'জানি না', type: 'লিখে দিন', send: 'পাঠান', type_placeholder: 'এখানে লিখুন',
  skip_family: 'এখন না', done: 'হয়ে গেছে', name_label: 'নাম', phone_label: 'WhatsApp নম্বর', phone_10: 'পুরো 10 সংখ্যার নম্বর লিখুন', age_label: 'বয়স',
  didnt_catch: 'মাফ করবেন, স্পষ্ট শুনতে পাইনি। আরেকবার বলুন।', is_that_right: 'ঠিক শুনলাম?',
  say_yes_no: 'হ্যাঁ বা না বলুন, অথবা নিচের বোতাম ছুঁয়ে দিন।',
  rb_sugar: 'সুগার {n}', rb_above: '{n}-এর বেশি', rb_below: '{n}-এর কম', kind_fasting: 'খাওয়ার আগে', kind_post_meal: 'খাওয়ার পরে',
  rb_meds_all_taken: 'সব ওষুধ খাওয়া হয়েছে', rb_meds_all_missed: 'ওষুধ খাওয়া হয়নি',
  rb_med_taken: '{med}: খাওয়া হয়েছে', rb_med_missed: '{med}: খাওয়া হয়নি',
  rb_symptoms_none: 'কোনো কষ্টের কথা বলেননি', rb_present: '{list} আছে', rb_denied: '{list} নেই',
  rb_conditions_none: 'কিছু নেই', rb_med_list_none: 'কোনো ওষুধ নেই', rb_age: '{n} বছর',
  sex_female: 'মহিলা', sex_male: 'পুরুষ', sex_other: 'অন্যান্য',
  cond_hypertension: 'BP', cond_diabetes: 'সুগার', cond_heart_disease: 'হার্টের অসুখ', cond_kidney_disease: 'কিডনির অসুখ',
  cond_thyroid: 'থাইরয়েড', cond_asthma_copd: 'হাঁপানি', cond_stroke_history: 'আগে স্ট্রোক', cond_high_cholesterol: 'কোলেস্টেরল',
  cond_none: 'এর কোনোটাই না',
  v_em_title: 'এখনই 108-এ ফোন করুন', v_em_body: 'এর জন্য এখনই সাহায্য দরকার। একা থাকবেন না।', v_em_call: '108-এ ফোন',
  v_tell: '{name}-কে জানান', v_tell_family: 'পরিবারকে জানান',
  v_ck_title: 'আজই ডাক্তারকে ফোন করুন', v_ck_body: 'আজই আপনার ডাক্তারের সঙ্গে কথা বলুন, এই রেকর্ডটা দেখান।',
  v_mm_title: '3 দিন ধরে ওষুধ বাদ পড়ছে', v_mm_body: 'পরিবারকে একটা মেসেজ পাঠাই।',
  v_lg_title: 'লিখে রাখলাম। কাল আবার কথা হবে।', v_lg_body: 'আজকের রেকর্ড আপনার ফোনেই আছে।',
  hypo_title: 'সুগার কম হলে এখনই:',
  hypo_aid: '3 চামচ চিনি বা গ্লুকোজ খান। 15 মিনিট পরে আবার সুগার দেখুন।',
  meds_note: 'ওষুধ বদলানোর আগে ডাক্তারকে জিজ্ঞেস করুন।',
  why: 'আপনি যা বললেন', back_home: 'হোমে যান',
  share_title: 'ডাক্তারকে দেখান', share_body: 'ডাক্তার এই QR স্ক্যান করুন। 30 দিনের রেকর্ড ইংরেজিতে দেখা যাবে।',
  share_copy: 'লিংক কপি করুন', share_send: 'লিংক পাঠান', share_open: 'ডাক্তারের পাতা খুলুন', demo_start: 'ডেমো শুরু করুন (শব্দসহ)', copied: 'কপি হয়েছে',
  share_empty: 'এখনও কোনো রেকর্ড নেই। আগে একটা check-in করুন।', share_qr_too_long: 'QR খুব বড়; লিংকটা পাঠান।',
  set_title: 'সেটিংস', set_lang: 'ভাষা', set_reonboard: 'আবার শুরু থেকে সাজান', set_clear: 'সব রেকর্ড মুছুন',
  set_clear_q: 'এই ফোন থেকে সব রেকর্ড মুছে যাবে। মুছবেন?', set_clear_yes: 'হ্যাঁ, মুছুন', cancel: 'থাক', cleared: 'মুছে ফেলা হয়েছে',
  b_mic_denied: 'মাইকের অনুমতি নেই',
  b_mic_denied_help: 'উপরে ঠিকানার পাশে তালার চিহ্ন ছুঁয়ে Microphone Allow করুন। ততক্ষণ লিখে দিতে পারেন।',
  b_unsupported: 'এই ব্রাউজার সরাসরি শুনতে পারে না। রেকর্ড করে পাঠাব, অথবা লিখে দিন।',
  b_in_app: 'এটা অন্য অ্যাপের ভেতরের ব্রাউজার। Chrome-এ খুলুন, তবে মাইক চলবে।', b_copy_link: 'লিংক কপি',
  b_offline: 'ইন্টারনেট নেই। Check-in চলবে; AI সাহায্য এখন বন্ধ।',
  b_no_speech: 'কিছু শুনতে পাইনি। মাইক ছুঁয়ে আবার বলুন।',
  b_no_voice: 'এই ফোনে বাংলা কণ্ঠ নেই। বড় লেখায় দেখাচ্ছি।',
  footer: 'এটি চিকিৎসার যন্ত্র নয়। জরুরি অবস্থায় 108 / 112-এ ফোন করুন।',
  err_generic: 'কিছু একটা গোলমাল হয়েছে। আবার চেষ্টা করুন।', loading: 'খুলছে…',
  onb_title: 'নমস্কার! আমি Nabz।',
  onb_sub: 'রোজ আপনার BP আর সুগার জিজ্ঞেস করে লিখে রাখব। পরিবার আর ডাক্তারকে জানাতে সাহায্য করব।',
  onb_start: 'শুরু করি', onb_done_title: 'সব লেখা হয়ে গেছে!', onb_done_sub: 'এখন থেকে রোজ এক মিনিট কথা বললেই হবে।',
  chip_no: '{label} নেই', step_of: '{total}-এর মধ্যে {n}', demo_badge: 'Demo', stop_demo: 'Demo থামান',
  choose_lang: 'আপনার ভাষা বেছে নিন',
  family_note: 'মেসেজ আপনি নিজেই পাঠাবেন। Nabz নিজে থেকে কিছু পাঠায় না।',
  privacy: 'সবকিছু শুধু আপনার ফোনেই থাকে।',
};

const te: Ui = {
  hello_f: 'నమస్కారం అమ్మమ్మా!', hello_m: 'నమస్కారం తాతయ్యా!', hello_x: 'నమస్కారం!',
  home_cta: 'ఈరోజు check-in', home_cta_sub: 'ఒక్క నిమిషం చాలు', home_done: 'ఈరోజుది నమోదైంది', home_redo: 'మళ్ళీ చెప్తారా?',
  streak: 'వరుసగా {n} రోజులు', streak_zero: 'ఈరోజే మొదలుపెడదాం',
  week_title: 'గత 7 రోజులు', tile_bp: 'BP', tile_sugar: 'షుగర్', tile_missing: 'నమోదు లేదు', today: 'ఈరోజు',
  show_doctor: 'డాక్టర్‌కి చూపించండి', tell_family: 'కుటుంబానికి చెప్పండి', settings: 'సెట్టింగ్స్', demo: 'Demo',
  q_bp: 'ఈరోజు BP ఎంత?', q_sugar: 'షుగర్ ఎంత?', q_med: '{med} వేసుకున్నారా?',
  q_meds_all: 'ఈరోజు మాత్రలన్నీ వేసుకున్నారా?', q_symptoms: 'ఈరోజు ఏమైనా ఇబ్బంది ఉందా?',
  q_onb_conditions: 'మీకు ఏమేమి ఉన్నాయి? BP, షుగర్…', q_onb_meds: 'ఏ మాత్రలు వేసుకుంటారు?',
  q_onb_family: 'ఎవరికి చెప్పాలి? WhatsApp నంబర్', q_onb_age_sex: 'మీ వయసు ఎంత?',
  hint_bp: 'ఉదా: 140 by 90', hint_sugar: 'ఉదా: షుగర్ 180, తినక ముందు',
  hint_symptoms: 'తల తిరగడం, ఛాతీ నొప్పి, కాళ్ళు తిమ్మిరి…', hint_onb_meds: 'ఉదా: Amlong, Glycomet',
  hint_onb_family: 'కొడుకు / కూతురు పేరు, నంబర్',
  tap_to_speak: 'తాకి మాట్లాడండి', listening: 'వింటున్నాను…', recording: 'రికార్డ్ చేస్తున్నాను…', done_speaking: 'చెప్పేశాను', heard: 'మీరు చెప్పింది',
  yes: 'అవును', no: 'లేదు', dont_know: 'తెలియదు', type: 'టైప్ చేయండి', send: 'పంపండి', type_placeholder: 'ఇక్కడ రాయండి',
  skip_family: 'ఇప్పుడు వద్దు', done: 'అయిపోయింది', name_label: 'పేరు', phone_label: 'WhatsApp నంబర్', phone_10: 'పూర్తి 10 అంకెల నంబర్ రాయండి', age_label: 'వయసు',
  didnt_catch: 'క్షమించండి, సరిగ్గా వినపడలేదు. ఇంకోసారి చెప్పండి.', is_that_right: 'సరేనా?',
  say_yes_no: 'అవును లేదా లేదు అని చెప్పండి, లేదా కింద బటన్ నొక్కండి.',
  rb_sugar: 'షుగర్ {n}', rb_above: '{n} కంటే ఎక్కువ', rb_below: '{n} కంటే తక్కువ', kind_fasting: 'తినక ముందు', kind_post_meal: 'తిన్న తర్వాత',
  rb_meds_all_taken: 'మాత్రలన్నీ వేసుకున్నారు', rb_meds_all_missed: 'మాత్రలు వేసుకోలేదు',
  rb_med_taken: '{med}: వేసుకున్నారు', rb_med_missed: '{med}: వేసుకోలేదు',
  rb_symptoms_none: 'ఏ ఇబ్బందీ చెప్పలేదు', rb_present: '{list} ఉంది', rb_denied: '{list} లేదు',
  rb_conditions_none: 'ఏమీ లేవు', rb_med_list_none: 'మాత్రలు ఏమీ లేవు', rb_age: '{n} సంవత్సరాలు',
  sex_female: 'స్త్రీ', sex_male: 'పురుషుడు', sex_other: 'ఇతరులు',
  cond_hypertension: 'BP', cond_diabetes: 'షుగర్', cond_heart_disease: 'గుండె జబ్బు', cond_kidney_disease: 'కిడ్నీ జబ్బు',
  cond_thyroid: 'థైరాయిడ్', cond_asthma_copd: 'ఆస్తమా', cond_stroke_history: 'ముందు స్ట్రోక్', cond_high_cholesterol: 'కొలెస్ట్రాల్',
  cond_none: 'వీటిలో ఏదీ లేదు',
  v_em_title: 'వెంటనే 108కి ఫోన్ చేయండి', v_em_body: 'దీనికి ఇప్పుడే సహాయం కావాలి. ఒంటరిగా ఉండకండి.', v_em_call: '108కి ఫోన్',
  v_tell: '{name}కి చెప్పండి', v_tell_family: 'కుటుంబానికి చెప్పండి',
  v_ck_title: 'ఈరోజే డాక్టర్‌కి ఫోన్ చేయండి', v_ck_body: 'ఈరోజే మీ డాక్టర్‌తో మాట్లాడండి, ఈ రికార్డ్ చూపించండి.',
  v_mm_title: '3 రోజులుగా మాత్రలు తప్పాయి', v_mm_body: 'కుటుంబానికి ఒక మెసేజ్ పంపుదాం.',
  v_lg_title: 'నమోదు చేశాను. రేపు కలుద్దాం.', v_lg_body: 'ఈరోజు రికార్డ్ మీ ఫోన్‌లోనే ఉంది.',
  hypo_title: 'షుగర్ తక్కువగా ఉంటే ఇప్పుడే:',
  hypo_aid: '3 చెంచాల చక్కెర లేదా గ్లూకోజ్ తినండి. 15 నిమిషాల తర్వాత మళ్ళీ షుగర్ చూడండి.',
  meds_note: 'మాత్రలు మార్చే ముందు డాక్టర్‌ని అడగండి.',
  why: 'మీరు చెప్పింది', back_home: 'హోమ్‌కి వెళ్ళండి',
  share_title: 'డాక్టర్‌కి చూపించండి', share_body: 'డాక్టర్ ఈ QR స్కాన్ చేయాలి. 30 రోజుల రికార్డ్ ఇంగ్లీష్‌లో కనిపిస్తుంది.',
  share_copy: 'లింక్ కాపీ చేయండి', share_send: 'లింక్ పంపండి', share_open: 'డాక్టర్ పేజీ తెరవండి', demo_start: 'డెమో మొదలుపెట్టండి (శబ్దంతో)', copied: 'కాపీ అయింది',
  share_empty: 'ఇంకా రికార్డ్ లేదు. ముందు ఒక check-in చేయండి.', share_qr_too_long: 'QR చాలా పెద్దది; లింక్ పంపండి.',
  set_title: 'సెట్టింగ్స్', set_lang: 'భాష', set_reonboard: 'మళ్ళీ మొదటి నుంచి సెట్ చేయండి', set_clear: 'అన్ని రికార్డులు తొలగించండి',
  set_clear_q: 'ఈ ఫోన్ నుంచి అన్ని రికార్డులు పోతాయి. తొలగించాలా?', set_clear_yes: 'అవును, తొలగించండి', cancel: 'వద్దు', cleared: 'తొలగించాం',
  b_mic_denied: 'మైక్‌కి అనుమతి లేదు',
  b_mic_denied_help: 'పైన అడ్రస్ బార్‌లో తాళం గుర్తు తాకి Microphone Allow చేయండి. అప్పటి వరకు టైప్ చేయవచ్చు.',
  b_unsupported: 'ఈ బ్రౌజర్ నేరుగా వినలేదు. రికార్డ్ చేసి పంపుతాం, లేదా టైప్ చేయండి.',
  b_in_app: 'ఇది వేరే యాప్ లోపలి బ్రౌజర్. Chromeలో తెరవండి, అప్పుడు మైక్ పనిచేస్తుంది.', b_copy_link: 'లింక్ కాపీ',
  b_offline: 'ఇంటర్నెట్ లేదు. Check-in పనిచేస్తుంది; AI సహాయం ఇప్పుడు ఆఫ్.',
  b_no_speech: 'ఏమీ వినపడలేదు. మైక్ తాకి మళ్ళీ మాట్లాడండి.',
  b_no_voice: 'ఈ ఫోన్‌లో తెలుగు గొంతు లేదు. పెద్ద అక్షరాల్లో చూపిస్తున్నాం.',
  footer: 'ఇది వైద్య పరికరం కాదు. అత్యవసరమైతే 108 / 112కి ఫోన్ చేయండి.',
  err_generic: 'ఏదో తప్పు జరిగింది. మళ్ళీ ప్రయత్నించండి.', loading: 'తెరుస్తోంది…',
  onb_title: 'నమస్కారం! నేను Nabz.',
  onb_sub: 'రోజూ మీ BP, షుగర్ అడిగి నమోదు చేస్తాను. కుటుంబానికి, డాక్టర్‌కి చెప్పడంలో సాయం చేస్తాను.',
  onb_start: 'మొదలుపెడదాం', onb_done_title: 'అన్నీ నమోదు చేశాను!', onb_done_sub: 'ఇకపై రోజూ ఒక్క నిమిషం మాట్లాడితే చాలు.',
  chip_no: '{label} లేదు', step_of: '{total}లో {n}', demo_badge: 'Demo', stop_demo: 'Demo ఆపండి',
  choose_lang: 'మీ భాష ఎంచుకోండి',
  family_note: 'మెసేజ్ మీరే పంపుతారు. Nabz తనంతట తాను ఏమీ పంపదు.',
  privacy: 'అంతా మీ ఫోన్‌లోనే ఉంటుంది.',
};

const kn: Ui = {
  hello_f: 'ನಮಸ್ಕಾರ ಅಜ್ಜಿ!', hello_m: 'ನಮಸ್ಕಾರ ಅಜ್ಜ!', hello_x: 'ನಮಸ್ಕಾರ!',
  home_cta: 'ಇವತ್ತಿನ check-in', home_cta_sub: 'ಒಂದೇ ನಿಮಿಷ', home_done: 'ಇವತ್ತಿನದು ದಾಖಲಾಗಿದೆ', home_redo: 'ಮತ್ತೆ ಹೇಳ್ತೀರಾ?',
  streak: 'ಸತತ {n} ದಿನ', streak_zero: 'ಇವತ್ತೇ ಶುರು ಮಾಡೋಣ',
  week_title: 'ಕಳೆದ 7 ದಿನ', tile_bp: 'BP', tile_sugar: 'ಶುಗರ್', tile_missing: 'ದಾಖಲೆ ಇಲ್ಲ', today: 'ಇವತ್ತು',
  show_doctor: 'ಡಾಕ್ಟರ್‌ಗೆ ತೋರಿಸಿ', tell_family: 'ಮನೆಯವರಿಗೆ ಹೇಳಿ', settings: 'ಸೆಟ್ಟಿಂಗ್ಸ್', demo: 'Demo',
  q_bp: 'ಇವತ್ತು BP ಎಷ್ಟು?', q_sugar: 'ಶುಗರ್ ಎಷ್ಟು?', q_med: '{med} ತಗೊಂಡ್ರಾ?',
  q_meds_all: 'ಇವತ್ತು ಎಲ್ಲಾ ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?', q_symptoms: 'ಇವತ್ತು ಏನಾದ್ರೂ ತೊಂದರೆ ಇದೆಯಾ?',
  q_onb_conditions: 'ನಿಮಗೆ ಏನೇನಿದೆ? BP, ಶುಗರ್…', q_onb_meds: 'ಯಾವ ಮಾತ್ರೆ ತಗೋತೀರಿ?',
  q_onb_family: 'ಯಾರಿಗೆ ಹೇಳಬೇಕು? WhatsApp ನಂಬರ್', q_onb_age_sex: 'ನಿಮ್ಮ ವಯಸ್ಸು ಎಷ್ಟು?',
  hint_bp: 'ಉದಾ: 140 by 90', hint_sugar: 'ಉದಾ: ಶುಗರ್ 180, ಊಟದ ಮುಂಚೆ',
  hint_symptoms: 'ತಲೆ ಸುತ್ತು, ಎದೆ ನೋವು, ಕಾಲು ಜೋಮು…', hint_onb_meds: 'ಉದಾ: Amlong, Glycomet',
  hint_onb_family: 'ಮಗ / ಮಗಳ ಹೆಸರು, ನಂಬರ್',
  tap_to_speak: 'ಮುಟ್ಟಿ ಮಾತಾಡಿ', listening: 'ಕೇಳ್ತಿದ್ದೀನಿ…', recording: 'ರೆಕಾರ್ಡ್ ಮಾಡ್ತಿದ್ದೀನಿ…', done_speaking: 'ಹೇಳಿ ಆಯ್ತು', heard: 'ನೀವು ಹೇಳಿದ್ದು',
  yes: 'ಹೌದು', no: 'ಇಲ್ಲ', dont_know: 'ಗೊತ್ತಿಲ್ಲ', type: 'ಟೈಪ್ ಮಾಡಿ', send: 'ಕಳಿಸಿ', type_placeholder: 'ಇಲ್ಲಿ ಬರೆಯಿರಿ',
  skip_family: 'ಈಗ ಬೇಡ', done: 'ಆಯ್ತು', name_label: 'ಹೆಸರು', phone_label: 'WhatsApp ನಂಬರ್', phone_10: 'ಪೂರ್ತಿ 10 ಅಂಕಿಯ ನಂಬರ್ ಬರೆಯಿರಿ', age_label: 'ವಯಸ್ಸು',
  didnt_catch: 'ಕ್ಷಮಿಸಿ, ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ಇನ್ನೊಂದ್ಸಲ ಹೇಳಿ.', is_that_right: 'ಸರಿನಾ?',
  say_yes_no: 'ಹೌದು ಅಥವಾ ಇಲ್ಲ ಅಂತ ಹೇಳಿ, ಇಲ್ಲಾಂದ್ರೆ ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ.',
  rb_sugar: 'ಶುಗರ್ {n}', rb_above: '{n}ಕ್ಕಿಂತ ಹೆಚ್ಚು', rb_below: '{n}ಕ್ಕಿಂತ ಕಡಿಮೆ', kind_fasting: 'ಊಟದ ಮುಂಚೆ', kind_post_meal: 'ಊಟದ ನಂತರ',
  rb_meds_all_taken: 'ಎಲ್ಲಾ ಮಾತ್ರೆ ತಗೊಂಡಾಯ್ತು', rb_meds_all_missed: 'ಮಾತ್ರೆ ತಗೊಂಡಿಲ್ಲ',
  rb_med_taken: '{med}: ತಗೊಂಡಾಯ್ತು', rb_med_missed: '{med}: ತಗೊಂಡಿಲ್ಲ',
  rb_symptoms_none: 'ಯಾವ ತೊಂದರೆನೂ ಹೇಳಿಲ್ಲ', rb_present: '{list} ಇದೆ', rb_denied: '{list} ಇಲ್ಲ',
  rb_conditions_none: 'ಏನೂ ಇಲ್ಲ', rb_med_list_none: 'ಯಾವ ಮಾತ್ರೆನೂ ಇಲ್ಲ', rb_age: '{n} ವರ್ಷ',
  sex_female: 'ಮಹಿಳೆ', sex_male: 'ಪುರುಷ', sex_other: 'ಇತರ',
  cond_hypertension: 'BP', cond_diabetes: 'ಶುಗರ್', cond_heart_disease: 'ಹೃದಯ ಕಾಯಿಲೆ', cond_kidney_disease: 'ಕಿಡ್ನಿ ಕಾಯಿಲೆ',
  cond_thyroid: 'ಥೈರಾಯ್ಡ್', cond_asthma_copd: 'ಅಸ್ತಮಾ', cond_stroke_history: 'ಹಿಂದೆ ಸ್ಟ್ರೋಕ್', cond_high_cholesterol: 'ಕೊಲೆಸ್ಟ್ರಾಲ್',
  cond_none: 'ಇದರಲ್ಲಿ ಏನೂ ಇಲ್ಲ',
  v_em_title: 'ಈಗಲೇ 108ಗೆ ಫೋನ್ ಮಾಡಿ', v_em_body: 'ಇದಕ್ಕೆ ಈಗಲೇ ಸಹಾಯ ಬೇಕು. ಒಬ್ಬರೇ ಇರಬೇಡಿ.', v_em_call: '108ಗೆ ಫೋನ್',
  v_tell: '{name}ಗೆ ಹೇಳಿ', v_tell_family: 'ಮನೆಯವರಿಗೆ ಹೇಳಿ',
  v_ck_title: 'ಇವತ್ತೇ ಡಾಕ್ಟರ್‌ಗೆ ಫೋನ್ ಮಾಡಿ', v_ck_body: 'ಇವತ್ತೇ ನಿಮ್ಮ ಡಾಕ್ಟರ್ ಜೊತೆ ಮಾತಾಡಿ, ಈ ದಾಖಲೆ ತೋರಿಸಿ.',
  v_mm_title: '3 ದಿನದಿಂದ ಮಾತ್ರೆ ತಪ್ಪಿದೆ', v_mm_body: 'ಮನೆಯವರಿಗೆ ಒಂದು ಮೆಸೇಜ್ ಕಳಿಸೋಣ.',
  v_lg_title: 'ಬರೆದುಕೊಂಡೆ. ನಾಳೆ ಸಿಗೋಣ.', v_lg_body: 'ಇವತ್ತಿನ ದಾಖಲೆ ನಿಮ್ಮ ಫೋನ್‌ನಲ್ಲೇ ಇದೆ.',
  hypo_title: 'ಶುಗರ್ ಕಡಿಮೆ ಇದ್ದರೆ ಈಗಲೇ:',
  hypo_aid: '3 ಚಮಚ ಸಕ್ಕರೆ ಅಥವಾ ಗ್ಲೂಕೋಸ್ ತಿನ್ನಿ. 15 ನಿಮಿಷ ಆದ ಮೇಲೆ ಮತ್ತೆ ಶುಗರ್ ನೋಡಿ.',
  meds_note: 'ಮಾತ್ರೆ ಬದಲಿಸೋ ಮುಂಚೆ ಡಾಕ್ಟರ್‌ನ ಕೇಳಿ.',
  why: 'ನೀವು ಹೇಳಿದ್ದು', back_home: 'ಹೋಮ್‌ಗೆ ಹೋಗಿ',
  share_title: 'ಡಾಕ್ಟರ್‌ಗೆ ತೋರಿಸಿ', share_body: 'ಡಾಕ್ಟರ್ ಈ QR ಸ್ಕ್ಯಾನ್ ಮಾಡಲಿ. 30 ದಿನದ ದಾಖಲೆ ಇಂಗ್ಲಿಷ್‌ನಲ್ಲಿ ಕಾಣುತ್ತೆ.',
  share_copy: 'ಲಿಂಕ್ ಕಾಪಿ ಮಾಡಿ', share_send: 'ಲಿಂಕ್ ಕಳಿಸಿ', share_open: 'ಡಾಕ್ಟರ್ ಪುಟ ತೆರೆಯಿರಿ', demo_start: 'ಡೆಮೋ ಶುರು ಮಾಡಿ (ಧ್ವನಿಯೊಂದಿಗೆ)', copied: 'ಕಾಪಿ ಆಯ್ತು',
  share_empty: 'ಇನ್ನೂ ದಾಖಲೆ ಇಲ್ಲ. ಮೊದಲು ಒಂದು check-in ಮಾಡಿ.', share_qr_too_long: 'QR ತುಂಬಾ ದೊಡ್ಡದು; ಲಿಂಕ್ ಕಳಿಸಿ.',
  set_title: 'ಸೆಟ್ಟಿಂಗ್ಸ್', set_lang: 'ಭಾಷೆ', set_reonboard: 'ಮತ್ತೆ ಮೊದಲಿಂದ ಸೆಟ್ ಮಾಡಿ', set_clear: 'ಎಲ್ಲಾ ದಾಖಲೆ ಅಳಿಸಿ',
  set_clear_q: 'ಈ ಫೋನ್‌ನಿಂದ ಎಲ್ಲಾ ದಾಖಲೆ ಹೋಗುತ್ತೆ. ಅಳಿಸಲಾ?', set_clear_yes: 'ಹೌದು, ಅಳಿಸಿ', cancel: 'ಬೇಡ', cleared: 'ಅಳಿಸಲಾಗಿದೆ',
  b_mic_denied: 'ಮೈಕ್‌ಗೆ ಅನುಮತಿ ಇಲ್ಲ',
  b_mic_denied_help: 'ಮೇಲೆ ಅಡ್ರೆಸ್ ಬಾರ್‌ನ ಬೀಗದ ಗುರುತು ಮುಟ್ಟಿ Microphone Allow ಮಾಡಿ. ಅಲ್ಲಿವರೆಗೆ ಟೈಪ್ ಮಾಡಬಹುದು.',
  b_unsupported: 'ಈ ಬ್ರೌಸರ್ ನೇರವಾಗಿ ಕೇಳಲ್ಲ. ರೆಕಾರ್ಡ್ ಮಾಡಿ ಕಳಿಸ್ತೀವಿ, ಅಥವಾ ಟೈಪ್ ಮಾಡಿ.',
  b_in_app: 'ಇದು ಬೇರೆ ಆ್ಯಪ್ ಒಳಗಿನ ಬ್ರೌಸರ್. Chromeನಲ್ಲಿ ತೆರೆಯಿರಿ, ಆಗ ಮೈಕ್ ಕೆಲಸ ಮಾಡುತ್ತೆ.', b_copy_link: 'ಲಿಂಕ್ ಕಾಪಿ',
  b_offline: 'ಇಂಟರ್ನೆಟ್ ಇಲ್ಲ. Check-in ಕೆಲಸ ಮಾಡುತ್ತೆ; AI ಸಹಾಯ ಈಗ ಆಫ್.',
  b_no_speech: 'ಏನೂ ಕೇಳಿಸಲಿಲ್ಲ. ಮೈಕ್ ಮುಟ್ಟಿ ಮತ್ತೆ ಮಾತಾಡಿ.',
  b_no_voice: 'ಈ ಫೋನ್‌ನಲ್ಲಿ ಕನ್ನಡ ಧ್ವನಿ ಇಲ್ಲ. ದೊಡ್ಡ ಅಕ್ಷರದಲ್ಲಿ ತೋರಿಸ್ತೀವಿ.',
  footer: 'ಇದು ವೈದ್ಯಕೀಯ ಸಾಧನ ಅಲ್ಲ. ತುರ್ತು ಸಮಯದಲ್ಲಿ 108 / 112ಗೆ ಫೋನ್ ಮಾಡಿ.',
  err_generic: 'ಏನೋ ತಪ್ಪಾಯ್ತು. ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.', loading: 'ತೆರೆಯುತ್ತಿದೆ…',
  onb_title: 'ನಮಸ್ಕಾರ! ನಾನು Nabz.',
  onb_sub: 'ದಿನಾ ನಿಮ್ಮ BP, ಶುಗರ್ ಕೇಳಿ ಬರೆದಿಡ್ತೀನಿ. ಮನೆಯವರಿಗೆ, ಡಾಕ್ಟರ್‌ಗೆ ತಿಳಿಸೋಕೆ ಸಹಾಯ ಮಾಡ್ತೀನಿ.',
  onb_start: 'ಶುರು ಮಾಡೋಣ', onb_done_title: 'ಎಲ್ಲಾ ಬರೆದುಕೊಂಡೆ!', onb_done_sub: 'ಇನ್ಮೇಲೆ ದಿನಾ ಒಂದು ನಿಮಿಷ ಮಾತಾಡಿದ್ರೆ ಸಾಕು.',
  chip_no: '{label} ಇಲ್ಲ', step_of: '{total}ರಲ್ಲಿ {n}', demo_badge: 'Demo', stop_demo: 'Demo ನಿಲ್ಲಿಸಿ',
  choose_lang: 'ನಿಮ್ಮ ಭಾಷೆ ಆರಿಸಿ',
  family_note: 'ಮೆಸೇಜ್ ನೀವೇ ಕಳಿಸ್ತೀರಿ. Nabz ತಾನಾಗಿ ಏನೂ ಕಳಿಸಲ್ಲ.',
  privacy: 'ಎಲ್ಲವೂ ನಿಮ್ಮ ಫೋನ್‌ನಲ್ಲೇ ಇರುತ್ತೆ.',
};

const mr: Ui = {
  hello_f: 'नमस्कार आजी!', hello_m: 'नमस्कार आजोबा!', hello_x: 'नमस्कार!',
  home_cta: 'आजचं check-in', home_cta_sub: 'फक्त एक मिनिट', home_done: 'आजचं नोंदवलं', home_redo: 'पुन्हा सांगायचं?',
  streak: 'सलग {n} दिवस', streak_zero: 'आजपासून सुरू करूया',
  week_title: 'मागचे 7 दिवस', tile_bp: 'BP', tile_sugar: 'शुगर', tile_missing: 'नोंद नाही', today: 'आज',
  show_doctor: 'डॉक्टरांना दाखवा', tell_family: 'घरच्यांना सांगा', settings: 'सेटिंग्ज', demo: 'Demo',
  q_bp: 'आज BP किती?', q_sugar: 'शुगर किती?', q_med: '{med} घेतली का?',
  q_meds_all: 'आज सगळ्या गोळ्या घेतल्या का?', q_symptoms: 'आज काही त्रास होतोय का?',
  q_onb_conditions: 'तुम्हाला काय काय आहे? BP, शुगर…', q_onb_meds: 'कोणत्या गोळ्या घेता?',
  q_onb_family: 'कोणाला कळवायचं? WhatsApp नंबर', q_onb_age_sex: 'तुमचं वय किती?',
  hint_bp: 'उदा: 140 by 90', hint_sugar: 'उदा: शुगर 180, जेवणाआधी',
  hint_symptoms: 'चक्कर, छातीत दुखणं, पाय बधिर…', hint_onb_meds: 'उदा: Amlong, Glycomet',
  hint_onb_family: 'मुलाचं / मुलीचं नाव आणि नंबर',
  tap_to_speak: 'स्पर्श करून बोला', listening: 'ऐकतेय…', recording: 'रेकॉर्ड करतेय…', done_speaking: 'बोलून झालं', heard: 'तुम्ही सांगितलं',
  yes: 'हो', no: 'नाही', dont_know: 'माहीत नाही', type: 'टाइप करा', send: 'पाठवा', type_placeholder: 'इथे लिहा',
  skip_family: 'आत्ता नको', done: 'झालं', name_label: 'नाव', phone_label: 'WhatsApp नंबर', phone_10: 'पूर्ण 10 अंकी नंबर लिहा', age_label: 'वय',
  didnt_catch: 'माफ करा, नीट ऐकू आलं नाही. पुन्हा एकदा सांगा.', is_that_right: 'बरोबर ना?',
  say_yes_no: 'हो किंवा नाही म्हणा, किंवा खालचं बटण दाबा.',
  rb_sugar: 'शुगर {n}', rb_above: '{n} पेक्षा जास्त', rb_below: '{n} पेक्षा कमी', kind_fasting: 'जेवणाआधी', kind_post_meal: 'जेवणानंतर',
  rb_meds_all_taken: 'सगळ्या गोळ्या घेतल्या', rb_meds_all_missed: 'गोळ्या घेतल्या नाहीत',
  rb_med_taken: '{med}: घेतली', rb_med_missed: '{med}: घेतली नाही',
  rb_symptoms_none: 'काही त्रास सांगितला नाही', rb_present: '{list} आहे', rb_denied: '{list} नाही',
  rb_conditions_none: 'काही नाही', rb_med_list_none: 'कोणतीही गोळी नाही', rb_age: '{n} वर्षं',
  sex_female: 'स्त्री', sex_male: 'पुरुष', sex_other: 'इतर',
  cond_hypertension: 'BP', cond_diabetes: 'शुगर', cond_heart_disease: 'हृदयविकार', cond_kidney_disease: 'किडनीचा आजार',
  cond_thyroid: 'थायरॉईड', cond_asthma_copd: 'दमा', cond_stroke_history: 'आधी स्ट्रोक', cond_high_cholesterol: 'कोलेस्टेरॉल',
  cond_none: 'यापैकी काही नाही',
  v_em_title: 'आत्ताच 108 ला फोन करा', v_em_body: 'यासाठी आत्ताच मदत हवी. एकटे राहू नका.', v_em_call: '108 ला फोन',
  v_tell: '{name} ला सांगा', v_tell_family: 'घरच्यांना सांगा',
  v_ck_title: 'आजच डॉक्टरांना फोन करा', v_ck_body: 'आजच तुमच्या डॉक्टरांशी बोला, ही नोंद दाखवा.',
  v_mm_title: '3 दिवस गोळ्या चुकल्या', v_mm_body: 'घरच्यांना एक मेसेज पाठवूया.',
  v_lg_title: 'नोंदवलं. उद्या भेटू.', v_lg_body: 'आजची नोंद तुमच्या फोनमध्येच आहे.',
  hypo_title: 'शुगर कमी असेल तर आत्ता:',
  hypo_aid: '3 चमचे साखर किंवा ग्लुकोज खा. 15 मिनिटांनी पुन्हा शुगर तपासा.',
  meds_note: 'गोळ्या बदलण्याआधी डॉक्टरांना विचारा.',
  why: 'तुम्ही सांगितलं', back_home: 'होमवर जा',
  share_title: 'डॉक्टरांना दाखवा', share_body: 'डॉक्टरांनी हा QR स्कॅन करावा. 30 दिवसांची नोंद इंग्रजीत दिसेल.',
  share_copy: 'लिंक कॉपी करा', share_send: 'लिंक पाठवा', share_open: 'डॉक्टरांचे पान उघडा', demo_start: 'डेमो सुरू करा (आवाजासह)', copied: 'कॉपी झालं',
  share_empty: 'अजून नोंद नाही. आधी एक check-in करा.', share_qr_too_long: 'QR खूप मोठा आहे; लिंक पाठवा.',
  set_title: 'सेटिंग्ज', set_lang: 'भाषा', set_reonboard: 'पुन्हा सुरुवातीपासून सेट करा', set_clear: 'सगळ्या नोंदी पुसा',
  set_clear_q: 'या फोनमधल्या सगळ्या नोंदी जातील. पुसायच्या?', set_clear_yes: 'हो, पुसा', cancel: 'नको', cleared: 'पुसलं',
  b_mic_denied: 'माइकला परवानगी नाही',
  b_mic_denied_help: 'वर पत्त्याच्या पट्टीतल्या कुलपाच्या चिन्हाला स्पर्श करून Microphone Allow करा. तोपर्यंत टाइप करू शकता.',
  b_unsupported: 'हा ब्राउझर थेट ऐकू शकत नाही. रेकॉर्ड करून पाठवू, किंवा टाइप करा.',
  b_in_app: 'हा दुसऱ्या ॲपमधला ब्राउझर आहे. Chrome मध्ये उघडा, मग माइक चालेल.', b_copy_link: 'लिंक कॉपी',
  b_offline: 'इंटरनेट नाही. Check-in चालेल; AI मदत आत्ता बंद आहे.',
  b_no_speech: 'काहीच ऐकू आलं नाही. माइकला स्पर्श करून पुन्हा बोला.',
  b_no_voice: 'या फोनमध्ये मराठी आवाज नाही. मोठ्या अक्षरात दाखवतेय.',
  footer: 'हे वैद्यकीय उपकरण नाही. आणीबाणीत 108 / 112 ला फोन करा.',
  err_generic: 'काहीतरी चुकलं. पुन्हा प्रयत्न करा.', loading: 'उघडतंय…',
  onb_title: 'नमस्कार! मी Nabz.',
  onb_sub: 'रोज तुमचा BP आणि शुगर विचारून नोंदवेन. घरच्यांना आणि डॉक्टरांना कळवायला मदत करेन.',
  onb_start: 'सुरू करूया', onb_done_title: 'सगळं नोंदवलं!', onb_done_sub: 'आता रोज फक्त एक मिनिट बोललं की पुरे.',
  chip_no: '{label} नाही', step_of: '{total} पैकी {n}', demo_badge: 'Demo', stop_demo: 'Demo थांबवा',
  choose_lang: 'तुमची भाषा निवडा',
  family_note: 'मेसेज तुम्हीच पाठवाल. Nabz आपणहून काहीही पाठवत नाही.',
  privacy: 'सगळं फक्त तुमच्या फोनमध्ये राहतं.',
};

export const UI: Record<Lang, Ui> = { ta, hi, en, bn, te, kn, mr };

export const VOICE_LINES: Record<Lang, Record<VoiceKey, string>> = {
  ta: {
    welcome: 'வணக்கம்! நான் Nabz. தினமும் உங்க BP, சுகர் பத்தி கேட்டு குறிச்சு வைப்பேன். முதல்ல உங்களைப் பத்தி கொஞ்சம் சொல்லுங்க.',
    ask_conditions: 'உங்களுக்கு சுகர் இருக்கா, BP இருக்கா? வேற ஏதாவது இருந்தாலும் சொல்லுங்க.',
    ask_meds_list: 'தினமும் என்ன மாத்திரை சாப்பிடுறீங்க? மாத்திரை பேரைச் சொல்லுங்க, Amlong, Glycomet மாதிரி.',
    ask_family: 'ஏதாவது ஆச்சுன்னா யாருக்கு சொல்லணும்? அவங்க பேரும் WhatsApp நம்பரும் சொல்லுங்க.',
    ask_age_sex: 'உங்களுக்கு எத்தனை வயசு ஆகுது?',
    onb_done: 'ரொம்ப சந்தோஷம்! எல்லாம் குறிச்சுக்கிட்டேன். இனிமே தினமும் ஒரு நிமிஷம் பேசுனா போதும்.',
    greet_f: 'வணக்கம் பாட்டி! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க.',
    greet_m: 'வணக்கம் தாத்தா! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க.',
    greet_x: 'வணக்கம்! இன்னைக்கு BP பார்த்தீங்களா? நம்பர் சொல்லுங்க.',
    ask_sugar: 'சுகர் எவ்வளவு இருந்துச்சு? சாப்பாட்டுக்கு முன்னாடியா, அப்புறமா?',
    ask_med_bp: 'BP மாத்திரை போட்டாச்சா?',
    ask_med_sugar: 'சுகர் மாத்திரை போட்டாச்சா?',
    ask_meds_all: 'இன்னைக்கு மாத்திரை எல்லாம் போட்டாச்சா?',
    ask_symptoms: 'இன்னைக்கு ஏதாவது கஷ்டம் இருக்கா? தலை சுத்தல், நெஞ்சு வலி, எதுவானாலும் சொல்லுங்க.',
    didnt_catch: 'மன்னிச்சுக்கோங்க, சரியா கேக்கல. இன்னொரு தடவை சொல்லுங்க.',
    say_yes_no: 'ஆமா-ன்னோ இல்ல-ன்னோ சொல்லுங்க. இல்லன்னா கீழ இருக்குற பட்டனை தொடுங்க.',
    verdict_emergency: 'இது உடனே கவனிக்க வேண்டியது. இப்பவே 108-க்கு கூப்பிடுங்க. குடும்பத்துக்கு message தயாரா இருக்கு.',
    verdict_check: 'இன்னைக்கே உங்க டாக்டரை கூப்பிட்டு பேசுங்க. குடும்பத்துக்கும் சொல்லிடலாம்.',
    verdict_missed: 'மூணு நாளா மாத்திரை விட்டுப்போச்சு. குடும்பத்துக்கு ஒரு message அனுப்புவோம்.',
    verdict_logged: 'குறிச்சுக்கிட்டேன். நாளைக்கு பார்ப்போம்!',
    hypo_aid: 'சுகர் குறைவா இருக்கு. இப்பவே மூணு ஸ்பூன் சர்க்கரை இல்லன்னா குளுக்கோஸ் சாப்பிடுங்க. பதினஞ்சு நிமிஷம் கழிச்சு மறுபடி பாருங்க.',
    meds_note: 'மாத்திரை மாத்துறதுக்கு முன்னாடி டாக்டர்கிட்ட கேளுங்க.',
  },
  hi: {
    welcome: 'नमस्ते! मैं Nabz हूँ। रोज़ आपका BP और शुगर पूछकर लिख लूँगी। पहले अपने बारे में थोड़ा बताइए।',
    ask_conditions: 'आपको शुगर है, BP है? कुछ और भी हो तो बताइए।',
    ask_meds_list: 'रोज़ कौन-सी दवाइयाँ लेते हैं? दवाई का नाम बोलिए, जैसे Amlong, Glycomet।',
    ask_family: 'कुछ हो जाए तो किसे बताना है? उनका नाम और WhatsApp नंबर बोलिए।',
    ask_age_sex: 'आपकी उम्र कितनी है?',
    onb_done: 'बहुत बढ़िया! सब लिख लिया। अब रोज़ बस एक मिनट बात कर लीजिए।',
    greet_f: 'नमस्ते अम्मा जी! आज BP नापा? नंबर बताइए।',
    greet_m: 'नमस्ते बाबूजी! आज BP नापा? नंबर बताइए।',
    greet_x: 'नमस्ते जी! आज BP नापा? नंबर बताइए।',
    ask_sugar: 'शुगर कितनी आई? खाने से पहले नापी या खाने के बाद?',
    ask_med_bp: 'BP की गोली ले ली?',
    ask_med_sugar: 'शुगर की गोली ले ली?',
    ask_meds_all: 'आज सारी दवाइयाँ ले लीं?',
    ask_symptoms: 'आज कोई तकलीफ़ है? चक्कर, सीने में दर्द, जो भी हो, बताइए।',
    didnt_catch: 'माफ़ कीजिए, साफ़ सुनाई नहीं दिया। एक बार फिर बोलिए।',
    say_yes_no: 'हाँ या नहीं बोलिए, या नीचे बटन दबा दीजिए।',
    verdict_emergency: 'यह तुरंत देखने वाली बात है। अभी 108 पर फ़ोन कीजिए। परिवार के लिए मैसेज तैयार है।',
    verdict_check: 'आज ही अपने डॉक्टर को फ़ोन करके बात कीजिए। परिवार को भी बता दीजिए।',
    verdict_missed: 'तीन दिन से दवाई छूट रही है। परिवार को एक मैसेज भेज देते हैं।',
    verdict_logged: 'लिख लिया। कल फिर मिलते हैं!',
    hypo_aid: 'शुगर कम है। अभी तीन चम्मच चीनी या ग्लूकोज़ खाइए। पंद्रह मिनट बाद फिर से जाँचिए।',
    meds_note: 'दवाई बदलने से पहले डॉक्टर से पूछिए।',
  },
  en: {
    welcome: "Namaste! I'm Nabz. Every day I'll ask about your BP and sugar, and note it down for you. First, tell me a little about yourself.",
    ask_conditions: 'Do you have sugar? BP? Tell me anything else you have too.',
    ask_meds_list: 'Which tablets do you take every day? Just say the names, like Amlong or Glycomet.',
    ask_family: 'If something happens, who should we tell? Say their name and WhatsApp number.',
    ask_age_sex: 'And how old are you?',
    onb_done: "Lovely. I've noted everything. From now on, just one minute a day.",
    greet_f: 'Hello! Did you check your BP today? Tell me the number.',
    greet_m: 'Hello! Did you check your BP today? Tell me the number.',
    greet_x: 'Hello! Did you check your BP today? Tell me the number.',
    ask_sugar: 'And your sugar? Was it before food, or after food?',
    ask_med_bp: 'Did you take your BP tablet?',
    ask_med_sugar: 'Did you take your sugar tablet?',
    ask_meds_all: 'Did you take all your tablets today?',
    ask_symptoms: 'Any trouble today? Dizziness, chest pain, anything at all, just tell me.',
    didnt_catch: "Sorry, I didn't catch that. Please say it once more.",
    say_yes_no: 'Please say yes or no, or tap a button below.',
    verdict_emergency: 'This needs attention right now. Please call 108 now. A message for your family is ready.',
    verdict_check: 'Please call your doctor today and talk to them. Let your family know too.',
    verdict_missed: "Your tablets were missed for three days. Let's send your family a message.",
    verdict_logged: 'Noted. See you tomorrow!',
    hypo_aid: 'Your sugar is low. Eat 3 spoons of sugar or glucose now, and check again in 15 minutes.',
    meds_note: 'Ask your doctor before changing medicines.',
  },
  bn: {
    welcome: 'নমস্কার! আমি Nabz। রোজ আপনার BP আর সুগার জিজ্ঞেস করে লিখে রাখব। আগে আপনার সম্পর্কে একটু বলুন।',
    ask_conditions: 'আপনার কি সুগার আছে, BP আছে? আর কিছু থাকলে সেটাও বলুন।',
    ask_meds_list: 'রোজ কোন কোন ওষুধ খান? ওষুধের নাম বলুন, যেমন Amlong, Glycomet।',
    ask_family: 'কিছু হলে কাকে জানাতে হবে? তাঁর নাম আর WhatsApp নম্বর বলুন।',
    ask_age_sex: 'আপনার বয়স কত হল?',
    onb_done: 'খুব ভালো! সব লিখে নিলাম। এখন থেকে রোজ এক মিনিট কথা বললেই হবে।',
    greet_f: 'নমস্কার দিদা! আজ BP মেপেছেন? নম্বরটা বলুন।',
    greet_m: 'নমস্কার দাদু! আজ BP মেপেছেন? নম্বরটা বলুন।',
    greet_x: 'নমস্কার! আজ BP মেপেছেন? নম্বরটা বলুন।',
    ask_sugar: 'সুগার কত এল? খাওয়ার আগে মেপেছেন, না পরে?',
    ask_med_bp: 'BP-র ওষুধ খেয়েছেন?',
    ask_med_sugar: 'সুগারের ওষুধ খেয়েছেন?',
    ask_meds_all: 'আজ সব ওষুধ খেয়েছেন?',
    ask_symptoms: 'আজ কোনো কষ্ট হচ্ছে? মাথা ঘোরা, বুকে ব্যথা, যা-ই হোক, বলুন।',
    didnt_catch: 'মাফ করবেন, স্পষ্ট শুনতে পাইনি। আরেকবার বলুন।',
    say_yes_no: 'হ্যাঁ বা না বলুন, অথবা নিচের বোতাম ছুঁয়ে দিন।',
    verdict_emergency: 'এটা এখনই দেখা দরকার। এখনই 108-এ ফোন করুন। পরিবারের জন্য মেসেজ তৈরি আছে।',
    verdict_check: 'আজই আপনার ডাক্তারকে ফোন করে কথা বলুন। পরিবারকেও জানিয়ে দিন।',
    verdict_missed: 'তিন দিন ধরে ওষুধ বাদ পড়ছে। পরিবারকে একটা মেসেজ পাঠাই।',
    verdict_logged: 'লিখে রাখলাম। কাল আবার কথা হবে!',
    hypo_aid: 'সুগার কম। এখনই তিন চামচ চিনি বা গ্লুকোজ খান। পনেরো মিনিট পরে আবার দেখুন।',
    meds_note: 'ওষুধ বদলানোর আগে ডাক্তারকে জিজ্ঞেস করুন।',
  },
  te: {
    welcome: 'నమస్కారం! నేను Nabz. రోజూ మీ BP, షుగర్ గురించి అడిగి నమోదు చేస్తాను. ముందు మీ గురించి కొంచెం చెప్పండి.',
    ask_conditions: 'మీకు షుగర్ ఉందా, BP ఉందా? ఇంకేమైనా ఉంటే అది కూడా చెప్పండి.',
    ask_meds_list: 'రోజూ ఏ మాత్రలు వేసుకుంటారు? పేర్లు చెప్పండి, Amlong, Glycomet లాగా.',
    ask_family: 'ఏదైనా అయితే ఎవరికి చెప్పాలి? వాళ్ళ పేరు, WhatsApp నంబర్ చెప్పండి.',
    ask_age_sex: 'మీ వయసు ఎంత?',
    onb_done: 'చాలా సంతోషం! అన్నీ నమోదు చేశాను. ఇకపై రోజూ ఒక్క నిమిషం మాట్లాడితే చాలు.',
    greet_f: 'నమస్కారం అమ్మమ్మా! ఈరోజు BP చూసుకున్నారా? నంబర్ చెప్పండి.',
    greet_m: 'నమస్కారం తాతయ్యా! ఈరోజు BP చూసుకున్నారా? నంబర్ చెప్పండి.',
    greet_x: 'నమస్కారం! ఈరోజు BP చూసుకున్నారా? నంబర్ చెప్పండి.',
    ask_sugar: 'షుగర్ ఎంత వచ్చింది? తినక ముందా, తిన్న తర్వాతా?',
    ask_med_bp: 'BP మాత్ర వేసుకున్నారా?',
    ask_med_sugar: 'షుగర్ మాత్ర వేసుకున్నారా?',
    ask_meds_all: 'ఈరోజు మాత్రలన్నీ వేసుకున్నారా?',
    ask_symptoms: 'ఈరోజు ఏమైనా ఇబ్బంది ఉందా? తల తిరగడం, ఛాతీ నొప్పి, ఏదైనా సరే చెప్పండి.',
    didnt_catch: 'క్షమించండి, సరిగ్గా వినపడలేదు. ఇంకోసారి చెప్పండి.',
    say_yes_no: 'అవును లేదా లేదు అని చెప్పండి, లేదా కింద బటన్ నొక్కండి.',
    verdict_emergency: 'ఇది వెంటనే చూడాల్సిన విషయం. ఇప్పుడే 108కి ఫోన్ చేయండి. కుటుంబానికి మెసేజ్ సిద్ధంగా ఉంది.',
    verdict_check: 'ఈరోజే మీ డాక్టర్‌కి ఫోన్ చేసి మాట్లాడండి. కుటుంబానికి కూడా చెప్పండి.',
    verdict_missed: 'మూడు రోజులుగా మాత్రలు తప్పాయి. కుటుంబానికి ఒక మెసేజ్ పంపుదాం.',
    verdict_logged: 'నమోదు చేశాను. రేపు కలుద్దాం!',
    hypo_aid: 'షుగర్ తక్కువగా ఉంది. ఇప్పుడే మూడు చెంచాల చక్కెర లేదా గ్లూకోజ్ తినండి. పదిహేను నిమిషాల తర్వాత మళ్ళీ చూడండి.',
    meds_note: 'మాత్రలు మార్చే ముందు డాక్టర్‌ని అడగండి.',
  },
  kn: {
    welcome: 'ನಮಸ್ಕಾರ! ನಾನು Nabz. ದಿನಾ ನಿಮ್ಮ BP, ಶುಗರ್ ಬಗ್ಗೆ ಕೇಳಿ ಬರೆದಿಡ್ತೀನಿ. ಮೊದಲು ನಿಮ್ಮ ಬಗ್ಗೆ ಸ್ವಲ್ಪ ಹೇಳಿ.',
    ask_conditions: 'ನಿಮಗೆ ಶುಗರ್ ಇದೆಯಾ, BP ಇದೆಯಾ? ಬೇರೆ ಏನಾದ್ರೂ ಇದ್ರೆ ಅದನ್ನೂ ಹೇಳಿ.',
    ask_meds_list: 'ದಿನಾ ಯಾವ ಮಾತ್ರೆ ತಗೋತೀರಿ? ಹೆಸರು ಹೇಳಿ, Amlong, Glycomet ಹಾಗೆ.',
    ask_family: 'ಏನಾದ್ರೂ ಆದ್ರೆ ಯಾರಿಗೆ ಹೇಳಬೇಕು? ಅವರ ಹೆಸರು, WhatsApp ನಂಬರ್ ಹೇಳಿ.',
    ask_age_sex: 'ನಿಮಗೆ ಎಷ್ಟು ವಯಸ್ಸು?',
    onb_done: 'ತುಂಬಾ ಖುಷಿ! ಎಲ್ಲಾ ಬರೆದುಕೊಂಡೆ. ಇನ್ಮೇಲೆ ದಿನಾ ಒಂದು ನಿಮಿಷ ಮಾತಾಡಿದ್ರೆ ಸಾಕು.',
    greet_f: 'ನಮಸ್ಕಾರ ಅಜ್ಜಿ! ಇವತ್ತು BP ನೋಡ್ಕೊಂಡ್ರಾ? ನಂಬರ್ ಹೇಳಿ.',
    greet_m: 'ನಮಸ್ಕಾರ ಅಜ್ಜ! ಇವತ್ತು BP ನೋಡ್ಕೊಂಡ್ರಾ? ನಂಬರ್ ಹೇಳಿ.',
    greet_x: 'ನಮಸ್ಕಾರ! ಇವತ್ತು BP ನೋಡ್ಕೊಂಡ್ರಾ? ನಂಬರ್ ಹೇಳಿ.',
    ask_sugar: 'ಶುಗರ್ ಎಷ್ಟು ಬಂತು? ಊಟದ ಮುಂಚೆನಾ, ನಂತರನಾ?',
    ask_med_bp: 'BP ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?',
    ask_med_sugar: 'ಶುಗರ್ ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?',
    ask_meds_all: 'ಇವತ್ತು ಎಲ್ಲಾ ಮಾತ್ರೆ ತಗೊಂಡ್ರಾ?',
    ask_symptoms: 'ಇವತ್ತು ಏನಾದ್ರೂ ತೊಂದರೆ ಇದೆಯಾ? ತಲೆ ಸುತ್ತು, ಎದೆ ನೋವು, ಏನೇ ಇದ್ರೂ ಹೇಳಿ.',
    didnt_catch: 'ಕ್ಷಮಿಸಿ, ಸರಿಯಾಗಿ ಕೇಳಿಸಲಿಲ್ಲ. ಇನ್ನೊಂದ್ಸಲ ಹೇಳಿ.',
    say_yes_no: 'ಹೌದು ಅಥವಾ ಇಲ್ಲ ಅಂತ ಹೇಳಿ, ಇಲ್ಲಾಂದ್ರೆ ಕೆಳಗಿನ ಬಟನ್ ಒತ್ತಿ.',
    verdict_emergency: 'ಇದನ್ನ ಈಗಲೇ ನೋಡಬೇಕು. ಈಗಲೇ 108ಗೆ ಫೋನ್ ಮಾಡಿ. ಮನೆಯವರಿಗೆ ಮೆಸೇಜ್ ರೆಡಿ ಇದೆ.',
    verdict_check: 'ಇವತ್ತೇ ನಿಮ್ಮ ಡಾಕ್ಟರ್‌ಗೆ ಫೋನ್ ಮಾಡಿ ಮಾತಾಡಿ. ಮನೆಯವರಿಗೂ ಹೇಳಿ.',
    verdict_missed: 'ಮೂರು ದಿನದಿಂದ ಮಾತ್ರೆ ತಪ್ಪಿದೆ. ಮನೆಯವರಿಗೆ ಒಂದು ಮೆಸೇಜ್ ಕಳಿಸೋಣ.',
    verdict_logged: 'ಬರೆದುಕೊಂಡೆ. ನಾಳೆ ಸಿಗೋಣ!',
    hypo_aid: 'ಶುಗರ್ ಕಡಿಮೆ ಇದೆ. ಈಗಲೇ ಮೂರು ಚಮಚ ಸಕ್ಕರೆ ಅಥವಾ ಗ್ಲೂಕೋಸ್ ತಿನ್ನಿ. ಹದಿನೈದು ನಿಮಿಷ ಆದ ಮೇಲೆ ಮತ್ತೆ ನೋಡಿ.',
    meds_note: 'ಮಾತ್ರೆ ಬದಲಿಸೋ ಮುಂಚೆ ಡಾಕ್ಟರ್‌ನ ಕೇಳಿ.',
  },
  mr: {
    welcome: 'नमस्कार! मी Nabz. रोज तुमचा BP आणि शुगर विचारून नोंदवून ठेवेन. आधी तुमच्याबद्दल थोडं सांगा.',
    ask_conditions: 'तुम्हाला शुगर आहे का, BP आहे का? अजून काही असेल तर तेही सांगा.',
    ask_meds_list: 'रोज कोणत्या गोळ्या घेता? नावं सांगा, जसं Amlong, Glycomet.',
    ask_family: 'काही झालं तर कोणाला कळवायचं? त्यांचं नाव आणि WhatsApp नंबर सांगा.',
    ask_age_sex: 'तुमचं वय किती?',
    onb_done: 'छान! सगळं नोंदवलं. आता रोज फक्त एक मिनिट बोललं की पुरे.',
    greet_f: 'नमस्कार आजी! आज BP तपासला का? नंबर सांगा.',
    greet_m: 'नमस्कार आजोबा! आज BP तपासला का? नंबर सांगा.',
    greet_x: 'नमस्कार! आज BP तपासला का? नंबर सांगा.',
    ask_sugar: 'शुगर किती आली? जेवणाआधी तपासली की नंतर?',
    ask_med_bp: 'BP ची गोळी घेतली का?',
    ask_med_sugar: 'शुगरची गोळी घेतली का?',
    ask_meds_all: 'आज सगळ्या गोळ्या घेतल्या का?',
    ask_symptoms: 'आज काही त्रास होतोय का? चक्कर, छातीत दुखणं, काहीही असेल तर सांगा.',
    didnt_catch: 'माफ करा, नीट ऐकू आलं नाही. पुन्हा एकदा सांगा.',
    say_yes_no: 'हो किंवा नाही म्हणा, किंवा खालचं बटण दाबा.',
    verdict_emergency: 'हे लगेच बघायला हवं. आत्ताच 108 ला फोन करा. घरच्यांसाठी मेसेज तयार आहे.',
    verdict_check: 'आजच तुमच्या डॉक्टरांना फोन करून बोला. घरच्यांनाही कळवा.',
    verdict_missed: 'तीन दिवस गोळ्या चुकल्या. घरच्यांना एक मेसेज पाठवूया.',
    verdict_logged: 'नोंदवलं. उद्या भेटू!',
    hypo_aid: 'शुगर कमी आहे. आत्ताच तीन चमचे साखर किंवा ग्लुकोज खा. पंधरा मिनिटांनी पुन्हा तपासा.',
    meds_note: 'गोळ्या बदलण्याआधी डॉक्टरांना विचारा.',
  },
};

// ---------- demo scripts (?demo=ta|hi|en|ta-red), fed word by word through the same path as the mic ----------
export const DEMO_IDS = ['ta', 'hi', 'en', 'ta-red'] as const;
export type DemoId = (typeof DEMO_IDS)[number];
export interface DemoScript {
  lang: Lang;
  bp: string;
  sugar: string;
  med: string[];       // answers to the per-medicine questions, in profile.meds order
  meds_all: string;
  symptoms: string;
  yes: string;
  no: string;
}
export const DEMO: Record<DemoId, DemoScript> = {
  // Meenakshi Paati, Madurai: BP 180/90 with no red-flag symptom -> CHECK TODAY.
  ta: {
    lang: 'ta',
    bp: 'BP நூத்தி எண்பது by தொண்ணூறு',
    sugar: 'சுகர் இருநூத்தி பத்து, சாப்பாட்டுக்கு முன்னாடி',
    med: ['ஆமா, காலையிலேயே போட்டாச்சு', 'இல்ல, மறந்துட்டேன்', 'ஆமா'],
    meds_all: 'ஆமா, எல்லாம் போட்டாச்சு',
    symptoms: 'தலை வலி இல்ல, ஆனா கொஞ்சம் தலை சுத்துது',
    yes: 'ஆமா', no: 'இல்ல',
  },
  // Ramesh ji, 66, Lucknow: "upar 150 neeche 90", post-meal 210, tired -> LOGGED.
  hi: {
    lang: 'hi',
    bp: 'ऊपर एक सौ पचास नीचे नब्बे',
    sugar: 'शुगर खाने के बाद दो सौ दस',
    med: ['हाँ ले ली', 'हाँ सुबह ही ले ली', 'हाँ'],
    meds_all: 'हाँ सब ले लीं',
    symptoms: 'सर दर्द नहीं है, बस थोड़ी थकान है',
    yes: 'हाँ', no: 'नहीं',
  },
  en: {
    lang: 'en',
    bp: 'one fifty two by ninety four',
    sugar: 'fasting sugar one sixty eight',
    med: ['yes I took it', 'yes after breakfast', 'yes'],
    meds_all: 'yes all of them',
    symptoms: 'no chest pain, but my feet feel a bit numb',
    yes: 'yes', no: 'no',
  },
  // The red path: BP 190/120 plus stroke signs -> EMERGENCY, full-screen 108.
  'ta-red': {
    lang: 'ta',
    bp: 'BP நூத்தி தொண்ணூறு by நூத்தி இருபது, வலது கை கால் தூக்க முடியல, வாய் ஒரு பக்கமா கோணுது, பேச்சு குழறுது', // signs said with the BP: 108 in ~25 s
    sugar: 'சுகர் நூத்தி எண்பது, சாப்பாட்டுக்கு முன்னாடி',
    med: ['ஆமா போட்டாச்சு', 'ஆமா', 'ஆமா'],
    meds_all: 'ஆமா போட்டாச்சு',
    symptoms: 'வலது கை கால் தூக்க முடியல, வாய் ஒரு பக்கமா கோணுது, பேச்சு குழறுது',
    yes: 'ஆமா', no: 'இல்ல',
  },
};

// ---------- helpers ----------
export function fmt(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

export const t = (lang: Lang): Ui => UI[lang] ?? UI.en;

/** Honorific bucket for the greeting: 'f' (Paati / Amma ji), 'm' (Thaatha / Babuji), 'x' (neutral). */
export function honorific(p: Profile): 'f' | 'm' | 'x' {
  return p.sex === 'female' ? 'f' : p.sex === 'male' ? 'm' : 'x';
}

/** A medicine as the patient said it, capitalised ("amlong 5" -> "Amlong 5"). */
export function medName(m: Med): string {
  const s = m.raw.trim() || m.generic || '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function conditionLabel(c: Condition, lang: Lang): string {
  return t(lang)[`cond_${c}` as UiKey];
}

export function sexLabel(s: Sex, lang: Lang): string {
  return t(lang)[`sex_${s}` as UiKey];
}

/** Patient-facing symptom label: native chip label from the lexicon, else its English label, else the id. */
export function symptomLabel(id: string, lang: Lang): { native: string; en: string } {
  const def = SYMPTOMS.find((s) => s.id === id);
  const en = def?.en ?? id.replace(/_/g, ' ');
  const enCap = en.charAt(0).toUpperCase() + en.slice(1);
  return { native: def?.native?.[lang] ?? enCap, en: enCap };
}

const phoneFmt = (p: string): string => {
  const d = p.replace(/\D/g, '').slice(-10);
  return d.length === 10 ? `${d.slice(0, 5)} ${d.slice(5)}` : p;
};

/** What the patient is asked to confirm, in their language. Spoken as `${text}, ${is_that_right}`. */
export function readbackText(rb: Readback, lang: Lang, p: Profile): string {
  const u = t(lang);
  switch (rb.kind) {
    case 'bp':
      return `BP ${rb.bp.sys} by ${rb.bp.dia}`;
    case 'sugar': {
      const n = rb.sugar.cmp ? fmt(rb.sugar.cmp === 'above' ? u.rb_above : u.rb_below, { n: rb.sugar.mgdl }) : rb.sugar.mgdl;
      const base = fmt(u.rb_sugar, { n });
      const kind = rb.sugar.kind === 'fasting' ? u.kind_fasting : rb.sugar.kind === 'post_meal' ? u.kind_post_meal : '';
      return kind ? `${base}, ${kind}` : base;
    }
    case 'med': {
      const m = p.meds.find((x) => x.id === rb.medId);
      const med = m ? medName(m) : rb.medId;
      return fmt(rb.taken ? u.rb_med_taken : u.rb_med_missed, { med });
    }
    case 'meds_all':
      return rb.taken ? u.rb_meds_all_taken : u.rb_meds_all_missed;
    case 'symptoms': {
      if (!rb.present.length && !rb.denied.length) return u.rb_symptoms_none;
      // What is there, then what is not, the negation after the noun ("தலை வலி இல்ல"): a prefix "नहीं है: X" is heard as negating the item before it.
      const present = rb.present.length ? fmt(u.rb_present, { list: rb.present.map((id) => symptomLabel(id, lang).native).join(', ') }) : '';
      const denied = rb.denied.length ? fmt(u.rb_denied, { list: rb.denied.map((id) => symptomLabel(id, lang).native).join(', ') }) : '';
      return [present, denied].filter(Boolean).join(' · ');
    }
    case 'conditions':
      if (rb.none || !rb.conditions.length) return u.rb_conditions_none;
      return rb.conditions.map((c) => conditionLabel(c, lang)).join(', ');
    case 'med_list':
      if (rb.none || !rb.meds.length) return u.rb_med_list_none;
      return rb.meds.map(medName).join(', ');
    case 'phone':
      return [rb.name, phoneFmt(rb.phone)].filter(Boolean).join(' · ');
    case 'age_sex':
      return [rb.age !== undefined ? fmt(u.rb_age, { n: rb.age }) : '', rb.sex ? sexLabel(rb.sex, lang) : ''].filter(Boolean).join(' · ');
  }
}

/** The "ok?" joiner The voice pipeline renders as a human clip (public/voice/<lang>/join/ok.mp3). */
const CLIP_OK: Partial<Record<Lang, string>> = { ta: 'சரியா?', hi: 'सही है?', en: 'right?' };

/** What is SAID for a read-back. BP and sugar in ta/hi/en use only clip words ("BP 180 by 90, சரியா?"), so the
 *  voice assembles them from pre-rendered human number clips with no API call; the screen shows the full text. */
export function spokenReadback(rbs: Readback[], lang: Lang, p: Profile): string {
  const ok = CLIP_OK[lang];
  // a bound ("above 400") has no clip words, so it goes the full-text way
  if (ok && rbs.length && rbs.every((r) => r.kind === 'bp' || (r.kind === 'sugar' && !r.sugar.cmp))) {
    return `${rbs.map((r) => (r.kind === 'bp' ? `BP ${r.bp.sys} by ${r.bp.dia}` : r.kind === 'sugar' ? `sugar ${r.sugar.mgdl}` : '')).join(', ')}, ${ok}`;
  }
  return `${rbs.map((r) => readbackText(r, lang, p)).join(', ')}, ${t(lang).is_that_right}`;
}

export interface Ask {
  key?: VoiceKey;   // pre-rendered human clip, when the line is fixed
  text: string;     // what is spoken (the clip's text, or dynamic text)
  display: string;  // the short question shown on screen
}

/** The question for a step: which clip to play and what to show. */
export function askLine(step: Step, p: Profile, lang: Lang): Ask {
  const u = t(lang);
  const v = VOICE_LINES[lang];
  const fixed = (key: VoiceKey, display: string): Ask => ({ key, text: v[key], display });
  switch (step.id) {
    case 'onb_lang': return fixed('welcome', u.choose_lang);
    case 'onb_conditions': return fixed('ask_conditions', u.q_onb_conditions);
    case 'onb_meds': return fixed('ask_meds_list', u.q_onb_meds);
    case 'onb_family': return fixed('ask_family', u.q_onb_family);
    case 'onb_age_sex': return fixed('ask_age_sex', u.q_onb_age_sex);
    case 'bp': return fixed(`greet_${honorific(p)}` as VoiceKey, u.q_bp);
    case 'sugar': return fixed('ask_sugar', u.q_sugar);
    case 'symptoms': return fixed('ask_symptoms', u.q_symptoms);
    case 'done': return { text: u.v_lg_title, display: u.v_lg_title };
    case 'meds': {
      if (!step.medId) return fixed('ask_meds_all', u.q_meds_all);
      const m = p.meds.find((x) => x.id === step.medId);
      const display = fmt(u.q_med, { med: m ? medName(m) : step.medId });
      if (m?.forCondition === 'hypertension') return fixed('ask_med_bp', display);
      if (m?.forCondition === 'diabetes') return fixed('ask_med_sugar', display);
      return { text: display, display };
    }
  }
}
