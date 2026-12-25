import assert from "node:assert/strict";
import { test } from "node:test";
import { applyFilter, cropRect, FILTERS, SHAPES } from "../src/filters.ts";

const gradient = () => {
  const px = new Uint8ClampedArray(16 * 16 * 4);
  for (let i = 0; i < 256; i++) px.set([i, 255 - i, (i * 7) % 256, 255], i * 4);
  return px;
};

test("none, unknown ids and zero strength leave the photo untouched", () => {
  for (const [id, strength] of [["none", 1], ["no-such-filter", 1], ["noon", 0]] as const) {
    const px = gradient();
    applyFilter(px, 16, 16, id, strength);
    assert.deepEqual(px, gradient());
  }
});

test("every other filter changes the photo, keeps it opaque and is repeatable", () => {
  for (const f of FILTERS.slice(1)) {
    const [a, b] = [gradient(), gradient()];
    applyFilter(a, 16, 16, f.id);
    applyFilter(b, 16, 16, f.id);
    assert.notDeepEqual(a, gradient(), f.id);
    assert.deepEqual(a, b, f.id);
    assert.ok(a.every((v, i) => i % 4 !== 3 || v === 255), f.id);
  }
});

test("monochrome filters remove colour", () => {
  const px = gradient();
  applyFilter(px, 16, 16, "carbon");
  for (let i = 0; i < px.length; i += 4) assert.ok(Math.abs(px[i]! - px[i + 1]!) <= 1 && Math.abs(px[i]! - px[i + 2]!) <= 1);
});

test("crops keep the asked-for shape and stay inside the picture", () => {
  for (const [w, h] of [[4000, 3000], [3000, 4000], [500, 500], [6000, 1000]] as const) {
    for (const s of SHAPES) {
      for (const crop of [{ cx: 0.5, cy: 0.5, zoom: 1 }, { cx: 0, cy: 1, zoom: 3 }, { cx: 1, cy: 0, zoom: 1.5 }]) {
        const r = cropRect(w, h, s.width / s.height, crop);
        assert.ok(Math.abs(r.w / r.h - s.width / s.height) < 1e-6);
        assert.ok(r.x >= 0 && r.y >= 0 && r.x + r.w <= w + 1e-6 && r.y + r.h <= h + 1e-6);
      }
    }
  }
});
