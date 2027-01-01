import { test } from "node:test";
import assert from "node:assert/strict";
import { bannerIndex, bannerLoopSlot, bannerTarget } from "./bannerRail.ts";

test("空轨和单图不创建过渡页", () => {
  for (const total of [0, 1]) {
    assert.equal(bannerIndex(0, total), 0);
    assert.equal(bannerTarget(0, 1, total), 0);
  }
});

test("连续前进和后退始终只走一格，首尾过渡页还原到对应原图", () => {
  for (const total of [2, 3, 8]) {
    for (let i = 0; i < total; i++) {
      for (const step of [-1, 1]) {
        const slot = bannerTarget(i, i + step, total);
        assert.equal(slot, i + 1 + step);
        const logical = bannerIndex(slot, total);
        assert.equal(logical, (i + step + total) % total);
        assert.equal(bannerIndex(logical + 1, total), logical);
      }
    }
  }
});

test("点首尾指示器走相邻过渡页，点其他页直达原图", () => {
  assert.equal(bannerTarget(4, 0, 5), 6);
  assert.equal(bannerTarget(0, 4, 5), 0);
  assert.equal(bannerTarget(0, 3, 5), 4);
  assert.equal(bannerTarget(1, 1, 2), 2);
  assert.equal(bannerTarget(0, 1, 2), 2);
});

test("四张横幅首尾快速连滑两次，吸附未完成和已到边界都不漏翻", () => {
  for (const width of [360, 412]) {
    for (const [first, step, expected] of [[0, -1, 2], [3, 1, 1]]) {
      const edge = bannerTarget(first, first + step, 4);
      for (const [progress, interrupted, target] of [
        [1, false, undefined], // 已到边界，尚未收到 scrollend
        [0.8, true, undefined], // 快速轻扫，惯性滚动中再次按下
        [0.45, true, edge], // 上一手已经确定方向，吸附动画尚未过半
        [0, true, edge], // 鼠标松开后下一帧动画尚未开始
      ]) {
        const left = (first + 1 + progress * step) * width;
        const real = bannerLoopSlot(left, width, 4, interrupted, target);
        assert.equal(real, step < 0 ? 4 : 1);
        const next = bannerTarget(real - 1, real - 1 + step, 4);
        assert.equal(bannerIndex(next, 4), expected);
      }
    }
  }
});

test("正常滑动不中途跳转，允许边界有一像素取整偏差", () => {
  assert.equal(bannerLoopSlot(1, 360, 4), 4);
  assert.equal(bannerLoopSlot(1799, 360, 4), 1);
  assert.equal(bannerLoopSlot(80, 360, 4), undefined);
  assert.equal(bannerLoopSlot(720, 360, 4, true), undefined);
});
