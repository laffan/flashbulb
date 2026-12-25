import { DRAWING_SVG } from "@flashbulb/engine";
import type { ImageBytes } from "@flashbulb/engine";
import { shapeFor } from "@flashbulb/frontend/filters.ts";
import { decode, draw, toJpeg } from "@flashbulb/frontend/photo.ts";

const CENTRED = { cx: 0.5, cy: 0.5, zoom: 1 };

async function read(canvas: HTMLCanvasElement): Promise<ImageBytes> {
  const blob = await toJpeg(canvas);
  return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/jpeg", width: canvas.width, height: canvas.height };
}

async function resized(file: Blob, width?: number, height?: number): Promise<ImageBytes> {
  const source = await decode(file);
  const shape = shapeFor(source.width / source.height);
  const canvas = document.createElement("canvas");
  draw(canvas, source, width ?? shape.width, height ?? shape.height, CENTRED, "none", 0);
  source.close();
  return read(canvas);
}

/** Crops and scales a photo the way the app does when someone shares it without touching anything. */
export const prepare = (file: Blob) => resized(file);

export const normalise = (bytes: Uint8Array, mime: string, width: number, height: number) =>
  resized(new Blob([bytes as BlobPart], { type: mime }), width, height);

/** The picture used to test connections. WebKit cannot decode SVG with createImageBitmap, hence the element. */
export async function drawing(): Promise<ImageBytes> {
  const image = new Image();
  image.src = `data:image/svg+xml,${encodeURIComponent(DRAWING_SVG)}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  canvas.getContext("2d")!.drawImage(image, 0, 0);
  return read(canvas);
}

/** Resembles the server's stand-in for an image model: fades the colours and smears one patch. */
export async function simulateImage(image: ImageBytes, severity: number): Promise<ImageBytes> {
  const { width, height } = image;
  const source = await decode(new Blob([image.bytes as BlobPart], { type: image.mime }));
  const canvas = document.createElement("canvas");
  draw(canvas, source, width, height, CENTRED, "none", 0);
  source.close();
  const g = canvas.getContext("2d")!;

  const w = Math.max(8, Math.round(width * (0.12 + 0.18 * severity)));
  const h = Math.max(8, Math.round(height * (0.12 + 0.18 * severity)));
  const x = Math.floor(Math.random() * (width - w));
  const y = Math.floor(Math.random() * (height - h));
  // Shrinking and enlarging blurs everywhere; canvas filters do nothing in WebKit.
  const tiny = document.createElement("canvas");
  tiny.width = tiny.height = 6;
  tiny.getContext("2d")!.drawImage(canvas, x, y, w, h, 0, 0, 6, 6);
  g.drawImage(tiny, 0, 0, 6, 6, x, y, w, h);

  const data = g.getImageData(0, 0, width, height);
  const px = data.data;
  const keep = 1 - 0.35 * severity;
  for (let i = 0; i < px.length; i += 4) {
    const grey = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
    for (let k = i; k < i + 3; k++) px[k] = grey + (px[k]! - grey) * keep;
  }
  g.putImageData(data, 0, 0);
  return read(canvas);
}

const urls = new WeakMap<ImageBytes, string>();

/** An address for showing an image, made once per image. */
export function urlOf(image: ImageBytes): string {
  let url = urls.get(image);
  if (!url) urls.set(image, (url = URL.createObjectURL(new Blob([image.bytes as BlobPart], { type: image.mime }))));
  return url;
}

export function release(image: ImageBytes) {
  const url = urls.get(image);
  if (url) URL.revokeObjectURL(url);
  urls.delete(image);
}
