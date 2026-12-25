import { createReadStream } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import sharp from "sharp";
import { DRAWING_SVG } from "../engine/index.ts";
import type { ImageBytes } from "../engine/index.ts";
import type { Keys } from "./crypto.ts";
import { newId } from "./crypto.ts";

/** Implement this against S3 or similar to move photos off local disk. */
export interface Storage {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer>;
  stream(key: string): Readable;
  remove(key: string): Promise<void>;
}

export class DiskStorage implements Storage {
  private readonly root: string;
  constructor(root: string) {
    this.root = root;
  }
  private path(key: string) {
    return join(this.root, key.slice(0, 2), key);
  }
  async put(key: string, data: Buffer) {
    await mkdir(dirname(this.path(key)), { recursive: true });
    await writeFile(this.path(key), data);
  }
  get(key: string) {
    return readFile(this.path(key));
  }
  stream(key: string) {
    return createReadStream(this.path(key));
  }
  async remove(key: string) {
    await rm(this.path(key), { force: true });
  }
}

const KEY = /^[A-Za-z0-9_-]{16}(\.t)?\.jpg$/;
const DAY = 86_400_000;
const MAX_EDGE = 1536;
const THUMB_EDGE = 480;
const JPEG = { quality: 92, chromaSubsampling: "4:4:4" } as const;

const thumbKey = (key: string) => key.replace(/\.jpg$/, ".t.jpg");

/** Stores photos as a full-size JPEG plus a thumbnail, and hands out signed links to them. */
export class Media {
  private readonly storage: Storage;
  private readonly keys: Keys;

  constructor(storage: Storage, keys: Keys) {
    this.storage = storage;
    this.keys = keys;
  }

  /**
   * Re-encodes, which also drops EXIF (including GPS). `fit` forces exact dimensions, so a
   * model that answers in a different size does not make the photo jump about in the feed.
   */
  async save(input: Uint8Array, fit?: { width: number; height: number }) {
    const image = sharp(input, { limitInputPixels: 60_000_000 }).rotate().flatten({ background: "#fff" });
    const { data, info } = await (
      fit
        ? image.resize(fit.width, fit.height, { fit: "cover" })
        : image.resize(MAX_EDGE, MAX_EDGE, { fit: "inside", withoutEnlargement: true })
    ).jpeg(JPEG).toBuffer({ resolveWithObject: true });
    const thumb = await sharp(data).resize(THUMB_EDGE, THUMB_EDGE, { fit: "outside", withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
    const key = `${newId()}.jpg`;
    await this.storage.put(key, data);
    await this.storage.put(thumbKey(key), thumb);
    return { key, width: info.width, height: info.height };
  }

  async load(key: string, size: { width: number; height: number }): Promise<ImageBytes> {
    return { bytes: await this.storage.get(key), mime: "image/jpeg", ...size };
  }

  async remove(keys: string[]) {
    await Promise.all(keys.flatMap((k) => [this.storage.remove(k), this.storage.remove(thumbKey(k))]));
  }

  /** Links last one to two days and are identical within a day, so browsers can cache them. */
  url(key: string, thumb = false): string {
    const name = thumb ? thumbKey(key) : key;
    const expires = (Math.floor(Date.now() / DAY) + 2) * DAY;
    return `/media/${name}?e=${expires}&s=${this.keys.sign(`${name}:${expires}`)}`;
  }

  open(name: string, expires: string, signature: string): Readable | null {
    if (!KEY.test(name) || !(Number(expires) > Date.now()) || !this.keys.verify(`${name}:${expires}`, signature)) return null;
    return this.storage.stream(name);
  }
}

/** Stand-in for an image model: fades colour, softens, and smears a patch over. */
export async function simulateImage(image: ImageBytes, severity: number): Promise<ImageBytes> {
  const { width, height } = image;
  const w = Math.max(8, Math.round(width * (0.12 + 0.18 * severity)));
  const h = Math.max(8, Math.round(height * (0.12 + 0.18 * severity)));
  const left = Math.floor(Math.random() * (width - w));
  const top = Math.floor(Math.random() * (height - h));
  const base = sharp(image.bytes).resize(width, height, { fit: "fill" });
  const patch = await base.clone().extract({ left, top, width: w, height: h }).blur(Math.max(4, w / 6)).png().toBuffer();
  const bytes = await base
    .composite([{ input: patch, left, top }])
    .toBuffer()
    .then((b) => sharp(b).modulate({ saturation: 1 - 0.35 * severity }).blur(0.5 + severity * 1.2).jpeg(JPEG).toBuffer());
  return { bytes, mime: "image/jpeg", width, height };
}

export async function testDrawing(): Promise<ImageBytes> {
  return { bytes: await sharp(Buffer.from(DRAWING_SVG)).jpeg({ quality: 90 }).toBuffer(), mime: "image/jpeg", width: 1024, height: 1024 };
}
