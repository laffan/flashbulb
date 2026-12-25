import type { ImageBytes } from "@flashbulb/engine";
import type { Run } from "./Bench.tsx";
import { saveFolder } from "./native.ts";

/** A folder with every picture and one JSON file recording how each was made. */
export function exportRun(run: Run): Promise<string | null> {
  const pad = (n: number) => String(n).padStart(2, "0");
  const at = run.startedAt;
  const name = `flashbulb-run-${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
  const extension = (image: ImageBytes) => (image.mime === "image/png" ? "png" : "jpg");
  const pictures = run.moments.map((m) => ({ name: `step-${pad(m.step)}.${extension(m.image)}`, bytes: m.image.bytes }));
  const record = {
    startedAt: at.toISOString(),
    profile: run.profile,
    steps: run.moments.map(({ image, ...m }, i) => ({ ...m, image: pictures[i]!.name, width: image.width, height: image.height })),
    failure: run.failure,
  };
  return saveFolder(name, [...pictures, { name: "run.json", bytes: new TextEncoder().encode(JSON.stringify(record, null, 2)) }]);
}
