import { z } from "zod";
import type { Db } from "./db.ts";

export const settingsSchema = z.object({
  /** Master switch for scheduled degradation. Off until an admin has reviewed the profile. */
  decayEnabled: z.boolean(),
  /** Ceiling on calls to real models in any 24 hours, as a cost guard. Manual steps are exempt. */
  dailyCallLimit: z.number().int().min(0).max(1_000_000),
  registration: z.enum(["open", "code", "closed"]),
  registrationCode: z.string().max(100),
  /** How participants reach the project team. Shown at login and in their settings. */
  contact: z.string().max(300),
  consentTitle: z.string().min(1).max(200),
  consentText: z.string().min(1).max(50_000),
  /** Raising this asks every participant to agree again before continuing. */
  consentVersion: z.number().int().min(1),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  decayEnabled: false,
  dailyCallLimit: 200,
  registration: "open",
  registrationCode: "",
  contact: "",
  consentTitle: "Before you start",
  consentText: `PLACEHOLDER: replace with the wording your review board approves.

Flashbulb is a research and art project about how digital memories might fade the way human ones do.

What will happen to your posts. Photos, captions, locations and comments that you share here will be altered over time by AI systems. Objects may disappear, faces may shift, and words may change, including words shown under your name. You will not be told when a change happens. Keep your own copy of anything you want to preserve.

Who handles your data. To make these changes, your photos and text may be sent to third-party AI companies. The project team can see everything you post, including the original version.

Other people. Only post photos of people who are happy to be part of this.

Leaving. You can delete any post, or your whole account, at any time. That permanently removes the originals and every altered version from this server.

You must be 18 or older to take part.`,
  consentVersion: 1,
};

export function getSettings(db: Db): Settings {
  const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
  const stored = Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value)]));
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function saveSettings(db: Db, settings: Settings): void {
  const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
  db.transaction(() => {
    for (const [k, v] of Object.entries(settings)) put.run(k, JSON.stringify(v));
  })();
}
