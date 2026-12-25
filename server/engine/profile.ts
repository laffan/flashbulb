import { z } from "zod";

// Otherwise Zod tests whether it may generate code, which a strict content security policy reports as a violation.
z.config({ jitless: true });

/**
 * A decay profile is the complete, portable description of how memories degrade:
 * when, how strongly, in which ways, through which model, with which words.
 * The admin page and the testbed both read and write this document.
 */

const params = z.record(z.string(), z.unknown());

export const operationSchema = z.object({
  id: z.string().regex(/^[a-z0-9_]+$/, "use lowercase letters, digits and underscores"),
  label: z.string().min(1).max(80),
  target: z.enum(["image", "caption", "location", "comment"]),
  enabled: z.boolean(),
  /** Chance that this operation fires on a given step (per comment, for comments). */
  probability: z.number().min(0).max(1),
  /** First step at which it may fire. */
  fromStep: z.number().int().min(1),
  instruction: z.string().min(1).max(4000),
});

export const profileSchema = z
  .object({
    format: z.literal(1),
    name: z.string().min(1).max(80),
    schedule: z.object({
      /** Hours between posting and the first step. */
      firstStepHours: z.number().positive().max(24 * 365),
      /** Each wait is the previous one times this. >1 slows down over time, 1 is steady, <1 accelerates. */
      growth: z.number().min(0.1).max(20),
      /** 0 = exact; 0.25 = each wait varies by up to ±25%. */
      jitter: z.number().min(0).max(0.9),
      maxSteps: z.number().int().min(1).max(100),
    }),
    severity: z.object({
      start: z.number().min(0).max(1),
      end: z.number().min(0).max(1),
    }),
    /**
     * previous: each step degrades the last degraded version, so errors compound.
     * original: each step starts again from the untouched original at a higher severity.
     */
    source: z.enum(["previous", "original"]),
    maxCommentsPerStep: z.number().int().min(0).max(100),
    image: z.object({
      connection: z.string().min(1),
      model: z.string(),
      prompt: z.string().min(1).max(20000),
      params,
    }),
    text: z.object({
      connection: z.string().min(1),
      model: z.string(),
      system: z.string().max(20000),
      prompt: z.string().min(1).max(20000),
      params,
    }),
    operations: z.array(operationSchema).max(100),
  })
  .superRefine((profile, ctx) => {
    const seen = new Set<string>();
    profile.operations.forEach((op, i) => {
      if (seen.has(op.id)) {
        ctx.addIssue({ code: "custom", path: ["operations", i, "id"], message: `duplicate id "${op.id}"` });
      }
      seen.add(op.id);
    });
  });

export type DecayProfile = z.infer<typeof profileSchema>;
export type Operation = z.infer<typeof operationSchema>;

export function parseProfile(input: unknown): DecayProfile {
  return profileSchema.parse(input);
}

/** Flattens a zod failure into one readable line per problem. */
export function describeIssues(error: unknown): string {
  if (error instanceof z.ZodError) {
    return error.issues.map((i) => `${i.path.join(".") || "document"}: ${i.message}`).join("\n");
  }
  return error instanceof Error ? error.message : String(error);
}
