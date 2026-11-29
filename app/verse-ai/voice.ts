import { useCallback, useEffect, useRef, useState } from 'react';

type Recognition = {
  lang: string;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  abort: () => void;
};

function recognitionClass() {
  const browser = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function useVerseVoice(onBeat: () => void, volume: number) {
  const [support, setSupport] = useState({ mic: false, speaker: false });
  const [enabled, setEnabled] = useState(false);
  const [listening, setListening] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voice, setVoice] = useState('');
  const [rate, setRate] = useState(.95);
  const voiceEnabled = useRef(false);
  const recognition = useRef<Recognition | null>(null);
  const utterance = useRef<SpeechSynthesisUtterance | null>(null);

  const stopListening = useCallback(() => {
    const active = recognition.current;
    recognition.current = null;
    if (active) {
      active.onresult = active.onerror = active.onend = null;
      try { active.abort(); } catch {}
    }
    setListening(false);
  }, []);

  const stopSpeaking = useCallback(() => {
    const active = utterance.current;
    utterance.current = null;
    if (active) {
      active.onstart = active.onboundary = active.onend = active.onerror = null;
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
  }, []);

  useEffect(() => {
    const speaker = !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function';
    setSupport({ mic: !!recognitionClass(), speaker });
    const refreshVoices = () => setVoices(window.speechSynthesis.getVoices());
    if (speaker) {
      refreshVoices();
      window.speechSynthesis.addEventListener?.('voiceschanged', refreshVoices);
    }
    const visibility = () => { if (document.hidden) { stopListening(); stopSpeaking(); } };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      if (speaker) window.speechSynthesis.removeEventListener?.('voiceschanged', refreshVoices);
      document.removeEventListener('visibilitychange', visibility);
      stopListening(); stopSpeaking();
    };
  }, [stopListening, stopSpeaking]);

  function toggle() {
    if (enabled) { stopListening(); stopSpeaking(); }
    voiceEnabled.current = !enabled;
    setEnabled(!enabled);
  }

  function listen(onText: (text: string) => void, onError: (text: string) => void) {
    const SpeechRecognition = recognitionClass();
    if (!enabled || !SpeechRecognition) return;
    if (recognition.current) { stopListening(); return; }
    stopSpeaking();
    const active = new SpeechRecognition();
    active.lang = document.documentElement.lang || 'en';
    active.onresult = event => {
      if (recognition.current !== active) return;
      const text = event.results[0]?.[0]?.transcript.trim();
      if (text && finish()) {
        try { active.abort(); } catch {}
        onText(text);
      }
    };
    function finish() {
      if (recognition.current !== active) return false;
      recognition.current = null;
      active.onresult = active.onerror = active.onend = null;
      setListening(false);
      return true;
    }
    active.onend = () => {
      if (finish()) onError('No speech was detected. Start the microphone again or type your question.');
    };
    active.onerror = event => {
      if (!finish() || event.error === 'aborted') return;
      onError(event.error === 'not-allowed' || event.error === 'service-not-allowed'
        ? 'Microphone access is unavailable. You can type your question.'
        : event.error === 'no-speech' ? 'No speech was detected. Try the microphone again or type your question.'
          : 'Voice input is unavailable. You can type your question.');
    };
    recognition.current = active;
    try { setListening(true); active.start(); }
    catch { finish(); onError('Voice input is unavailable. You can type your question.'); }
  }

  function speak(text: string | undefined, onComplete?: (ok: boolean) => void): boolean {
    if (!text || !voiceEnabled.current || !support.speaker || volume === 0) return false;
    stopSpeaking();
    const synthesis = window.speechSynthesis;
    const active = new SpeechSynthesisUtterance(text);
    active.lang = document.documentElement.lang || 'en';
    const voices = synthesis.getVoices().filter(voice => voice.lang.toLowerCase().startsWith(active.lang.toLowerCase()));
    active.voice = synthesis.getVoices().find(option =>
    option.name === 'Google US English 7 (Natural)' &&
    option.lang === 'en-US')
      ?? voices.find(voice => voice.localService && /neural|natural|premium|enhanced/i.test(voice.name))
      ?? voices.find(voice => voice.localService) ?? voices[0] ?? null;
    if (active.voice) active.lang = active.voice.lang;
    active.pitch = .83;
    active.rate = 0.95;
    active.volume = volume;
    active.onstart = active.onboundary = () => { if (utterance.current === active) onBeat(); };
    function finishSpeech(ok: boolean) {
      if (utterance.current !== active) return;
      utterance.current = null;
      setSpeaking(false);
      onComplete?.(ok);
    }
    active.onend = () => finishSpeech(true);
    active.onerror = () => finishSpeech(false);
    utterance.current = active;
    try { setSpeaking(true); synthesis.speak(active); return true; }
    catch { utterance.current = null; setSpeaking(false); return false; }
  }

  return { support, enabled, listening, speaking, toggle, listen, speak, stopListening, stopSpeaking, voices, voice, setVoice, rate, setRate };
}
