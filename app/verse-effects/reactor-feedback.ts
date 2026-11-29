import type { ReactorTheme } from '../living/identity';
import type { Environment } from './appearance';

export type ReactorState = 'idle' | 'listening' | 'thinking' | 'responding' | 'success' | 'error';
export type ReactorMode = ReactorState | 'battle' | 'victory' | 'alert' | 'night';

export type ReactorFeedback = {
  state: ReactorState;
  changedAt: number;
  shockAt: number;
  speechAt: number;
  night: boolean;
  battle: boolean;
  alertAt: number;
  victoryAt: number;
  theme: ReactorTheme;
  registrationAt: number;
  environment: Environment;
};

export function reactorMode(feedback: ReactorFeedback, now: number): ReactorMode {
  if (feedback.state !== 'idle') return feedback.state;
  if (now - feedback.victoryAt < 1250) return 'victory';
  if (now - feedback.alertAt < 850) return 'alert';
  if (feedback.battle) return 'battle';
  return feedback.night ? 'night' : 'idle';
}
