// Said aloud by the browser's own voices (speechSynthesis), in the app's language: "Get off at the next
// stop: Taksim". The names of stations are Turkish, so in English they are left to a Turkish voice,
// where the device has one.
//
// Only while the page is open and in front: a phone with its screen off says nothing. And a browser
// speaks only after a press on the page: the first thing is to be said in one.
//
// canSpeak() -> whether the browser can
// say(text, names): text as i18n.js t() takes it, its {names} filled from names; what was being said
//   goes on to its end first
// hush(): not another word

import { lang, tp } from './i18n.js';

const synth = window.speechSynthesis ?? null;
const TAGS = { tr: 'tr-TR', en: 'en-US' };

export const canSpeak = () => Boolean(synth && window.SpeechSynthesisUtterance);

const voiceFor = (language) => {
  const voices = synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith(language));
  return voices.find((v) => v.lang.replace('_', '-') === TAGS[language] && v.localService) ?? voices[0] ?? null;
};

// What is said, piece by piece, each in its language: [{ text, language }].
export function spoken(text, names = {}, { language = lang, turkish = true } = {}) {
  const wrapped = Object.fromEntries(Object.entries(names).map(([k, v]) => [k, { name: String(v) }]));
  const out = [];
  for (const part of tp(text, wrapped)) {
    const piece = typeof part === 'string' ? { text: part, language } : { text: part.name, language: turkish ? 'tr' : language };
    if (!/[\p{L}\p{N}]/u.test(piece.text)) continue; // (a period on its own)
    if (out.at(-1)?.language === piece.language) out.at(-1).text += piece.text;
    else out.push(piece);
  }
  return out;
}

export function say(text, names = {}) {
  if (!canSpeak()) return;
  for (const { text: words, language } of spoken(text, names, { turkish: Boolean(voiceFor('tr')) })) {
    const u = new SpeechSynthesisUtterance(words);
    u.lang = TAGS[language];
    const voice = voiceFor(language);
    if (voice) u.voice = voice;
    synth.speak(u);
  }
}

export function hush() {
  synth?.cancel();
}
