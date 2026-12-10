export type CardPalette = {
  name: string;
  posterBg: string;
  glow: string;
  accent: string;
  badgeBg: string;
  badgeInk: string;
  avatarBg: string;
  avatarInk: string;
  borderHover: string;
};

/**
 * Four cohesive arcade-cabinet poster themes combining the Amber/Tangerine,
 * Botanical Sage/Butter, Orchid/Bubblegum, and Citrus/Pistachio palettes.
 */
export const CARD_PALETTES: readonly CardPalette[] = [
  {
    name: 'citrus',
    posterBg: 'radial-gradient(120% 90% at 50% 8%, rgba(216, 246, 90, 0.20) 0%, rgba(170, 214, 86, 0.06) 45%, #12150d 100%)',
    glow: 'rgba(216, 246, 90, 0.18)',
    accent: '#d8f65a',
    badgeBg: 'rgba(216, 246, 90, 0.14)',
    badgeInk: '#f9ed36',
    avatarBg: 'linear-gradient(135deg, #f9ed36, #aad656)',
    avatarInk: '#14170c',
    borderHover: '#d8f65a',
  },
  {
    name: 'amber',
    posterBg: 'radial-gradient(120% 90% at 50% 8%, rgba(255, 194, 0, 0.22) 0%, rgba(255, 133, 0, 0.07) 45%, #16130c 100%)',
    glow: 'rgba(255, 194, 0, 0.20)',
    accent: '#ffc200',
    badgeBg: 'rgba(255, 133, 0, 0.16)',
    badgeInk: '#ffc436',
    avatarBg: 'linear-gradient(135deg, #ffc200, #ff8500)',
    avatarInk: '#1a1204',
    borderHover: '#ffc200',
  },
  {
    name: 'orchid',
    posterBg: 'radial-gradient(120% 90% at 50% 8%, rgba(255, 180, 245, 0.20) 0%, rgba(218, 149, 255, 0.07) 45%, #161218 100%)',
    glow: 'rgba(218, 149, 255, 0.20)',
    accent: '#ffb4f5',
    badgeBg: 'rgba(218, 149, 255, 0.16)',
    badgeInk: '#fcf2b0',
    avatarBg: 'linear-gradient(135deg, #ffb4f5, #da95ff)',
    avatarInk: '#1d1022',
    borderHover: '#ffb4f5',
  },
  {
    name: 'sage',
    posterBg: 'radial-gradient(120% 90% at 50% 8%, rgba(235, 233, 135, 0.18) 0%, rgba(147, 172, 120, 0.08) 45%, #121610 100%)',
    glow: 'rgba(147, 172, 120, 0.20)',
    accent: '#ebe987',
    badgeBg: 'rgba(147, 172, 120, 0.18)',
    badgeInk: '#fbf9ce',
    avatarBg: 'linear-gradient(135deg, #ebe987, #93ac78)',
    avatarInk: '#14190e',
    borderHover: '#ebe987',
  },
];

export function paletteFor(seed: string): CardPalette {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return CARD_PALETTES[hash % CARD_PALETTES.length]!;
}
