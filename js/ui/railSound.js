// No audio until the user enables it. Each dialog owns its motor and cues.
import { lang, t } from './i18n.js';

export function railSound(dialog) {
  const toggle = document.createElement('button');
  toggle.className = 'rv-audio';
  toggle.type = 'button';
  const header = dialog.querySelector('header');
  header.lastChild.before(toggle);
  let audio, gain, motor, voice, enabled = false;
  const speech = window.speechSynthesis;
  const Audio = window.AudioContext ?? window.webkitAudioContext;
  function sync() {
    const horn = dialog.querySelector('.rv-horn');
    if (horn) horn.disabled = !enabled || !audio;
    toggle.textContent = enabled ? t('Sound on') : t('Sound off');
    toggle.setAttribute('aria-pressed', String(enabled));
  }
  function silence() {
    if (voice && speech && (speech.speaking || speech.pending)) speech.cancel();
    voice = null;
    if (audio) audio.close().catch(() => {});
    audio = gain = motor = null;
    enabled = false;
    sync();
  }
  function chime(reverse = false, horn = false) {
    if (!audio || !enabled) return;
    const tones = horn ? [277, 370] : reverse ? [740, 554] : [554, 740];
    for (const [i, hz] of tones.entries()) {
      const start = audio.currentTime + (horn ? 0 : i * 0.16);
      const osc = audio.createOscillator();
      const env = audio.createGain();
      osc.type = horn ? 'triangle' : 'sine';
      osc.frequency.value = hz;
      env.gain.setValueAtTime(0, start);
      env.gain.linearRampToValueAtTime(0.075, start + 0.02);
      if (horn) env.gain.setValueAtTime(0.065, start + 0.32);
      env.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
      osc.connect(env).connect(audio.destination);
      osc.start(start);
      osc.stop(start + 0.45);
    }
  }
  function say(text) {
    if (!enabled || !speech || !window.SpeechSynthesisUtterance) return;
    if (voice) speech.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang === 'tr' ? 'tr-TR' : 'en-GB';
    utterance.volume = 0.8;
    utterance.onend = utterance.onerror = () => { if (voice === utterance) voice = null; };
    voice = utterance;
    speech.speak(utterance);
  }
  sync();
  toggle.disabled = !Audio && !speech;
  toggle.onclick = () => {
    if (enabled) return silence();
    enabled = true;
    if (Audio) {
      try { audio = new Audio(); } catch { sync(); return; }
      audio.resume().catch(() => {});
      motor = audio.createOscillator();
      motor.type = 'triangle';
      gain = audio.createGain();
      gain.gain.value = 0;
      motor.connect(gain).connect(audio.destination);
      motor.start();
    }
    sync();
    chime();
    say(dialog.querySelector('strong').textContent);
  };
  dialog.addEventListener('close', silence, { once: true });
  return {
    chime, say,
    horn() {
      chime(false, true);
    },
    speed(v) {
      if (!audio) return;
      const now = audio.currentTime;
      motor.frequency.setTargetAtTime(45 + 6 * v, now, 0.09);
      gain.gain.setTargetAtTime(Math.min(0.043, v * 0.003), now, 0.12);
    },
  };
}
