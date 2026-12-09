import type { HealthSegmentId } from '@/lib/healthSegments';

export interface FlagPalette {
  background: string;
  accent: string;
  text: string;
}

const SEGMENT_PALETTES: Record<HealthSegmentId, FlagPalette> = {
  academia: { background: '#111827', accent: '#22C55E', text: '#FFFFFF' },
  condominio: { background: '#0C4A6E', accent: '#38BDF8', text: '#FFFFFF' },
  estetica: { background: '#4A1942', accent: '#D4A017', text: '#FFFFFF' },
  odontologia: { background: '#1D4ED8', accent: '#7DD3FC', text: '#FFFFFF' },
  clinica_medica: { background: '#0F766E', accent: '#5EEAD4', text: '#FFFFFF' },
  fisioterapia: { background: '#0C4A6E', accent: '#FB923C', text: '#FFFFFF' },
  nutricao: { background: '#14532D', accent: '#86EFAC', text: '#FFFFFF' },
  psicologia: { background: '#4C1D95', accent: '#C4B5FD', text: '#FFFFFF' },
  laboratorio: { background: '#134E4A', accent: '#2DD4BF', text: '#FFFFFF' },
  imagem: { background: '#1E3A8A', accent: '#60A5FA', text: '#FFFFFF' },
  fonoaudiologia: { background: '#6D28D9', accent: '#F9A8D4', text: '#FFFFFF' },
  multidisciplinar: { background: '#0F172A', accent: '#38BDF8', text: '#FFFFFF' },
};

/** O banco só aceita variantes já existentes. A bandeira viaja na cor de fundo. */
const FLAG_PREFIX = 'flag|';

export function flagPaletteForSegment(segmentId: string | null | undefined): FlagPalette {
  if (segmentId && segmentId in SEGMENT_PALETTES) {
    return SEGMENT_PALETTES[segmentId as HealthSegmentId];
  }
  return SEGMENT_PALETTES.multidisciplinar;
}

export function encodeFlagColors(background: string, accent: string): string {
  return `${FLAG_PREFIX}${normalizeHex(background, '#111827')}|${normalizeHex(accent, '#22C55E')}`;
}

export function decodeFlagColors(
  value: string | null | undefined,
): { background: string; accent: string } | null {
  if (!value?.startsWith(FLAG_PREFIX)) return null;
  const parts = value.split('|');
  if (parts.length < 3) return null;
  const background = normalizeHex(parts[1], '');
  const accent = normalizeHex(parts[2], '');
  if (!background || !accent) return null;
  return { background, accent };
}

export function accentFromBackground(hex: string): string {
  const hsl = hexToHsl(normalizeHex(hex, '#111827'));
  return hslToHex((hsl.h + 28) % 360, clamp(hsl.s + 0.12, 0.45, 0.9), clamp(hsl.l + 0.22, 0.42, 0.68));
}

export async function colorsFromImage(source: Blob | string): Promise<FlagPalette> {
  if (typeof source === 'string') {
    const response = await fetch(source);
    if (!response.ok) throw new Error('load');
    return colorsFromImage(await response.blob());
  }
  const url = URL.createObjectURL(source);
  try {
    const image = await loadImage(url);
    const size = 40;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('canvas');
    ctx.drawImage(image, 0, 0, size, size);
    let pixels: ImageData;
    try {
      pixels = ctx.getImageData(0, 0, size, size);
    } catch {
      throw new Error('cors');
    }
    return paletteFromPixels(pixels);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load'));
    img.src = src;
  });
}

interface Bucket {
  r: number;
  g: number;
  b: number;
  n: number;
  h: number;
  s: number;
  l: number;
}

function paletteFromPixels(pixels: ImageData): FlagPalette {
  const chromatic = new Map<string, Bucket>();
  const fallback = new Map<string, Bucket>();
  const data = pixels.data;

  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3];
    if (alpha < 140) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l > 0.94 && s < 0.12) continue;
    addBucket(fallback, r, g, b, h, s, l);
    if (s > 0.16 && l > 0.08 && l < 0.94) addBucket(chromatic, r, g, b, h, s, l);
  }

  const source = chromatic.size > 0 ? chromatic : fallback;
  const score = (bucket: Bucket) => bucket.n * (0.2 + bucket.s / bucket.n);
  const ranked = [...source.values()].sort((a, b) => score(b) - score(a));
  if (!ranked.length) {
    return { background: '#111827', accent: '#38BDF8', text: '#FFFFFF' };
  }

  const primary = ranked[0];
  const primaryHsl = bucketHsl(primary);
  const secondary = ranked.find((bucket) => hueDistance(bucketHsl(bucket).h, primaryHsl.h) > 24) || null;
  const secondaryHsl = secondary ? bucketHsl(secondary) : null;
  const background = hslToHex(
    primaryHsl.h,
    clamp(Math.max(primaryHsl.s, 0.35), 0.35, 0.85),
    clamp(Math.min(primaryHsl.l, 0.32), 0.14, 0.34),
  );
  const accent = secondaryHsl
    ? hslToHex(secondaryHsl.h, clamp(Math.max(secondaryHsl.s, 0.5), 0.5, 0.95), clamp(secondaryHsl.l, 0.42, 0.66))
    : hslToHex((primaryHsl.h + 28) % 360, clamp(Math.max(primaryHsl.s, 0.55), 0.55, 0.95), 0.56);

  return { background, accent, text: relativeLuminance(background) > 0.55 ? '#111827' : '#FFFFFF' };
}

function bucketHsl(bucket: Bucket): { h: number; s: number; l: number } {
  const [h, s, l] = rgbToHsl(bucket.r / bucket.n, bucket.g / bucket.n, bucket.b / bucket.n);
  return { h, s, l };
}

function addBucket(map: Map<string, Bucket>, r: number, g: number, b: number, h: number, s: number, l: number) {
  const key = `${Math.round(h / 12)}-${Math.round(l * 4)}`;
  const current = map.get(key);
  if (!current) {
    map.set(key, { r, g, b, n: 1, h, s, l });
    return;
  }
  current.n += 1;
  current.r += r;
  current.g += g;
  current.b += b;
  current.s += s;
  current.l += l;
  current.h = h;
}

function normalizeHex(value: string, fallback: string): string {
  const raw = value.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) return `#${raw.toUpperCase()}`;
  return fallback;
}

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const value = normalizeHex(hex, '#111827').slice(1);
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const [h, s, l] = rgbToHsl(r, g, b);
  return { h, s, l };
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hue < 60) [r, g, b] = [c, x, 0];
  else if (hue < 120) [r, g, b] = [x, c, 0];
  else if (hue < 180) [r, g, b] = [0, c, x];
  else if (hue < 240) [r, g, b] = [0, x, c];
  else if (hue < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toByte = (channel: number) => Math.round((channel + m) * 255).toString(16).padStart(2, '0');
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

function relativeLuminance(hex: string): number {
  const value = normalizeHex(hex, '#111827').slice(1);
  const channels = [0, 2, 4].map((start) => {
    const c = parseInt(value.slice(start, start + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function hueDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return Math.min(d, 360 - d);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
