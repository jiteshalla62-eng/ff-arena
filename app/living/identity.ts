export const REACTORS = {
  thunder: { name: 'Thunder Core', color: '#55bfff', detail: 'Electric blue with a white-hot center' },
  void: { name: 'Void Core', color: '#a477ff', detail: 'Deep violet lightning and turbulence' },
  divine: { name: 'Divine Core', color: '#ffcf66', detail: 'White-gold plasma and expanding waves' },
  singularity: { name: 'Singularity Core', color: '#adc6ff', detail: 'Dark center with compressed gravity rings' },
  cosmic: { name: 'Cosmic Core', color: '#89a2ff', detail: 'Blue-violet nebula and wide particle orbits' },
  inferno: { name: 'Inferno Core', color: '#ff7446', detail: 'Orange-red plasma and fast-moving currents' },
} as const;
export type ReactorTheme = keyof typeof REACTORS;

export const AVATARS = { spark: '◈', eclipse: '◐', nova: '✧', sentinel: '⬡', phoenix: '⟐', orbit: '◎' } as const;
export type Avatar = keyof typeof AVATARS;
export const RANKS = {
  Bronze: ['⟐', '#e6a583'], Silver: ['◈', '#c8d8e7'], Gold: ['✦', '#f7ce69'], Platinum: ['⬡', '#80dccb'],
  Diamond: ['◇', '#89dbff'], Master: ['✷', '#ae9aff'], Immortal: ['✴', '#ff9fc1'], Legendary: ['✶', '#ffe6a5'],
} as const;
export type Rank = keyof typeof RANKS;
export const BADGES: Record<string, string> = {
  'first-blood': '✧', champion: '♛', unstoppable: 'ϟ', veteran: '⌖', 'elite-warrior': '⬖', legend: '✶',
  'squad-commander': '⬢', 'thunder-master': '✴', 'fair-player': '⟡', 'first-drop': '⊙',
};

export type Achievement = { id: string; title: string; description: string; threshold: number; progress: number; theme: ReactorTheme | null; unlocked_at: string | null };
export type Card = {
  public_code: string; nickname: string; avatar: Avatar; rank: Rank; xp: number; match_count: number; wins: number; eliminations: number;
  mvps: number; badges: string[]; reactor: ReactorTheme;
};
export type Identity = Card & {
  public_card: boolean; level: number; rank_start: number; next_rank: { name: Rank; xp: number } | null;
  achievements: Achievement[];
  rank_history: { rank: Rank; reached_at: string }[];
  matches: { title: string; started_at: string; reviewed_at: string | null; status: 'pending' | 'verified' | 'rejected'; won: boolean | null; eliminations: number | null; mvp: boolean | null; reason: string | null }[];
};
export type Hall = { players: Card[]; highlights: { title: string; started_at: string; format: string; won: boolean; mvp: boolean; eliminations: number; public_code: string; avatar: Avatar; nickname: string }[];
  teams?: { title: string; started_at: string; format: string; team: number; verified_players: number; eliminations: number }[] };

export function formatLivingDate(value: string) {
  return new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
