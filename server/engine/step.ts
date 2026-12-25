import type { DecayProfile, Operation } from "./profile.ts";
import { render, severityWord } from "./prompts.ts";
import { editImage, rewriteText } from "./providers/index.ts";
import { formatAge, severityAt } from "./schedule.ts";
import { ProviderError } from "./types.ts";
import type { Host, ImageBytes, Target, TextTarget } from "./types.ts";

export const TEXT_LIMITS: Record<TextTarget, number> = { caption: 2200, location: 120, comment: 1000 };

export interface TextPair {
  original: string;
  current: string;
}

/** One remembered thing: a photo with its words. */
export interface Artifact {
  ageHours: number;
  caption: TextPair;
  location: TextPair;
  comments: (TextPair & { id: string })[];
}

/** One model call, fully resolved: everything needed to run it and to log it. */
export interface Task {
  target: Target;
  commentId: string | null;
  operations: string[];
  severity: number;
  connection: string;
  model: string;
  params: Record<string, unknown>;
  system: string;
  prompt: string;
  /** Input text; empty for images. */
  text: string;
  source: DecayProfile["source"];
}

export interface PlanOptions {
  random?: () => number;
  /** Run exactly these operations, ignoring enabled/probability/fromStep. Used by the testbed. */
  force?: string[];
}

/**
 * Decides what happens at one step. Pure apart from `random`.
 * All image operations that fire are combined into a single image call.
 * Text tasks come first: they are cheap, so if one fails no image call has been paid for.
 */
export function planStep(profile: DecayProfile, step: number, artifact: Artifact, options: PlanOptions = {}): Task[] {
  const random = options.random ?? Math.random;
  const severity = severityAt(profile, step);
  const pick = (pair: TextPair) => (profile.source === "original" ? pair.original : pair.current);

  const fires = (op: Operation) =>
    options.force
      ? options.force.includes(op.id)
      : op.enabled && step >= op.fromStep && random() < op.probability;
  const firing = (target: Target) => profile.operations.filter((op) => op.target === target && fires(op));

  const common = {
    severity: `${Math.round(severity * 100)}%`,
    severity_word: severityWord(severity),
    step,
    max_steps: profile.schedule.maxSteps,
    age: formatAge(artifact.ageHours),
    caption: pick(artifact.caption),
    location: pick(artifact.location),
  };
  const list = (ops: Operation[]) => ops.map((op) => `- ${render(op.instruction, common)}`).join("\n");

  const textTask = (target: TextTarget, pair: TextPair, commentId: string | null): Task | null => {
    const text = pick(pair);
    if (!text.trim()) return null;
    const ops = firing(target);
    if (ops.length === 0) return null;
    const vars = { ...common, kind: target, text, instructions: list(ops) };
    return {
      target,
      commentId,
      operations: ops.map((o) => o.id),
      severity,
      connection: profile.text.connection,
      model: profile.text.model,
      params: profile.text.params,
      system: render(profile.text.system, vars),
      prompt: render(profile.text.prompt, vars),
      text,
      source: profile.source,
    };
  };

  const tasks: (Task | null)[] = [
    textTask("caption", artifact.caption, null),
    textTask("location", artifact.location, null),
  ];

  const comments = artifact.comments
    .map((c) => textTask("comment", c, c.id))
    .filter((t) => t !== null);
  for (let i = comments.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [comments[i], comments[j]] = [comments[j]!, comments[i]!];
  }
  tasks.push(...comments.slice(0, profile.maxCommentsPerStep));

  const imageOps = firing("image");
  if (imageOps.length > 0) {
    tasks.push({
      target: "image",
      commentId: null,
      operations: imageOps.map((o) => o.id),
      severity,
      connection: profile.image.connection,
      model: profile.image.model,
      params: profile.image.params,
      system: "",
      prompt: render(profile.image.prompt, { ...common, instructions: list(imageOps) }),
      text: "",
      source: profile.source,
    });
  }
  return tasks.filter((t) => t !== null);
}

function resolve(task: Task, host: Host) {
  const connection = host.connection(task.connection);
  if (!connection) throw new ProviderError(`No connection named "${task.connection}"`);
  return connection;
}

export async function runTextTask(task: Task, host: Host): Promise<string> {
  const raw = await rewriteText(resolve(task, host), task, host);
  const text = cleanText(raw, task.text);
  if (!text) throw new ProviderError("Model returned no text");
  return text.slice(0, TEXT_LIMITS[task.target as TextTarget]);
}

export async function runImageTask(task: Task, image: ImageBytes, host: Host): Promise<Omit<ImageBytes, "width" | "height">> {
  return editImage(resolve(task, host), { ...task, image }, host);
}

/** Models often wrap a rewrite in quotes the original did not have. */
export function cleanText(output: string, input: string): string {
  const text = output.trim();
  for (const [open, close] of [['"', '"'], ["“", "”"], ["'", "'"], ["`", "`"]] as const) {
    if (text.length > 1 && text.startsWith(open) && text.endsWith(close) && !input.trim().startsWith(open)) {
      return text.slice(1, -1).trim();
    }
  }
  return text;
}
