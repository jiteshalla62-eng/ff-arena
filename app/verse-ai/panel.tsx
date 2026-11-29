'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import type { ReactorState } from '../verse-effects/reactor-feedback';
import { answerVerseQuestion, type VerseAction, type VerseData, type VerseReply } from './engine';
import { useVerseVoice } from './voice';
import ReportEvidence from './report-evidence';
import './panel.css';

const prompts = ['Which free tournaments are available?', 'When is my next match?', 'Show me host updates', 'Replay the startup cinematic'];
const tabs = { home: 'Home', tournaments: 'Tournaments', leaderboard: 'Leaderboard', updates: 'Updates', profile: 'Profile', lobby: 'My Lobby' };
const maxQuestion = 300;

function actionLabel(action: VerseAction) {
  switch (action.kind) {
    case 'tab': return `Open ${tabs[action.tab]}`;
    case 'free': return 'Browse zero-cost tournaments';
    case 'profile': return 'Open Profile';
    case 'wallet': return 'Show BV balance';
    case 'graphics': return 'Open Graphics quality';
    case 'replay': return 'Replay startup cinematic';
    case 'night': return 'Activate night mode';
    case 'preset': return `Apply ${action.preset.toUpperCase()} graphics`;
    case 'section': return ({ identity: 'Open player identity', achievements: 'Open achievements', reactors: 'Open reactor customization',
      hall: 'Open Hall of Fame', squad: 'Open Squad Headquarters', calendar: 'Open tournament calendar', notifications: 'Open notifications' })[action.section];
    case 'lobby': return 'Open My Lobby';
  }
}

type Turn = { question: string; answer: VerseReply };

const statusText: Record<ReactorState, string> = { idle: 'Ready', listening: 'Listening', thinking: 'Processing', responding: 'Responding', success: 'Ready', error: 'Check response' };

