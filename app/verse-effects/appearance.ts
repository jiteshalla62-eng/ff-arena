export const ENVIRONMENTS = {
  thunder: { label: 'Thunder Chamber', color: 0x040a17 },
  city: { label: 'Cyber City', color: 0x081525 },
  station: { label: 'Deep Space Station', color: 0x030b1a },
  nebula: { label: 'Cosmic Nebula', color: 0x140c2b },
  storm: { label: 'Thunderstorm Horizon', color: 0x0b1724 },
  laboratory: { label: 'Dark Energy Laboratory', color: 0x0b1422 },
} as const;
export type Environment = keyof typeof ENVIRONMENTS;
