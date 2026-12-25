/** {{placeholder}} templating shared by prompts and the generic HTTP connection. */

export const IMAGE_VARIABLES = ["instructions", "severity", "severity_word", "step", "max_steps", "age", "caption", "location"];
export const TEXT_VARIABLES = ["kind", "text", ...IMAGE_VARIABLES];

const PLACEHOLDER = /\{\{\s*([a-z0-9_]+)\s*\}\}/g;

export function render(template: string, vars: Record<string, string | number>): string {
  return template.replace(PLACEHOLDER, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** Placeholders in a template that nothing will fill in: almost always a typo. */
export function unknownVariables(template: string, known: string[]): string[] {
  const found = [...template.matchAll(PLACEHOLDER)].map((m) => m[1]!);
  return [...new Set(found.filter((v) => !known.includes(v)))];
}

export function severityWord(severity: number): string {
  if (severity < 0.2) return "barely perceptible";
  if (severity < 0.4) return "slight";
  if (severity < 0.6) return "noticeable";
  if (severity < 0.8) return "strong";
  return "severe";
}
