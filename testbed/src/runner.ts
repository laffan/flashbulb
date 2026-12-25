import { planStep, ProviderError, runImageTask, runTextTask, timeline } from "@flashbulb/engine";
import type { DecayProfile, Host, ImageBytes, Task } from "@flashbulb/engine";

/** What a person shared, or what has become of it. */
export interface Memory {
  image: ImageBytes;
  caption: string;
  location: string;
  comments: { id: string; body: string }[];
}

export interface Call extends Task {
  status: "ok" | "refused" | "error";
  error: string | null;
  ms: number;
}

export interface Moment extends Memory {
  /** 0 is the original. */
  step: number;
  calls: Call[];
}

export interface BenchHost extends Host {
  /** Forces a model's answer back to the photo's own size, as the server does before storing it. */
  normalise: (bytes: Uint8Array, mime: string, width: number, height: number) => Promise<ImageBytes>;
}

export interface StepOptions {
  /** Run exactly these operations instead of leaving it to chance. */
  force?: string[];
  signal?: AbortSignal;
  onCall?: (call: Call) => void;
}

export type StepOutcome = { ok: true; moment: Moment } | { ok: false; calls: Call[]; error: string };

/**
 * One step, following the same rules as the server's decayPost: every call must succeed or
 * nothing changes, except that a refusal leaves only that one item as it was.
 */
export async function runStep(profile: DecayProfile, original: Memory, current: Memory, step: number, host: BenchHost, options: StepOptions = {}): Promise<StepOutcome> {
  const tasks = planStep(profile, step, {
    ageHours: timeline(profile)[step - 1]?.hours ?? 0,
    caption: { original: original.caption, current: current.caption },
    location: { original: original.location, current: current.location },
    comments: current.comments.map((c) => ({ id: c.id, current: c.body, original: original.comments.find((o) => o.id === c.id)?.body ?? c.body })),
  }, { force: options.force });

  const moment: Moment = { ...current, step, comments: [...current.comments], calls: [] };
  const abortable: BenchHost = { ...host, fetch: (input, init) => host.fetch(input, { ...init, signal: either(init?.signal, options.signal) }) };
  for (const task of tasks) {
    if (options.signal?.aborted) return { ok: false, calls: moment.calls, error: "Stopped" };
    const started = performance.now();
    const record = (status: Call["status"], error: string | null) => {
      const call = { ...task, status, error, ms: Math.round(performance.now() - started) };
      moment.calls.push(call);
      options.onCall?.(call);
    };
    try {
      if (task.target === "image") {
        const input = task.source === "original" ? original.image : current.image;
        const output = await runImageTask(task, input, abortable);
        moment.image = await host.normalise(output.bytes, output.mime, input.width, input.height);
      } else {
        const text = await runTextTask(task, abortable);
        if (task.target === "comment") moment.comments = moment.comments.map((c) => (c.id === task.commentId ? { ...c, body: text } : c));
        else moment[task.target] = text;
      }
      record("ok", null);
    } catch (e) {
      const message = options.signal?.aborted ? "Stopped" : e instanceof Error ? e.message : String(e);
      const refused = e instanceof ProviderError && e.refused;
      record(refused ? "refused" : "error", message);
      if (!refused) return { ok: false, calls: moment.calls, error: message };
    }
  }
  return { ok: true, moment };
}

/** AbortSignal.any, which older versions of macOS lack. */
function either(a: AbortSignal | null | undefined, b: AbortSignal | undefined): AbortSignal | undefined {
  if (!a || !b) return a ?? b;
  const both = new AbortController();
  for (const s of [a, b]) {
    if (s.aborted) both.abort(s.reason);
    else s.addEventListener("abort", () => both.abort(s.reason), { once: true });
  }
  return both.signal;
}
