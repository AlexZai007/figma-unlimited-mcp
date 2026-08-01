/**
 * Shared zod fragments and MCP result helpers used by every tool module.
 */

import { z } from "zod";
import { PALETTE_NAMES, isColorLike } from "./palette.js";

/** FigJam shape kinds accepted by `figma.createShapeWithText()`. */
export const SHAPE_TYPES = [
  "SQUARE",
  "ELLIPSE",
  "ROUNDED_RECTANGLE",
  "DIAMOND",
  "TRIANGLE_UP",
  "TRIANGLE_DOWN",
  "PARALLELOGRAM_RIGHT",
  "PARALLELOGRAM_LEFT",
  "TRAPEZOID",
  "PREDEFINED_PROCESS",
  "SHIELD",
  "DOCUMENT_SINGLE",
  "DOCUMENT_MULTIPLE",
  "MANUAL_INPUT",
  "HEXAGON",
  "CHEVRON",
  "PENTAGON",
  "OCTAGON",
  "STAR",
  "PLUS",
  "ARROW_LEFT",
  "ARROW_RIGHT",
  "SUMMING_JUNCTION",
  "OR",
  "SPEECH_BUBBLE",
  "INTERNAL_STORAGE",
  "ENG_DATABASE",
  "ENG_QUEUE",
  "ENG_FILE",
  "ENG_FOLDER",
] as const;

/** Arrow heads a connector endpoint can carry. */
export const STROKE_CAPS = [
  "NONE",
  "ARROW_LINES",
  "ARROW_EQUILATERAL",
  "TRIANGLE_FILLED",
  "DIAMOND_FILLED",
  "CIRCLE_FILLED",
] as const;

/**
 * Languages `figma.createCodeBlock()` highlights, as of the current typings.
 *
 * Figma's own typings warn that entries are added here without a major version
 * bump, so this list is guidance for the model rather than a gate — see
 * `codeLanguageSchema`.
 */
export const CODE_LANGUAGES = [
  "TYPESCRIPT",
  "JAVASCRIPT",
  "PYTHON",
  "GO",
  "RUST",
  "SQL",
  "HTML",
  "CSS",
  "JSON",
  "GRAPHQL",
  "BASH",
  "CPP",
  "RUBY",
  "SWIFT",
  "KOTLIN",
  "DART",
  "PLAINTEXT",
] as const;

const colorHelp =
  `A palette name (${PALETTE_NAMES.join(", ")}) or a hex string like "#FFD966".`;

/** Colour input: a palette name or a hex value. */
export const colorSchema = z
  .string()
  .refine(isColorLike, { message: `Not a colour. ${colorHelp}` })
  .describe(colorHelp);

/**
 * Code-block language. Accepts any string: Figma grows this enum on its own
 * schedule, and rejecting a language it now supports would be worse than
 * passing one through. Unknown values fall back to PLAINTEXT in the plugin.
 */
export const codeLanguageSchema = z
  .string()
  .transform((value) => value.toUpperCase())
  .describe(
    `Syntax highlighting. Known values: ${CODE_LANGUAGES.join(", ")}. ` +
      "Anything Figma does not recognise renders as plain text.",
  );

/** Node id as returned by any read tool. */
export const nodeIdSchema = z
  .string()
  .min(1)
  .describe('Figma node id, e.g. "12:345". Get one from list_nodes or find_nodes.');

/** Optional absolute position on the page. */
export const positionSchema = {
  x: z.number().optional().describe("Absolute x on the page. Defaults to a free spot near the viewport."),
  y: z.number().optional().describe("Absolute y on the page. Defaults to a free spot near the viewport."),
};

/** Optional parent container (a section id). Defaults to the current page. */
export const parentSchema = z
  .string()
  .optional()
  .describe("Id of a SECTION to place this inside. Defaults to the page root.");

/* -------------------------------------------------------------------------- */
/* MCP result helpers                                                          */
/* -------------------------------------------------------------------------- */

export interface McpTextResult {
  content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
  >;
  isError?: boolean;
  [key: string]: unknown;
}

/** Wraps a value as a pretty-printed JSON text result. */
export function jsonResult(value: unknown): McpTextResult {
  return { content: [{ type: "text", text: JSON.stringify(value, null, 2) }] };
}

/** Wraps a plain string result. */
export function textResult(text: string): McpTextResult {
  return { content: [{ type: "text", text }] };
}

/** Wraps a base64 PNG plus a short caption. */
export function imageResult(base64: string, caption: string): McpTextResult {
  return {
    content: [
      { type: "text", text: caption },
      { type: "image", data: base64, mimeType: "image/png" },
    ],
  };
}

/** Wraps an error so the model sees it as a tool failure, not a crash. */
export function errorResult(error: unknown): McpTextResult {
  const message = error instanceof Error ? error.message : String(error);
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * Runs a tool body and converts any thrown error into an MCP error result.
 * Every tool handler is wrapped in this so a bad parameter never kills the
 * server process.
 */
export async function guard(
  fn: () => Promise<McpTextResult>,
): Promise<McpTextResult> {
  try {
    return await fn();
  } catch (error) {
    return errorResult(error);
  }
}