export default function VerseAssistant({ open, animated, data, onClose, onState, onBeat, onPreview, onNavigate, voiceVolume = .6, eventNotice }: {
  open: boolean;
  animated: boolean;
  data: VerseData;
  onClose: () => void;
  onState: (state: ReactorState) => void;
  onBeat: () => void;
  onPreview: (action: VerseAction | null) => void;
  onNavigate: (action: VerseAction, keepOpen?: boolean) => void;
  voiceVolume?: number;
  eventNotice?: { id: string; text: string };
}) {
  const [question, setQuestion] = useState('');
  const [history, setHistory] = useState<Turn[]>([]);
  const [state, setState] = useState<ReactorState>('idle');
  const [voiceNotice, setVoiceNotice] = useState('');
  const speakConfirmations = false;
  const [conversation, setConversation] = useState(false);
  const [reportStep, setReportStep] = useState<'idle' | 'details' | 'evidence'>('idle');
  const [reportDetails, setReportDetails] = useState('');
  const conversationActive = useRef(false);
  const restart = useRef<number | undefined>(undefined);
  const latestListen = useRef<() => void>(() => {});
  const latestAsk = useRef<(value: string, fromVoice: boolean) => void>(() => {});
  const seenNotice = useRef(eventNotice?.id);
  const heading = useRef<HTMLHeadingElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const voice = useVerseVoice(onBeat, voiceVolume);
  const { stopListening, stopSpeaking } = voice;
  const thinking = state === 'thinking';
  const visual = !open ? 'idle' : voice.listening ? 'listening' : voice.speaking ? 'responding' : state;

  const stopConversation = useCallback(() => {
    conversationActive.current = false;
    setConversation(false);
    window.clearTimeout(restart.current);
    stopListening();
    stopSpeaking();
  }, [stopListening, stopSpeaking]);
  useEffect(() => {
    if (!voiceVolume) stopConversation();
  }, [voiceVolume, stopConversation]);
  useEffect(() => {
    const hidden = () => { if (document.hidden) stopConversation(); };
    document.addEventListener('visibilitychange', hidden);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      conversationActive.current = false;
      window.clearTimeout(restart.current);
    };
  }, [stopConversation]);
  useEffect(() => {
    if (!eventNotice || seenNotice.current === eventNotice.id) return;
    seenNotice.current = eventNotice.id;
    if (open && speakConfirmations && !conversationActive.current && !voice.listening && !voice.speaking) voice.speak(eventNotice.text);
  }, [eventNotice, open, speakConfirmations, voice]);

  useLayoutEffect(() => { onState(visual); }, [visual, onState]);

  useLayoutEffect(() => {
    if (open) {
      heading.current?.focus({ preventScroll: true });
      return;
    }
    window.clearTimeout(timer.current);
    stopConversation();
    setState('idle');
    setVoiceNotice('');
  }, [open, stopConversation]);

  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(() => {
    if (open && transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [history, open, thinking]);

  function ask(value: string, fromVoice = false) {
    const subject = value.trim();
    if (!subject || thinking || reportStep === 'evidence') return;
    window.clearTimeout(timer.current);
    window.clearTimeout(restart.current);
    if (!fromVoice) stopConversation();
    stopListening();
    stopSpeaking();
    onPreview(null);
    setVoiceNotice('');
    setQuestion('');
    setState('thinking');
    const command = subject.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()
      .replace(/^(?:hey )?verse(?: ai)?\s+/, '').replace(/^please /, '').replace(/ please$/, '');
    if ((reportStep !== 'idle' || /\b(?:cheat(?:ed|ing|er|ers)?|hack(?:ed|er|ers|ing)|aimbot|wallhack|unfair play|suspicious activity)\b/.test(command)) && !/^(?:stop(?: the)? (?:conversation|listening)|goodbye|stop)$/.test(command)) {
      let text: string;
      if (/^(?:cancel(?: the)? report|cancel|never mind)$/.test(command)) {
        stopConversation(); setReportStep('idle'); setReportDetails(''); text = 'Report cancelled. Nothing new was sent.';
      } else if (!data.signedIn) {
        stopConversation(); text = 'Please sign in before reporting suspected cheating.';
      } else if (reportStep === 'idle') {
        stopConversation();
        setReportStep('details');
        text = 'I can help you report suspected cheating privately. What happened? Explain what you observed and include the in-game player name or UID if known. Do not include private contact information.';
      } else {
        if (subject.length < 12) {
          text = 'Please explain what happened in a little more detail.';
        } else {
          setReportDetails(subject); setReportStep('evidence'); stopConversation();
          text = 'Thank you. Select the match and attach a short gameplay video, up to two minutes and 50 megabytes. Review your explanation and press Send report to admin.';
        }
      }
      const reportQuestion = reportStep === 'details' ? 'Fair-play report' : subject;
      setHistory(turns => [...turns, { question: reportQuestion, answer: { text, speech: text } }]);
      setState('responding');
      const done = () => setState('idle');
      if (!voice.speak(text, done)) done();
      return;
    }
    let answer = answerVerseQuestion(subject, data);
    let direct: VerseAction | undefined;
    if (fromVoice) {
      if (/^(?:stop(?: the)? (?:conversation|listening)|goodbye|stop)$/.test(command)) {
        stopConversation();
        const text = 'Voice conversation stopped.';
        setHistory(turns => [...turns, { question: subject, answer: { text } }]);
        setState('idle');
        voice.speak(text);
        return;
      }
      if (/^(?:show(?: me)?|open|go to) (?:the )?leaderboard$/.test(command)) {
        direct = { kind: 'tab', tab: 'leaderboard' };
        answer = { text: 'Opening Leaderboard. Follow the guidance to the published rankings.', speech: 'Opening the leaderboard.', action: direct };
      } else if (/^(?:show(?: me)?|open|go to) (?:the )?(?:host )?(?:updates|announcements)$/.test(command)) {
        direct = { kind: 'tab', tab: 'updates' };
        answer = { ...answer, text: 'Opening Updates. ' + answer.text, speech: 'Opening host updates. Check the announcements on screen.', action: direct };
      } else if (/^(?:activate|set|enable|use|switch to) max(?:imum)?(?: graphics| mode)?$/.test(command)) {
        direct = { kind: 'preset', preset: 'max' };
        answer = { text: 'Selecting MAX graphics. Device support and reduced-motion preferences still apply.', speech: 'Selecting MAX graphics.', action: direct };
      } else if (/^(?:replay|play|watch) (?:the )?(?:startup )?(?:cinematic|intro)$/.test(command)) {
        if (data.replayAvailable) {
          direct = { kind: 'replay' };
          answer = { text: 'Starting the cinematic after this reply. Voice conversation will stop during replay.', speech: 'Preparing cinematic replay.', action: direct };
        } else {
          answer = { text: 'Cinematic replay is unavailable right now. Enable motion effects and wait for graphics to finish loading.', speech: 'The cinematic is not ready for replay.' };
        }
      } else if (/^(?:show(?: me)?|open|go to) (?:my |the )?profile$/.test(command)) {
        direct = { kind: 'tab', tab: 'profile' };
        answer = { text: 'Opening Profile. Your account information is available on screen.', speech: 'Opening your profile.', action: direct };
      } else if (/^(?:hello|hi|hey|how are you|what can you do|help)$/.test(command)) {
        const text = 'VERSE AI is ready. Ask me to open the leaderboard, show host updates, activate MAX graphics, replay the cinematic, or open your profile.';
        answer = { text, speech: text };
      } else {
        const action = answer.action;
        const informational = action && ((action.kind === 'tab' && ['home', 'leaderboard', 'updates', 'profile'].includes(action.tab)) ||
          action.kind === 'profile' || action.kind === 'graphics' || action.kind === 'preset' || action.kind === 'night' ||
          (action.kind === 'section' && ['identity', 'achievements', 'reactors', 'hall', 'squad', 'notifications'].includes(action.section)));
        if (!informational || /\b(?:uid|password|wallet|balance|coins?|pay|payment|buy|deposit|register|registration|join|entry|fee|room|slot)\b/.test(command)) {
          const text = 'Try a voice command for Leaderboard, Updates, Profile, MAX graphics or cinematic replay.';
          answer = { text, speech: text };
        }
      }
    }
    setHistory(turns => [...turns, { question: subject, answer }]);
    onPreview(answer.action ?? null);
    if (direct && direct.kind !== 'replay') onNavigate(direct, true);
    const finish = (ok: boolean) => {
      setState(ok ? 'idle' : 'error');
      if (direct?.kind === 'replay') {
        stopConversation();
        onNavigate(direct);
        return;
      }
      if (!ok) {
        if (conversationActive.current) {
          stopConversation();
          setVoiceNotice('Spoken reply unavailable. Check sound settings or continue in text.');
        }
        return;
      }
      if (conversationActive.current) restart.current = window.setTimeout(() => {
        if (conversationActive.current && !document.hidden) latestListen.current();
      }, 350);
    };
    if (fromVoice) {
      setState('responding');
      if (!voice.speak(answer.speech ?? (answer.error ? 'Please check the message on screen.' : 'The details are shown in the chat.'), finish)) finish(false);
      return;
    }
    if (answer.error) {
      setState('error');
      timer.current = window.setTimeout(() => setState('idle'), 850);
      return;
    }
    setState('responding');
    voice.speak(answer.speech);
    timer.current = window.setTimeout(() => {
      setState('success');
      timer.current = window.setTimeout(() => setState('idle'), 750);
    }, 560);
  }

  function startListening() {
    if (!open || !voice.enabled || document.hidden) { stopConversation(); return; }
    setVoiceNotice('');
    window.clearTimeout(timer.current);
    setState('idle');
    voice.listen(text => latestAsk.current(text.slice(0, maxQuestion), true), text => {
      stopConversation();
      setVoiceNotice(text);
      setState('error');
      timer.current = window.setTimeout(() => setState('idle'), 850);
    });
  }

  useLayoutEffect(() => {
    latestListen.current = startListening;
    latestAsk.current = ask;
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    ask(question);
  }

  return <section id="verse-assistant" className="verse-assistant" role="dialog" aria-labelledby="verse-assistant-title"
    aria-hidden={!open} inert={!open} data-open={open} data-state={visual} data-animated={animated} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
    }}>
    <div className="verse-assistant-header">
      <div>
        <h2 id="verse-assistant-title" ref={heading} tabIndex={-1}>VERSE <span>AI</span></h2>
        <p>Local portal assistant <span aria-hidden="true">·</span> <span role="status">{statusText[visual]}</span></p>
      </div>
      <div className="verse-assistant-actions">
        <button type="button" className="verse-assistant-close" aria-label="Minimize VERSE AI" onClick={onClose}>−</button>
        <button type="button" className="verse-assistant-close" aria-label="Close VERSE AI" onClick={() => { setQuestion(''); onClose(); }}>×</button>
      </div>
    </div>
    <div className="verse-transcript" ref={transcript} role="log" aria-label="Conversation" tabIndex={0}>
      <p className="verse-reply">Welcome to BATTLE_VERSE. Ask me about tournaments, host updates, or your player account.</p>
      {!history.length && <div className="verse-prompts" aria-label="Suggested questions">
        {prompts.map(prompt => <button key={prompt} type="button" disabled={thinking} onClick={() => ask(prompt)}>{prompt}</button>)}
      </div>}
      {history.map(({ question, answer }, index) => <div key={index} className="verse-turn">
        <p className="verse-question">{question}</p>
        <div className="verse-reply">
          <p>{answer.text}</p>
          {answer.action && <button type="button" className="verse-route" onClick={() => {
            window.clearTimeout(timer.current);
            stopConversation();
            onNavigate(answer.action!);
          }}>{actionLabel(answer.action)} <span aria-hidden="true">↗</span></button>}
          {answer.narration && voice.enabled && voice.support.speaker && <button type="button" className="verse-route"
            onClick={() => { stopConversation(); voice.speak(answer.narration); }}>Narrate summary</button>}
        </div>
      </div>)}
      {reportStep === 'details' && <button className="verse-route" type="button" onClick={() => { stopConversation(); setReportStep('idle'); setReportDetails(''); }}>Cancel report</button>}
      {reportStep === 'evidence' && <ReportEvidence data={data} explanation={reportDetails}
        onCancel={() => { stopConversation(); setReportStep('idle'); setReportDetails(''); }}
        onComplete={id => {
          setReportStep('idle'); setReportDetails('');
          const text = 'Report and video evidence received. Your report is pending admin review. Reference: ' + id;
          setHistory(turns => [...turns, { question: 'Video evidence', answer: { text } }]);
          voice.speak('Your report and video evidence have been received for admin review.');
        }} />}
      {thinking && <p className="verse-thinking"><span aria-hidden="true" />Thinking…</p>}
    </div>
    <div className="verse-console">
      <form onSubmit={submit} className="verse-composer">
        <input ref={input} aria-label="Ask VERSE AI" placeholder="Ask VERSE AI…" value={question} maxLength={maxQuestion} autoComplete="off" disabled={reportStep === 'evidence'}
          onChange={event => setQuestion(event.target.value)} />
        <button type="submit" disabled={!question.trim() || thinking || reportStep === 'evidence'}>Send</button>
      </form>
      {voice.support.mic || voice.support.speaker ? <div className="verse-voice">
        <button type="button" aria-pressed={voice.enabled} onClick={() => { stopConversation(); setVoiceNotice(''); voice.toggle(); }}>Voice {voice.enabled ? 'on' : 'off'}</button>
        {voice.enabled && voice.support.mic && <button type="button" disabled={thinking || conversation || reportStep === 'evidence'} aria-pressed={voice.listening}
          onClick={() => { if (voice.listening) stopConversation(); else startListening(); }}>
          <span className="verse-mic" aria-hidden="true" />{voice.listening ? 'Stop listening' : 'Speak command'}
        </button>}
        {voice.enabled && voice.support.mic && voice.support.speaker && <button type="button" aria-pressed={conversation}
          disabled={!conversation && (thinking || voice.listening || voice.speaking || !voiceVolume || reportStep === 'evidence')} onClick={() => {
            if (conversation) { stopConversation(); return; }
            conversationActive.current = true;
            setConversation(true);
            startListening();
          }}>{conversation ? 'Stop conversation' : 'Start conversation'}</button>}
        {voice.speaking && <button type="button" onClick={stopConversation}>Stop speaking</button>}
        {voice.enabled && voice.support.mic && <p className="verse-voice-note">Voice commands are submitted automatically. In conversation mode the microphone resumes after each reply until you stop, close the panel, or leave this tab. Your browser may send microphone audio to its speech service.</p>}
        {voice.enabled && !voice.support.mic && <span>Type your question</span>}
        {voice.enabled && !voice.support.speaker && <span>Spoken replies unavailable</span>}

      </div> : <p className="verse-voice-note">Text mode</p>}
      {voiceNotice && <p className="verse-voice-note" role="status">{voiceNotice}</p>}
    </div>
  </section>;
}
