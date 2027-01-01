import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { spotlightLayout } from "./spotlightLayout.ts";
import { SPOTLIGHT_STEPS } from "./spotlightSteps.ts";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("横屏矮窗口优先左右避让，通栏目标与竖屏按剩余高度限制说明卡", () => {
  for (const [vw, vh, x, y, w, h, side] of [
    [740, 320, 280, 90, 140, 54, true], [640, 300, 480, 208, 100, 58, true],
    [720, 320, 24, 80, 672, 168, false], [320, 568, 16, 200, 288, 170, false],
    [390, 844, 110, 758, 70, 54, false],
  ]) {
    const box = spotlightLayout(x, y, w, h, vw, vh);
    const top = side ? (vh - box.maxHeight) / 2 : box.top ?? vh - box.bottom - box.maxHeight;
    assert.ok(box.maxHeight > 0 && top >= 0 && top + box.maxHeight <= vh);
    assert.ok(box.left >= 0 && box.left + box.width <= vw);
    assert.equal(box.left >= x + w || box.left + box.width <= x, side);
    if (!side) assert.ok(top + box.maxHeight <= y || top >= y + h);
  }
});

test("导览箭头朝向目标，偏移以目标和卡片的中心为准", () => {
  for (const [vw, vh, x, y, w, h, direction] of [
    [390, 844, 95, 56, 200, 54, "top"],
    [390, 844, 110, 758, 70, 54, "bottom"],
    [740, 320, 80, 64, 140, 54, "left"],
    [640, 300, 480, 208, 100, 58, "right"],
  ]) {
    const box = spotlightLayout(x, y, w, h, vw, vh);
    assert.equal(box.arrowSide, direction);
    if (direction === "top" || direction === "bottom") {
      assert.equal(box.left + box.width / 2 + box.arrowOffset, x + w / 2);
    } else {
      assert.equal(vh / 2 + box.arrowOffset, y + h / 2);
    }
  }
});

test("首页导览对应五个入口，底栏定位包含图标和文字的按钮", () => {
  assert.deepEqual(SPOTLIGHT_STEPS.map(step => step.id), ["device", "paid", "creative", "market", "manage"]);
  for (const step of SPOTLIGHT_STEPS) {
    assert.equal(step.selector, `[data-tour="${step.id}"]`);
    assert.ok(step.icon);
  }
  assert.match(SPOTLIGHT_STEPS[2].desc, /视频表盘.*景深表盘.*相册表盘/);
  assert.match(SPOTLIGHT_STEPS[4].title, /设备/);
  assert.match(read("components/AppOverlays.tsx"), /import \{ SPOTLIGHT_STEPS \} from "\.\.\/app\/spotlightSteps"/);
  const bar = read("components/MainTabBar.tsx");
  assert.match(bar, /<button[^>]*className="pf-tab-item"[^>]*data-tour=\{key === "market" \|\| key === "manage"/);
  assert.doesNotMatch(bar, /<span[^>]*data-tour=/);
});

test("关于页备案链接保留 44px 和原留白，再叠加三键导航安全区", () => {
  const page = read("pages/AboutPages.tsx");
  assert.match(page, /aboutScroll.ref[^>]*pb-\[calc\(1rem\+var\(--pf-bottom-inset\)\)\]/);
  assert.match(page, /inline-flex min-h-11[^>]*>\s*\{APP_BEIAN_NO\}/);
  assert.match(read("index.css"), /--pf-bottom-inset: max\(var\(--pf-nav-h, 0px\), env\(safe-area-inset-bottom, 0px\)\)/);
});

test("搜索沿用全站输入下限，窄屏短提示，筛选与分区共用 44px 按钮", () => {
  const css = read("pages/MarketBrowser.css");
  assert.doesNotMatch(css, /--pf-input-font-size/);
  assert.match(read("index.css"), /max\(16px, var\(--pf-fs-16\)\)/);
  assert.match(read("pages/MarketBrowser.tsx"), /compactSearch \? "搜索作品"/);
  assert.match(css, /market-options \[role=group\] button \{[^}]+height:44px/);
  assert.match(read("pages/MarketRanking.tsx"), /className="market-options"/);
  assert.match(read("SpotlightTour.tsx"), /min-h-11 min-w-11[^>]*>\s*跳过/);
  assert.match(read("VideoWatchface.tsx"), /min-h-11[^{}]*\$\{\s*quality === level.key/);
});

test("精选货架自由横滑，顶部横幅仍逐页吸附", () => {
  const css = read("pages/MarketBrowser.css");
  assert.doesNotMatch(css, /\.market-shelf\b[^{]*\{[^}]*(?:scroll-snap-|scroll-padding-inline)/);
  assert.match(css, /\.market-rail \.banner-track\s*\{[^}]*scroll-snap-type:\s*x mandatory/);
  assert.match(css, /\.market-rail \.market-poster\s*\{[^}]*scroll-snap-align:\s*start/);
});

test("横幅分页独立占位，展柜圆点紧凑排列并扩展点击范围，弹窗沿用原取消操作", () => {
  assert.match(read("pages/MarketBrowser.css"), /\.market-rail \.promo-index button \{[^}]+flex:0 0 auto; height:28px; min-width:0; padding-inline:3px;/);
  const css = read("components/MarketCollection.css");
  assert.match(css, /\.pf-c-dots \{[^}]*gap: 5px;\s*height: 18px/);
  assert.match(css, /button\.pf-c-dot \{[^}]*height: 5px;\s*width: 5px/);
  assert.match(css, /button\.pf-c-dot::after \{[^}]*position: absolute;\s*inset: -6px -3px/);
  assert.match(css, /button\.pf-c-dot\.is-active \{\s*width: 14px/);
  assert.match(css, /button\.pf-c-dot\.is-edge \{\s*transform: scale\(0\.72\);\s*opacity: 0\.65/);
  const overlays = read("components/AppOverlays.tsx");
  assert.ok(overlays.includes("<SheetHeader onClose={cancelInstallPicker}>"));
  assert.ok(overlays.includes("<SheetHeader id={marketOwnedAskTitleId} onClose={() => setMarketOwnedAsk(false)}>"));
});
