import type { FastifyRequest } from "fastify";
import sharp from "sharp";
import { HttpError } from "./http.ts";

/** Reads a multipart request holding one image and some text fields. */
export async function readUpload(req: FastifyRequest): Promise<{ image: Buffer; fields: Record<string, string> }> {
  if (!req.isMultipart()) throw new HttpError(400, "Expected a photo upload", "invalid");
  const fields: Record<string, string> = {};
  let image: Buffer | null = null;
  for await (const part of req.parts()) {
    if (part.type === "file") image = await part.toBuffer();
    else fields[part.fieldname] = String(part.value);
  }
  if (!image?.length) throw new HttpError(400, "No photo was attached", "invalid");
  const format = await sharp(image).metadata().then((m) => m.format, () => null);
  if (!format || !["jpeg", "png", "webp"].includes(format)) {
    throw new HttpError(415, "Photos must be JPEG, PNG or WebP", "bad_image");
  }
  return { image, fields };
}
