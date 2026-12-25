/**
 * Photo filters as plain arithmetic on pixels. CSS and canvas `filter` are not used because
 * WebKit's canvas support for them is unreliable, and the preview must match what is shared.
 */

interface Look {
  /** Multiplies distance from mid-grey. */
  contrast?: number;
  /** Added to every channel, -1..1. */
  brightness?: number;
  /** 0 = monochrome, 1 = unchanged. */
  saturation?: number;
  /** Shifts red up and blue down, -1..1. */
  warmth?: number;
  /** Shifts green, -1..1. */
  tint?: number;
  /** Lifts blacks and lowers whites, 0..1. */
  fade?: number;
  /** Darkens the corners, 0..1. */
  vignette?: number;
  /** 0..1 */
  grain?: number;
}

export interface Filter {
  id: string;
  label: string;
  look: Look;
}

export const FILTERS: Filter[] = [
  { id: "none", label: "None", look: {} },
  { id: "noon", label: "Noon", look: { contrast: 1.18, saturation: 1.22, brightness: 0.02 } },
  { id: "porch", label: "Porch", look: { warmth: 0.11, contrast: 1.05, saturation: 1.05, vignette: 0.25 } },
  { id: "overcast", label: "Overcast", look: { warmth: -0.07, saturation: 0.72, contrast: 0.94, brightness: 0.03 } },
  { id: "drugstore", label: "Drugstore", look: { warmth: 0.07, tint: 0.035, fade: 0.16, saturation: 0.86, grain: 0.05 } },
  { id: "sodium", label: "Sodium", look: { warmth: 0.2, tint: 0.03, brightness: -0.05, contrast: 1.12, vignette: 0.45 } },
  { id: "slide", label: "Slide", look: { contrast: 1.3, saturation: 1.12, warmth: -0.03, tint: -0.02, vignette: 0.2 } },
  { id: "attic", label: "Attic", look: { warmth: 0.14, fade: 0.28, saturation: 0.45, contrast: 0.95, grain: 0.07, vignette: 0.3 } },
  { id: "carbon", label: "Carbon", look: { saturation: 0, contrast: 1.2, grain: 0.05 } },
  { id: "newsprint", label: "Newsprint", look: { saturation: 0, contrast: 1.02, fade: 0.2, grain: 0.09 } },
];

const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

function curve(look: Look, shift: number): Float32Array {
  const { contrast = 1, brightness = 0, fade = 0 } = look;
  return Float32Array.from({ length: 256 }, (_, i) => {
    const v = clamp((i / 255 - 0.5) * contrast + 0.5 + brightness + shift);
    return fade * 0.5 + v * (1 - fade * 0.75);
  });
}

/** Applies a filter in place. `strength` 0..1 blends between the untouched and the filtered photo. */
export function applyFilter(pixels: Uint8ClampedArray, width: number, height: number, id: string, strength = 1): void {
  const look = FILTERS.find((f) => f.id === id)?.look;
  if (!look || Object.keys(look).length === 0 || strength <= 0) return;
  const { saturation = 1, warmth = 0, tint = 0, vignette = 0, grain = 0 } = look;
  const [rc, gc, bc] = [curve(look, warmth), curve(look, tint), curve(look, -warmth)];

  let i = 0;
  for (let y = 0; y < height; y++) {
    const dy = (y / height - 0.5) * 2;
    for (let x = 0; x < width; x++, i += 4) {
      const r0 = pixels[i]!, g0 = pixels[i + 1]!, b0 = pixels[i + 2]!;
      let r = rc[r0]!, g = gc[g0]!, b = bc[b0]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * saturation;
      g = luma + (g - luma) * saturation;
      b = luma + (b - luma) * saturation;
      let gain = 1;
      if (vignette) {
        const dx = (x / width - 0.5) * 2;
        const edge = Math.max(0, (dx * dx + dy * dy) / 2 - 0.2);
        gain = 1 - vignette * edge;
      }
      const noise = grain ? (hash(x, y) - 0.5) * grain * 2 : 0;
      pixels[i] = r0 + ((r * gain + noise) * 255 - r0) * strength;
      pixels[i + 1] = g0 + ((g * gain + noise) * 255 - g0) * strength;
      pixels[i + 2] = b0 + ((b * gain + noise) * 255 - b0) * strength;
    }
  }
}

/** Repeatable noise, so the grain does not shimmer while a slider moves. */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/**
 * The three shapes a photo can have. They match sizes every major image model can return, so
 * repeated edits do not crop a little more away each time.
 */
export const SHAPES = [
  { id: "square", label: "Square", width: 1024, height: 1024 },
  { id: "portrait", label: "Portrait", width: 1024, height: 1536 },
  { id: "landscape", label: "Landscape", width: 1536, height: 1024 },
] as const;
export type Shape = (typeof SHAPES)[number];

/** The shape that crops least from a photo with this width/height ratio. */
export const shapeFor = (ratio: number): Shape => (ratio > 1.2 ? SHAPES[2] : ratio < 0.83 ? SHAPES[1] : SHAPES[0]);

export interface Crop {
  /** Centre of the crop in the source, 0..1. */
  cx: number;
  cy: number;
  /** 1 = as large as fits. */
  zoom: number;
}

/** Source rectangle for a crop, kept inside the picture. */
export function cropRect(sw: number, sh: number, aspect: number, crop: Crop) {
  const w = Math.min(sw, sh * aspect) / crop.zoom;
  const h = w / aspect;
  const x = Math.min(Math.max(crop.cx * sw - w / 2, 0), sw - w);
  const y = Math.min(Math.max(crop.cy * sh - h / 2, 0), sh - h);
  return { x, y, w, h };
}
