import type { GuidanceTarget } from './guidance';

export type PortalTab = 'home' | 'tournaments' | 'leaderboard' | 'updates' | 'profile' | 'lobby';

type GuidanceState = {
  authenticated: boolean | null;
  tab: PortalTab;
  announcementPulse: boolean;
  viewingUnread: boolean;
  balancePulse: boolean;
  selectingSlot: boolean;
  slotAction: 'seat' | 'confirm-slot' | 'confirmed-seat' | null;
  needsSlot: boolean;
  selectedEligible: boolean;
  hasEligible: boolean;
  missingName: boolean;
  missingUid: boolean;
  loading: boolean;
};

export function playerGuidance(state: GuidanceState): GuidanceTarget | null {
  if (state.authenticated && state.tab === 'lobby' && state.selectingSlot && state.slotAction === 'confirmed-seat') return 'confirmed-seat';
  if (state.tab === 'updates' && state.viewingUnread) return 'announcement';
  if (state.announcementPulse && state.tab !== 'updates') return 'nav-updates';
  if (state.authenticated === null) return null;
  if (!state.authenticated) return state.tab === 'profile' ? (state.loading ? null : 'google') : 'nav-profile';
  if (state.tab === 'lobby' && state.selectingSlot) return state.slotAction;
  if (state.balancePulse) return 'balance';
  if (state.needsSlot) return state.tab === 'lobby' ? 'slot' : 'nav-lobby';
  if (!state.hasEligible) return null;
  if (state.tab !== 'tournaments') return 'nav-tournaments';
  if (!state.selectedEligible) return 'free-match';
  if (state.missingName) return 'name';
  if (state.missingUid) return 'uid';
  return state.loading ? null : 'join';
}
