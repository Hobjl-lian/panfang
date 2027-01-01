/** 坐标以高亮镂空的外边缘为准，卡片只占一侧的空白。 */
export function spotlightLayout(x: number, y: number, w: number, h: number, vw: number, vh: number) {
  const landscape = vw > vh && vh <= 480;
  const edge = landscape ? 8 : 20;
  const gap = landscape ? 12 : 16;
  const left = x - edge - gap;
  const right = vw - x - w - edge - gap;
  const above = y - edge - gap;
  const below = vh - y - h - edge - gap;
  const side = Math.max(left, right);
  if (side >= 200 && (landscape || Math.max(above, below) < 180)) {
    const width = Math.min(340, side);
    return {
      width, left: right >= left ? x + w + gap : x - gap - width,
      top: "50%", transform: "translateY(calc(-50% + var(--shift, 0px)))", maxHeight: vh - 2 * edge,
      arrowSide: right >= left ? "left" : "right",
      // 侧放卡片尽量与目标同高，CSS 按实际卡高限制移动范围，剩余偏移由箭头补齐。
      arrowOffset: y + h / 2 - vh / 2,
    };
  }
  const wide = landscape && Math.max(above, below) < 180;
  const width = Math.min(wide ? 680 : 340, vw - edge * 2);
  const bounds = { width, left: (vw - width) / 2, arrowOffset: x + w / 2 - vw / 2 };
  return below >= 230 || below >= above
    ? { ...bounds, top: y + h + gap, maxHeight: Math.max(0, below), arrowSide: "top" }
    : { ...bounds, bottom: vh - y + gap, maxHeight: Math.max(0, above), arrowSide: "bottom" };
}
