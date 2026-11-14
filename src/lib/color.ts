import { styleOf } from './dom';

/** A color in sRGB. Channels 0–255, alpha 0–1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const WHITE: Rgba = { r: 255, g: 255, b: 255, a: 1 };

const cache = new Map<string, Rgba | null>();

/**
 * Parses a CSS color. Handles what `getComputedStyle` returns for almost every
 * page (`rgb()`, `rgba()`, `color(srgb …)`, hex). Anything else (oklch, lab,
 * named colors…) is resolved by letting a canvas paint it, when a document is
 * given. Returns null if the color cannot be worked out.
 */
export function parseColor(input: string, doc?: Document): Rgba | null {
  const text = input.trim().toLowerCase();
  if (text === '') return null;
  if (cache.has(text)) return cache.get(text) ?? null;
  const parsed = parseHex(text) ?? parseRgbFunction(text) ?? parseSrgbFunction(text) ?? named(text);
  if (parsed) {
    cache.set(text, parsed);
    return parsed;
  }
  if (!doc) return null;
  const painted = paint(text, doc);
  cache.set(text, painted);
  return painted;
}

function named(text: string): Rgba | null {
  if (text === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  if (text === 'white') return { ...WHITE };
  if (text === 'black') return { r: 0, g: 0, b: 0, a: 1 };
  return null;
}

function parseHex(text: string): Rgba | null {
  const match = /^#([0-9a-f]{3,8})$/.exec(text);
  if (!match?.[1]) return null;
  let hex = match[1];
  if (hex.length === 3 || hex.length === 4) hex = [...hex].map((ch) => ch + ch).join('');
  if (hex.length !== 6 && hex.length !== 8) return null;
  const channel = (index: number) => Number.parseInt(hex.slice(index, index + 2), 16);
  return { r: channel(0), g: channel(2), b: channel(4), a: hex.length === 8 ? channel(6) / 255 : 1 };
}

function parseRgbFunction(text: string): Rgba | null {
  const match = /^rgba?\(([^)]+)\)$/.exec(text);
  if (!match?.[1]) return null;
  const parts = match[1].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const channel = (part: string) =>
    part.endsWith('%') ? (Number.parseFloat(part) / 100) * 255 : Number.parseFloat(part);
  const alpha = (part: string | undefined) =>
    part === undefined ? 1 : part.endsWith('%') ? Number.parseFloat(part) / 100 : Number.parseFloat(part);
  const [r, g, b] = [channel(parts[0]!), channel(parts[1]!), channel(parts[2]!)];
  const a = alpha(parts[3]);
  if ([r, g, b, a].some((value) => Number.isNaN(value))) return null;
  return { r: clamp(r, 0, 255), g: clamp(g, 0, 255), b: clamp(b, 0, 255), a: clamp(a, 0, 1) };
}

function parseSrgbFunction(text: string): Rgba | null {
  const match = /^color\(srgb\s+([^)]+)\)$/.exec(text);
  if (!match?.[1]) return null;
  const parts = match[1].split(/[\s/]+/).filter(Boolean);
  if (parts.length < 3) return null;
  const unit = (part: string) =>
    part.endsWith('%') ? Number.parseFloat(part) / 100 : Number.parseFloat(part);
  const [r, g, b] = [unit(parts[0]!), unit(parts[1]!), unit(parts[2]!)];
  const a = parts[3] === undefined ? 1 : unit(parts[3]);
  if ([r, g, b, a].some((value) => Number.isNaN(value))) return null;
  return {
    r: clamp(r * 255, 0, 255),
    g: clamp(g * 255, 0, 255),
    b: clamp(b * 255, 0, 255),
    a: clamp(a, 0, 1),
  };
}

/** Last resort: let the browser paint the color and read the pixel back. */
function paint(text: string, doc: Document): Rgba | null {
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    // An invalid color leaves fillStyle unchanged, so try two different
    // starting colors: if the results differ, the input was not understood.
    const sample = (seed: string): string => {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = seed;
      context.fillStyle = text;
      context.fillRect(0, 0, 1, 1);
      return Array.from(context.getImageData(0, 0, 1, 1).data).join(',');
    };
    const first = sample('#000000');
    if (first !== sample('#ffffff')) return null;
    const [r = 0, g = 0, b = 0, a = 255] = first.split(',').map(Number);
    return { r, g, b, a: a / 255 };
  } catch {
    return null;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** WCAG relative luminance of an opaque color. */
export function relativeLuminance(color: Rgba): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(color.r) + 0.7152 * linear(color.g) + 0.0722 * linear(color.b);
}

/** WCAG contrast ratio between two opaque colors, from 1 to 21. */
export function contrastRatio(a: Rgba, b: Rgba): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Paints `top` over the opaque color `bottom`. */
export function composite(top: Rgba, bottom: Rgba): Rgba {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, bottom.r), g: mix(top.g, bottom.g), b: mix(top.b, bottom.b), a: 1 };
}

/**
 * The color behind an element: its own and its ancestors' background colors,
 * layered. Returns null when a background image or gradient is involved,
 * because then the real backdrop cannot be known from styles alone.
 */
export function effectiveBackground(el: Element): Rgba | null {
  const doc = el.ownerDocument;
  const layers: Rgba[] = [];
  let base: Rgba = WHITE; // the browser's default canvas
  for (let node: Element | null = el; node; node = node.parentElement) {
    const style = styleOf(node);
    if (style.backgroundImage && style.backgroundImage !== 'none') return null;
    const color = parseColor(style.backgroundColor, doc);
    if (!color) return null;
    if (color.a >= 1) {
      base = color;
      break;
    }
    if (color.a > 0) layers.push(color);
  }
  let result = base;
  for (let i = layers.length - 1; i >= 0; i--) result = composite(layers[i]!, result);
  return result;
}

export interface TextContrast {
  ratio: number;
  foreground: Rgba;
  background: Rgba;
}

/**
 * Contrast of an element's text against what is behind it, taking alpha and
 * `opacity` (the element's and its ancestors') into account. Null if unknown.
 */
export function textContrast(el: Element): TextContrast | null {
  const background = effectiveBackground(el);
  if (!background) return null;
  const color = parseColor(styleOf(el).color, el.ownerDocument);
  if (!color) return null;

  let opacity = 1;
  for (let node: Element | null = el; node; node = node.parentElement) {
    const value = Number.parseFloat(styleOf(node).opacity);
    if (!Number.isNaN(value)) opacity *= value;
  }
  const foreground = composite({ ...color, a: color.a * clamp(opacity, 0, 1) }, background);
  return { ratio: contrastRatio(foreground, background), foreground, background };
}
