/**
 * Color tokens for the overlay, popup and options page.
 *
 * `tests/unit/tokens.test.ts` checks every pairing below against WCAG 2.2 AA
 * (text 4.5:1, interface parts 3:1). Change a color and the test tells you if
 * it stopped passing.
 */
export interface Palette {
  surface: string;
  surfaceAlt: string;
  text: string;
  textMuted: string;
  border: string;
  /** Primary buttons and links. */
  accent: string;
  onAccent: string;
  focus: string;
  high: string;
  medium: string;
  low: string;
  success: string;
}

export const LIGHT: Palette = {
  surface: '#ffffff',
  surfaceAlt: '#f2f3f6',
  text: '#14161a',
  textMuted: '#4a4f57',
  border: '#7b818c',
  accent: '#4338ca',
  onAccent: '#ffffff',
  focus: '#4338ca',
  high: '#b42318',
  medium: '#93370d',
  low: '#175cd3',
  success: '#067647',
};

export const DARK: Palette = {
  surface: '#16181d',
  surfaceAlt: '#23262e',
  text: '#f2f4f7',
  textMuted: '#c3c8d0',
  border: '#8b919c',
  accent: '#a5b4fc',
  onAccent: '#101828',
  focus: '#a5b4fc',
  high: '#fda29b',
  medium: '#fec84b',
  low: '#84caff',
  success: '#75e0a7',
};

/**
 * Badges and the launcher sit on top of arbitrary page backgrounds, so they
 * use a fixed dark fill inside a white ring inside a dark hairline. One of the
 * two rings always contrasts with whatever is behind.
 */
export const BADGE = {
  fill: '#101828',
  text: '#ffffff',
  ring: '#ffffff',
} as const;

const TOKEN_NAMES: Record<keyof Palette, string> = {
  surface: '--surface',
  surfaceAlt: '--surface-alt',
  text: '--text',
  textMuted: '--text-muted',
  border: '--border',
  accent: '--accent',
  onAccent: '--on-accent',
  focus: '--focus',
  high: '--sev-high',
  medium: '--sev-medium',
  low: '--sev-low',
  success: '--success',
};

/** CSS custom-property declarations for a palette. */
export function paletteDeclarations(palette: Palette): string {
  return (Object.keys(TOKEN_NAMES) as (keyof Palette)[])
    .map((key) => `${TOKEN_NAMES[key]}: ${palette[key]};`)
    .join(' ');
}
