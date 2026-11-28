export const QUALITY_KEY = 'bv-effects-quality';

export const QUALITY = {
  low: {
    particles: 1550, arcs: 13, layers: 3, waves: 2, packets: 3,
    fps: 27, introFps: 27, sphereDetail: 38, pixelRatio: 1.05, pixelBudget: 790000,
    guideRatio: 1, guideForks: 2, reflections: 64, bloom: null,
  },
  high: {
    particles: 5400, arcs: 27, layers: 3, waves: 2, packets: 5,
    fps: 40, introFps: 60, sphereDetail: 68, pixelRatio: 1.5, pixelBudget: 1980000,
    guideRatio: 1.35, guideForks: 4, reflections: 128, bloom: [1.03, .68, .69],
  },
  extreme: {
    particles: 12000, arcs: 76, layers: 5, waves: 4, packets: 9,
    fps: 60, introFps: 60, sphereDetail: 104, pixelRatio: 2, pixelBudget: 3700000,
    guideRatio: 1.5, guideForks: 5, reflections: 128, bloom: [1.22, .78, .69],
  },
  max: {
    particles: 15000, arcs: 90, layers: 6, waves: 6, packets: 12,
    fps: 90, introFps: 90, sphereDetail: 144, pixelRatio: 2.5, pixelBudget: 5900000,
    guideRatio: 1.75, guideForks: 7, reflections: 256, bloom: [1.27, .84, .64],
  },
} as const;

export type RenderTier = keyof typeof QUALITY;
export type Quality = 'auto' | RenderTier | 'off';

export function readQuality(): Quality {
  try {
    const saved = localStorage.getItem(QUALITY_KEY)?.toLowerCase();
    if (saved === 'lite') return 'low';
    if (saved === 'max' || saved === 'extreme' || saved === 'high' || saved === 'low' || saved === 'off') return saved;
  } catch {}
  return 'auto';
}
