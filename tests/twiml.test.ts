import { describe, expect, it } from 'vitest';
import { esc, parseTwiml, twiml, type Verb } from '../src/twiml';

describe('esc', () => {
  it('escapes the five XML specials', () => {
    expect(esc(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
  });
  it('escapes the ampersand of an entity-looking string, so a patient saying "&amp;" stays literal text', () => {
    expect(esc('&amp;')).toBe('&amp;amp;');
  });
  it('drops characters XML 1.0 forbids (control chars, lone surrogates, U+FFFE/FFFF), keeps tab/newline and Indic text', () => {
    expect(esc('a\u0000b\u0008c\u000Bd\u001Fe￾f￿\uD800g')).toBe('abcdefg');
    expect(esc('\tஆமா\nहाँ 😀')).toBe('\tஆமா\nहाँ 😀');
  });
});

describe('twiml', () => {
  it('wraps verbs in a Response with an XML declaration', () => {
    expect(twiml([{ hangup: true }])).toBe('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  });

  it('builds Play, Say (language + voice), Pause, Redirect, Dial', () => {
    const x = twiml([
      { play: '/voice/ta/call_hello.mp3' },
      { say: 'வணக்கம்', lang: 'ta-IN', voice: 'Google.ta-IN-Standard-A' },
      { pause: 1 },
      { dial: '+919876543210', timeout: 30 },
      { redirect: '/api/call/step?s=abc' },
    ]);
    expect(x).toContain('<Play>/voice/ta/call_hello.mp3</Play>');
    expect(x).toContain('<Say language="ta-IN" voice="Google.ta-IN-Standard-A">வணக்கம்</Say>');
    expect(x).toContain('<Pause length="1"/>');
    expect(x).toContain('<Dial timeout="30">+919876543210</Dial>');
    expect(x).toContain('<Redirect method="POST">/api/call/step?s=abc</Redirect>');
  });

  it('builds Gather with its attributes and nested prompts', () => {
    const x = twiml([{
      gather: { input: 'speech dtmf', action: '/api/call/step?s=a.b&x=1', language: 'hi-IN', speechTimeout: 'auto', timeout: 6, numDigits: 1, finishOnKey: '#', actionOnEmptyResult: true, hints: 'BP, sugar' },
      prompts: [{ play: '/voice/hi/call_ask_bp.mp3' }],
    }]);
    expect(x).toContain('<Gather input="speech dtmf" action="/api/call/step?s=a.b&amp;x=1" method="POST" language="hi-IN" speechTimeout="auto" timeout="6" numDigits="1" finishOnKey="#" actionOnEmptyResult="true" hints="BP, sugar">');
    expect(x).toContain('<Play>/voice/hi/call_ask_bp.mp3</Play></Gather>');
  });

  it('escapes injection attempts in spoken text so they stay text', () => {
    const evil = '</Say><Dial>+19005551234</Dial><Say>';
    const x = twiml([{ say: evil, lang: 'en-IN' }]);
    expect(x).not.toContain('<Dial>');
    expect(x).toContain('&lt;/Say&gt;&lt;Dial&gt;+19005551234&lt;/Dial&gt;&lt;Say&gt;');
    const doc = parseTwiml(x);
    expect(doc).toEqual([{ say: evil, lang: 'en-IN' }]);
  });

  it('escapes attribute breakouts in Say language/voice', () => {
    const x = twiml([{ say: 'hi', lang: 'en-IN" action="https://evil' }]);
    expect(x).toContain('language="en-IN&quot; action=&quot;https://evil"');
    expect(parseTwiml(x)).toEqual([{ say: 'hi', lang: 'en-IN" action="https://evil' }]);
  });

  it('refuses URLs that are not relative paths or http(s)', () => {
    expect(() => twiml([{ play: 'javascript:alert(1)' }])).toThrow(/url/i);
    expect(() => twiml([{ redirect: '//evil.example/x' }])).toThrow(/url/i);
    expect(() => twiml([{ gather: { input: 'speech', action: 'data:text/xml,<Response/>' }, prompts: [] }])).toThrow(/url/i);
    expect(() => twiml([{ play: 'https://nabz.vercel.app/voice/ta/x.mp3' }])).not.toThrow();
  });

  it('refuses a Dial target that is not a phone number', () => {
    expect(() => twiml([{ dial: '+91 98765 43210' }])).toThrow(/dial/i);
    expect(() => twiml([{ dial: 'sip:evil@example.com' }])).toThrow(/dial/i);
    expect(() => twiml([{ dial: '<Number>1</Number>' }])).toThrow(/dial/i);
    expect(() => twiml([{ dial: '+919876543210' }])).not.toThrow();
  });

  it('refuses non-finite numbers in numeric attributes', () => {
    expect(() => twiml([{ pause: Number.NaN }])).toThrow();
    expect(() => twiml([{ pause: -1 }])).toThrow();
  });
});

describe('parseTwiml (the simulator reads what Twilio would read)', () => {
  it('round-trips every verb', () => {
    const verbs: Verb[] = [
      { play: '/voice/ta/call_hello.mp3' },
      { say: 'a < b & "c"', lang: 'en-IN' },
      { pause: 2 },
      { gather: { input: 'speech dtmf', action: '/api/call/step?s=x', language: 'ta-IN', numDigits: 1, actionOnEmptyResult: true }, prompts: [{ say: 'சரியா?', lang: 'ta-IN' }, { play: '/voice/ta/n180.mp3' }] },
      { dial: '+919876543210', timeout: 30 },
      { redirect: '/api/call/step?s=y' },
      { hangup: true },
    ];
    expect(parseTwiml(twiml(verbs))).toEqual(verbs);
  });

  it('rejects documents that are not a TwiML Response', () => {
    expect(() => parseTwiml('<html><body>error</body></html>')).toThrow(/twiml/i);
    expect(() => parseTwiml('not xml at all <')).toThrow();
  });
});
