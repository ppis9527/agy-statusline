// C0 and C1 controls, DEL, and the bidi marks, embeddings, overrides, and isolates:
// U+061C, U+200E-200F, U+202A-202E, U+2066-2069, U+206A-206F. Written as escapes so the
// invisible characters can be read and reviewed.
const CONTROL_AND_BIDI = /[\u0000-\u001F\u007F-\u009F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u206A-\u206F]/g;

/** Untrusted text made safe to print: no escape sequences, controls, or bidi overrides. */
export function sanitizeDisplayText(input: string): string {
  return input
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, '')
    .replace(/\x1B[@-Z\\-_]/g, '')
    .replace(CONTROL_AND_BIDI, '');
}

/** Like sanitizeDisplayText, for several lines of output: line breaks are kept. */
export function sanitizeLines(input: string): string {
  return input.split('\n').map(sanitizeDisplayText).join('\n');
}
