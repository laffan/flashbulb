import type { DecayProfile } from "./profile.ts";

const HOUR = 3_600_000;
type Schedule = DecayProfile["schedule"];

/** Wait, in hours, immediately before `step` (1-based), ignoring jitter. */
export function intervalHours(schedule: Schedule, step: number): number {
  return schedule.firstStepHours * schedule.growth ** (step - 1);
}

/** When the step after `completedStep` is due, or null when the memory has finished degrading. */
export function nextDecayAt(
  schedule: Schedule,
  completedStep: number,
  from: number,
  random: () => number = Math.random,
): number | null {
  if (completedStep >= schedule.maxSteps) return null;
  const jitter = 1 + (random() * 2 - 1) * schedule.jitter;
  return Math.round(from + intervalHours(schedule, completedStep + 1) * HOUR * jitter);
}

/** Linear ramp from severity.start at step 1 to severity.end at the last step. */
export function severityAt(profile: Pick<DecayProfile, "schedule" | "severity">, step: number): number {
  const { start, end } = profile.severity;
  const last = profile.schedule.maxSteps;
  const t = last <= 1 ? 1 : Math.min(1, Math.max(0, (step - 1) / (last - 1)));
  return start + (end - start) * t;
}

/** The whole life of a memory under this profile, for previewing a schedule. */
export function timeline(profile: Pick<DecayProfile, "schedule" | "severity">) {
  let hours = 0;
  return Array.from({ length: profile.schedule.maxSteps }, (_, i) => {
    hours += intervalHours(profile.schedule, i + 1);
    return { step: i + 1, hours, severity: severityAt(profile, i + 1) };
  });
}

export function formatAge(hours: number): string {
  const units: [number, string][] = [[24 * 365, "year"], [24 * 30, "month"], [24, "day"], [1, "hour"], [1 / 60, "minute"]];
  for (const [size, name] of units) {
    if (hours >= size) {
      const n = Math.round((hours / size) * 10) / 10;
      const shown = n >= 10 ? Math.round(n) : n;
      return `${shown} ${name}${shown === 1 ? "" : "s"}`;
    }
  }
  return "moments";
}
