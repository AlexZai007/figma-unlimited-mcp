/**
 * Named colours shared by the MCP server (for schema validation and docs) and
 * the plugin (for resolving a name to an actual RGB fill).
 *
 * Imported by both sides — keep it dependency-free.
 */

/** FigJam-flavoured sticky/shape palette. Values are the swatches Figma ships. */
export const PALETTE = {
  yellow: "#FFD966",
  orange: "#FFA64D",
  red: "#FF8080",
  pink: "#FFB3D9",
  violet: "#C4A6FF",
  blue: "#80CAFF",
  teal: "#66D9D9",
  green: "#8FD98F",
  gray: "#B3B3B3",
  white: "#FFFFFF",
  black: "#1E1E1E",
} as const;

export type PaletteName = keyof typeof PALETTE;

/** All palette names, for building schemas and help text. */
export const PALETTE_NAMES = Object.keys(PALETTE) as PaletteName[];

/** Matches `#rgb`, `#rrggbb` (with or without the leading `#`). */
const HEX_RE = /^#?(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

/** True when `value` is a palette name or a hex colour we can parse. */
export function isColorLike(value: string): boolean {
  return value in PALETTE || HEX_RE.test(value);
}

/**
 * Resolves a palette name or hex string to `#rrggbb`.
 * Returns `null` when the input is not a colour we understand.
 */
export function toHex(value: string): string | null {
  if (value in PALETTE) return PALETTE[value as PaletteName];
  if (!HEX_RE.test(value)) return null;

  let hex = value.startsWith("#") ? value.slice(1) : value;
  if (hex.length === 3) {
    hex = hex
      .split("")
      .map((c) => c + c)
      .join("");
  }
  return `#${hex.toUpperCase()}`;
}

/** Converts a palette name or hex string to Figma's 0..1 RGB triplet. */
export function toRgb(value: string): { r: number; g: number; b: number } | null {
  const hex = toHex(value);
  if (!hex) return null;
  return {
    r: parseInt(hex.slice(1, 3), 16) / 255,
    g: parseInt(hex.slice(3, 5), 16) / 255,
    b: parseInt(hex.slice(5, 7), 16) / 255,
  };
}

/** Converts Figma's 0..1 RGB triplet back to `#rrggbb`. */
export function fromRgb(rgb: { r: number; g: number; b: number }): string {
  const channel = (n: number) =>
    Math.round(Math.min(1, Math.max(0, n)) * 255)
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}
