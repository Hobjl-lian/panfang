/** 多图轨道的第 0、N+1 格是过渡页。指示器和焦点始终对应原图。 */
export function bannerIndex(slot: number, total: number) {
  return total < 2 ? 0 : (slot - 1 + total) % total;
}

/** 到达过渡页就回到原图。新手势打断吸附时，先完成上一手已确定的跨界翻页。 */
export function bannerLoopSlot(left: number, width: number, total: number, interrupted = false, target?: number) {
  if (!width || total < 2) return;
  const slot = interrupted && target !== undefined ? target : Math.round(left / width);
  if (slot !== 0 && slot !== total + 1) return;
  if (!interrupted && Math.abs(left - slot * width) > 1) return;
  return bannerIndex(slot, total) + 1;
}

export function bannerTarget(index: number, next: number, total: number) {
  if (total < 2) return 0;
  // 点首尾指示器时优先跨边界。两张图时，保留点击和方向键各自指定的方向。
  if (total > 2 && index === 0 && next === total - 1) return 0;
  if (total > 2 && index === total - 1 && next === 0) return total + 1;
  return next + 1;
}
