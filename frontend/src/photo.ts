import { applyFilter, cropRect } from "./filters.ts";
import type { Crop } from "./filters.ts";

/** Decodes with the camera's rotation applied. Handles HEIC wherever the browser itself can. */
export async function decode(file: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("This photo could not be opened. Try a JPEG or PNG.");
  }
}

export function draw(canvas: HTMLCanvasElement, source: ImageBitmap, width: number, height: number, crop: Crop, filter: string, strength: number) {
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const g = canvas.getContext("2d", { willReadFrequently: true })!;
  const r = cropRect(source.width, source.height, width / height, crop);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, width, height);
  if (filter !== "none") {
    const data = g.getImageData(0, 0, width, height);
    applyFilter(data.data, width, height, filter, strength);
    g.putImageData(data, 0, 0);
  }
}

export function toJpeg(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The photo could not be saved"))), "image/jpeg", 0.95),
  );
}
