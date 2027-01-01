import { rotateVec } from "../tauri.ts";

export function previewSize(width: number, height: number, maxSide: number) {
  const k = Math.min(1, maxSide / Math.max(width, height));
  if (k >= 1) return null;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

export function dragPosition(
  start: { x: number; y: number; dx: number; dy: number },
  clientX: number, clientY: number, scale: number, rotation: number,
) {
  const r = rotateVec((clientX - start.x) * scale, (clientY - start.y) * scale, rotation ? -rotation : 0);
  return { dx: start.dx + r.x, dy: start.dy + r.y };
}
