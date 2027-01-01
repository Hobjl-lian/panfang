import { test } from "node:test";
import assert from "node:assert/strict";
import { dragPosition, previewSize } from "./wallpaperPreviewMath.ts";

test("缩图不放大，等比取整且短边至少保留一个像素", () => {
  assert.equal(previewSize(500, 1200, 1200), null);
  assert.deepEqual(previewSize(4000, 3000, 2048), { width: 2048, height: 1536 });
  assert.deepEqual(previewSize(1, 4000, 1200), { width: 1, height: 1200 });
});

test("按画布比例反旋转拖动，累计原位移", () => {
  const start = { x: 10, y: 10, dx: 1, dy: -2 };
  assert.deepEqual(dragPosition(start, 30, 20, 2, 0), { dx: 41, dy: 18 });
  const moved = dragPosition(start, 30, 20, 2, 90);
  assert.ok(Math.abs(moved.dx - 21) < 1e-8);
  assert.equal(moved.dy, -42);
});
