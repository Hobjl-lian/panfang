import { useRef, useEffect, useLayoutEffect } from "react";

export function useRubberBand(onTabOverscroll: (offsetY: number) => void, route: string) {
  const onTabOverscrollRef = useRef(onTabOverscroll);
  onTabOverscrollRef.current = onTabOverscroll;

  const cancelRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    cancelRef.current?.();
  }, [route]);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    type SpringState = {
      anim: Animation;
      A: number;
      B: number;
      omega: number;
      durationMs: number;
      axis: "x" | "y";
      headerTimer: number | null;
    };
    const activeSprings = new WeakMap<HTMLElement, SpringState>();
    const runningSet = new Set<HTMLElement>();

    let node: HTMLElement | null = null;
    let root: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let axis: "x" | "y" = "y";
    let startX = 0;
    let startY = 0;
    let prevCur = 0;
    let prevScrollPos = 0;
    let rawDrag = 0;
    let currentPos = 0;
    let overscrollSign = 0;
    let releaseVel = 0;
    let lastMoveTime = 0;
    let lockedAxis = false;
    let always = false;
    let cachedScrollable = false;
    let cachedMax = 0;
    let cachedRange = 360;
    let dragVel = 0;
    let lastDragTime = 0;
    let flingCleanup: (() => void) | null = null;

    const calcEmaVel = (prevVel: number, prevTs: number, deltaPos: number) => {
      const now = performance.now();
      const dt = (now - prevTs) / 1000;
      if (dt <= 0.001) return null;
      const inst = Math.max(-6000, Math.min(6000, deltaPos / dt));
      return { vel: prevVel * 0.45 + inst * 0.55, ts: now };
    };

    const updateVel = (deltaPos: number) => {
      const next = calcEmaVel(releaseVel, lastMoveTime, deltaPos);
      if (next) {
        releaseVel = next.vel;
        lastMoveTime = next.ts;
      }
    };

    const updateDragVel = (deltaPos: number) => {
      const next = calcEmaVel(dragVel, lastDragTime, deltaPos);
      if (next) {
        dragVel = next.vel;
        lastDragTime = next.ts;
      }
    };

    const stopFlingWatch = () => {
      if (flingCleanup) {
        flingCleanup();
        flingCleanup = null;
      }
    };

    const rangeOf = (el: HTMLElement, ax: "x" | "y") => {
      if (ax === "x") return Math.max(240, el.clientWidth);
      // 局部列表最多拉出自身高度的三分之一，短弹窗不沿用整页的最小回弹距离。
      return Math.max(el.dataset.rbBounded === "1" ? 1 : 360, el.clientHeight);
    };

    /** Miuix SpringMath.obtainDampingDistance: (x - x^2 + x^3/3) * range, x in [0, 1] */
    const miuixDamping = (raw: number, range: number) => {
      if (raw === 0) return 0;
      const x = Math.min(1, Math.max(0, Math.abs(raw) / range));
      return Math.sign(raw) * (x - x * x + (x * x * x) / 3) * range;
    };

    /** Miuix SpringMath.obtainTouchDistance: 三次阻尼精确反函数，回弹中途接住时无跳变 */
    const miuixTouchDistance = (offset: number, range: number) => {
      const maxOffset = range / 3;
      const abs = Math.min(Math.abs(offset), maxOffset);
      if (abs <= 0) return 0;
      const inner = range - 3 * abs;
      const term =
        Math.pow(range, 2 / 3) * Math.sign(inner) * Math.pow(Math.abs(inner), 1 / 3);
      return Math.sign(offset) * (range - term);
    };

    const find = (el: HTMLElement | null, want: "x" | "y") => {
      while (el && el !== document.body) {
        if (el.dataset.rb === want) {
          if (el.dataset.rbAlways === "1") return el;
          const max =
            want === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth;
          if (max > 2) return el;
        }
        el = el.parentElement;
      }
      return null;
    };

    const notifyTabOffset = (offsetY: number) => {
      onTabOverscrollRef.current(offsetY);
    };

    const evalSpringPos = (st: SpringState): number => {
      const ct = st.anim.currentTime;
      const tMs = typeof ct === "number" ? ct : 0;
      const t = Math.max(0, Math.min(st.durationMs, tMs)) / 1000;
      return (st.A + st.B * t) * Math.exp(-st.omega * t);
    };

    const stopSpring = (el: HTMLElement): { pos: number; axis: "x" | "y" } | null => {
      const st = activeSprings.get(el);
      if (!st) return null;
      const pos = evalSpringPos(st);
      if (st.headerTimer !== null) {
        window.clearTimeout(st.headerTimer);
      }
      activeSprings.delete(el);
      runningSet.delete(el);
      st.anim.cancel();
      return { pos, axis: st.axis };
    };

    const startSpring = (el: HTMLElement, initPos: number, initVel: number, ax: "x" | "y") => {
      stopSpring(el);
      const isTab = el.dataset.rbTab === "1";
      if (Math.abs(initPos) < 0.3 && Math.abs(initVel) < 120) {
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
        return;
      }
      if (typeof el.animate !== "function") {
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
        return;
      }

      // Miuix SpringMath 临界阻尼（zeta = 1.0）精确解析解：x(t) = (A + B*t) * e^(-omega*t)
      const clampVel = Math.max(-2500, Math.min(2500, Math.abs(initVel) < 80 ? 0 : initVel));
      const period = Math.abs(clampVel) > 1800 ? 0.52 : 0.4;
      const omega = (2 * Math.PI) / period;
      // 反向松手（手指正把橡皮筋往回带）时，速度不超过「刚好回到 0」所需的 omega*A：
      // 否则 B 变号，位移会先冲过 0 再弹回来，看着像往反方向又抽了一下。
      const springVel =
        initPos * clampVel < 0
          ? Math.sign(clampVel) * Math.min(Math.abs(clampVel), omega * Math.abs(initPos))
          : clampVel;
      const A = initPos;
      const B = springVel + omega * initPos;

      let durationSec = 0.56;
      for (let t = 0.24; t <= 0.56; t += 0.02) {
        const expTerm = Math.exp(-omega * t);
        const x = (A + B * t) * expTerm;
        const v = (springVel - omega * B * t) * expTerm;
        if (Math.abs(x) < 0.5 && Math.abs(v) < 15) {
          durationSec = t;
          break;
        }
      }
      const durationMs = Math.round(durationSec * 1000);

      const SAMPLES = 40;
      const keyframes: Keyframe[] = [];
      for (let i = 0; i < SAMPLES; i++) {
        const t = (i / SAMPLES) * durationSec;
        const x = (A + B * t) * Math.exp(-omega * t);
        keyframes.push({
          transform:
            ax === "y" ? `translate3d(0, ${x.toFixed(2)}px, 0)` : `translate3d(${x.toFixed(2)}px, 0, 0)`,
        });
      }
      keyframes.push({
        transform: ax === "y" ? "translate3d(0, 0px, 0)" : "translate3d(0px, 0, 0)",
      });

      // 不使用 fill: "forwards"，避免动画结束后遗留合成层；启动同时清除内联样式交由合成器接管
      const anim = el.animate(keyframes, { duration: durationMs, easing: "linear" });
      el.style.transition = "";
      el.style.transform = "";

      const st: SpringState = {
        anim,
        A,
        B,
        omega,
        durationMs,
        axis: ax,
        headerTimer: null,
      };
      activeSprings.set(el, st);
      runningSet.add(el);

      if (isTab && ax === "y") {
        if (initPos < -32) {
          let expandMs = durationMs;
          const stepSec = 0.008;
          for (let t = stepSec; t <= durationSec; t += stepSec) {
            const x = (A + B * t) * Math.exp(-omega * t);
            if (x >= -32) {
              expandMs = Math.round(t * 1000);
              break;
            }
          }
          st.headerTimer = window.setTimeout(() => {
            if (activeSprings.get(el) === st) {
              st.headerTimer = null;
              notifyTabOffset(0);
            }
          }, expandMs);
        } else {
          notifyTabOffset(0);
        }
      }

      anim.onfinish = () => {
        if (activeSprings.get(el) !== st) return;
        if (st.headerTimer !== null) {
          window.clearTimeout(st.headerTimer);
          st.headerTimer = null;
        }
        activeSprings.delete(el);
        runningSet.delete(el);
        el.style.transition = "";
        el.style.transform = "";
        if (isTab && ax === "y") notifyTabOffset(0);
      };
    };

    function attach(el: HTMLElement) {
      detach();
      root = el;
      el.addEventListener("touchmove", onMove, { passive: true });
      el.addEventListener("touchend", onEnd, { passive: true });
      el.addEventListener("touchcancel", onEnd, { passive: true });
    }

    function detach() {
      if (!root) return;
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
      root = null;
    }

    const watchFling = (
      el: HTMLElement,
      ax: "x" | "y",
      fingerVel: number
    ) => {
      stopFlingWatch();
      const flingDir = fingerVel > 0 ? 1 : -1;
      const startTs = performance.now();
      const initPos = ax === "y" ? el.scrollTop : el.scrollLeft;
      const initMax = Math.max(
        0,
        ax === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
      );
      if (initMax <= 2) return;

      // data-rb-soft 的容器（详情页这类短内容页）：滑行到边界自然停住，不做触边回弹；
      // 拖动到边界的阻尼回弹不受影响（那套在 onEnd 里，一级页面与详情页共用）。
      const softEdge = el.dataset.rbSoft === "1";

      // 松手瞬间已贴死边界且余速足够大：直接转化为边界溢出弹性回弹
      if ((flingDir > 0 && initPos <= 0.5) || (flingDir < 0 && initPos >= initMax - 1.5)) {
        if (softEdge) return;
        const impactVel = Math.min(1800, Math.abs(fingerVel) * 0.45);
        if (Math.abs(fingerVel) > 450 && impactVel >= 200) {
          startSpring(el, 0, flingDir * impactVel, ax);
        }
        return;
      }

      let prevPos = initPos;
      let prevTs = startTs;
      let scrollSpeed = 0;
      let sampleCount = 0;
      let idleTimer = 0;
      let rafCheck = 0;

      const finish = () => {
        if (idleTimer) window.clearTimeout(idleTimer);
        if (rafCheck) cancelAnimationFrame(rafCheck);
        el.removeEventListener("scroll", onFlingScroll);
        if (flingCleanup === finish) flingCleanup = null;
      };

      const checkEdge = (cur: number, now: number) => {
        if (
          sampleCount >= 1 &&
          ((flingDir > 0 && cur <= 0.5) || (flingDir < 0 && initMax > 2 && cur >= initMax - 1.5))
        ) {
          const sinceSample = Math.max(0, (now - prevTs) / 1000);
          const sinceStart = Math.max(0, (now - startTs) / 1000);
          const rawRemain =
            sampleCount >= 2 && scrollSpeed > 0
              ? scrollSpeed * Math.exp(-2.5 * sinceSample)
              : Math.abs(fingerVel) * Math.exp(-3.0 * sinceStart);
          finish();
          // 详情页这类短内容页：滑到边界自然停住，不弹（拖拽回弹在 onEnd 里，不受影响）
          if (softEdge) return true;
          const impactVel = Math.min(1800, rawRemain * 0.48);
          if (impactVel >= 200 && el.isConnected && !activeSprings.has(el)) {
            startSpring(el, 0, flingDir * impactVel, ax);
          }
          return true;
        }
        return false;
      };

      const resetIdle = () => {
        if (idleTimer) window.clearTimeout(idleTimer);
        idleTimer = window.setTimeout(finish, 110);
      };

      const onFlingScroll = () => {
        if (!el.isConnected) {
          finish();
          return;
        }
        const now = performance.now();
        const cur = ax === "y" ? el.scrollTop : el.scrollLeft;
        const dt = (now - prevTs) / 1000;
        const moved = cur - prevPos;
        if (dt > 0.004 && moved * flingDir < 0) {
          const inst = Math.min(6000, Math.abs(moved) / dt);
          scrollSpeed = sampleCount === 0 ? inst : scrollSpeed * 0.4 + inst * 0.6;
          sampleCount++;
          prevPos = cur;
          prevTs = now;
        }
        if (checkEdge(cur, now)) return;
        resetIdle();
      };

      flingCleanup = finish;
      el.addEventListener("scroll", onFlingScroll, { passive: true });
      resetIdle();
      rafCheck = requestAnimationFrame(() => {
        rafCheck = 0;
        if (flingCleanup !== finish || !el.isConnected) return;
        const cur = ax === "y" ? el.scrollTop : el.scrollLeft;
        checkEdge(cur, performance.now());
      });
    };

    /* ---------- 越界后接管滚动（照 Miuix `OverScrollOutOfBound` 的语义） ----------
     * 原生滚动器和橡皮筋互不知情：手指一反向，浏览器就先把位移滚掉，橡皮筋再跟着缩，
     * 视觉上就是「页面抢跑 / 内容丢失」。Miuix 能干净是因为它的 `onPreScroll` 先把反向
     * delta 从滚动器手里扣走（`Overscroll.kt`：拿掉 actualConsumed，剩下的才给滚动）。
     * 这里等价的做法分两步：越界那一刻先把容器切成不可原生滚动（`overflow: hidden`），
     * 再用 `preventDefault()` + 自己写 `scrollTop` 接管；橡皮筋先吃 delta、吃不完的才滚动。
     * 只 preventDefault 不行：合成器仍会滚一帧，两边来回抢就是卡顿与内容被吞。
     */
    let owning = false;
    let ownEl: HTMLElement | null = null;
    let ownHandler: ((e: TouchEvent) => void) | null = null;
    let ownOverflowProp: "overflowY" | "overflowX" | null = null;
    let scrollPos = 0;
    let scrollMax = 0;
    let flingRaf = 0;

    const stopOwnFling = () => {
      if (flingRaf) {
        cancelAnimationFrame(flingRaf);
        flingRaf = 0;
      }
    };

    const releaseOwn = () => {
      if (ownEl && ownHandler) ownEl.removeEventListener("touchmove", ownHandler);
      if (ownEl && ownOverflowProp) ownEl.style[ownOverflowProp] = "";
      ownEl = null;
      ownHandler = null;
      ownOverflowProp = null;
      owning = false;
    };

    const writeScroll = (el: HTMLElement, v: number) => {
      if (axis === "y") el.scrollTop = v;
      else el.scrollLeft = v;
    };

    /** 把橡皮筋画到容器上（接管态与被动态共用） */
    const paintBand = (el: HTMLElement) => {
      const off = miuixDamping(rawDrag, cachedRange);
      updateVel(off - currentPos);
      currentPos = off;
      el.style.transition = "none";
      el.style.transform =
        axis === "y"
          ? `translate3d(0, ${off.toFixed(2)}px, 0)`
          : `translate3d(${off.toFixed(2)}px, 0, 0)`;
      if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(off);
    };

    /** 接管态的一帧：橡皮筋先吃反向位移，吃不下的才变成滚动（Miuix onPreScroll） */
    const ownDelta = (el: HTMLElement, d: number) => {
      let free = d;
      if (rawDrag !== 0 && rawDrag * d < 0) {
        const absorbed = Math.abs(rawDrag) <= Math.abs(d) ? -rawDrag : d;
        rawDrag += absorbed;
        if (Math.abs(rawDrag) < 0.01) rawDrag = 0;
        free = d - absorbed;
      } else if (rawDrag !== 0) {
        // 同向：还在边界外，位移全进橡皮筋
        rawDrag += d;
        free = 0;
      }

      if (free !== 0) {
        const want = -free;
        const next = Math.min(scrollMax, Math.max(0, scrollPos + want));
        const applied = next - scrollPos;
        scrollPos = next;
        if (applied !== 0) updateDragVel(applied);
        const rest = want - applied;
        if (rest !== 0) {
          // 滚到另一侧边界：剩下的位移转成那一侧的橡皮筋
          rawDrag += -rest;
        }
      }
      // 无条件回写：原生滚动可能已经抢跑一帧，接管期间滚动位置只能听我们的
      writeScroll(el, scrollPos);
      paintBand(el);
    };

    /** 接管开始时先落一帧，避免第一帧看着没反应 */
    const beginOwn = (el: HTMLElement, extra: number) => {
      owning = true;
      ownEl = el;
      scrollMax = Math.max(
        0,
        axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
      );
      scrollPos = axis === "y" ? el.scrollTop : el.scrollLeft;
      rawDrag += extra;
      // ★ 只靠 preventDefault 停不住合成器：它照样在底下滚，我们再写回来，一帧赢一帧输，
      // 表现就是页面来回抽、顶部内容被一点点吃掉、顶栏标题在阈值上来回闪。
      // 把容器本身切成不可原生滚动，抢的源头就没了（hidden 仍可被 JS 写 scrollTop）。
      ownOverflowProp = axis === "y" ? "overflowY" : "overflowX";
      el.style[ownOverflowProp] = "hidden";
      // 接管前记的是「手指速度」，接管后记的是「滚动速度」，方向相反：清掉重记，
      // 否则松手时拿到的余速方向是错的，惯性会往反方向窜。
      dragVel = 0;
      releaseVel = 0;
      lastDragTime = performance.now();
      lastMoveTime = lastDragTime;
      stopSpring(el);
      stopFlingWatch();
      stopOwnFling();
      ownHandler = (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        e.preventDefault();
        const cur = axis === "y" ? e.touches[0].clientY : e.touches[0].clientX;
        const d = cur - prevCur;
        prevCur = cur;
        ownDelta(el, d);
      };
      el.addEventListener("touchmove", ownHandler, { passive: false });
      writeScroll(el, scrollPos);
      paintBand(el);
    };

    /** 接管态的惯性滑行（原生滚动已被 preventDefault 停掉，得自己跑） */
    const startOwnFling = (el: HTMLElement, v0: number) => {
      stopOwnFling();
      let v = v0;
      let last = performance.now();
      const step = () => {
        flingRaf = 0;
        if (!el.isConnected) return;
        const now = performance.now();
        const dt = Math.max(0.001, Math.min(0.05, (now - last) / 1000));
        last = now;
        const next = Math.min(scrollMax, Math.max(0, scrollPos + v * dt));
        const applied = next - scrollPos;
        scrollPos = next;
        if (applied !== 0) writeScroll(el, scrollPos);
        if (Math.abs(applied) < 0.1) {
          // 贴边停下：余速变成那一侧的橡皮筋（顶=往下推、底=往上推）
          const impact = Math.min(1800, Math.abs(v) * 0.45);
          if (impact >= 200 && Math.abs(v0) > 450 && el.dataset.rbSoft !== "1") {
            startSpring(el, 0, -Math.sign(v) * impact, axis);
          }
          return;
        }
        v *= Math.exp(-2.6 * dt);
        if (Math.abs(v) < 30) return;
        flingRaf = requestAnimationFrame(step);
      };
      flingRaf = requestAnimationFrame(step);
    };

    const onStart = (event: TouchEvent) => {
      if (reduced.matches) return;
      // 第二根手指或中途换目标时，先复位上一次尚未松手的滚动节点。
      if (node) cancelGesture();
      detach();
      stopFlingWatch();
      stopOwnFling();
      releaseOwn();
      node = null;
      rawDrag = 0;
      currentPos = 0;
      prevScrollPos = 0;
      overscrollSign = 0;
      releaseVel = 0;
      dragVel = 0;
      lockedAxis = false;
      lastMoveTime = performance.now();
      lastDragTime = lastMoveTime;
      target =
        event.touches.length === 1 && event.target instanceof Element
          ? (event.target as HTMLElement)
          : null;
      if (!target) return;
      if (target.closest("input, textarea, [contenteditable='true'], [role='slider'], [data-no-rb]")) {
        target = null;
        return;
      }

      let box: HTMLElement | null = target;
      let resuming: { el: HTMLElement; spring: SpringState } | null = null;
      let rbContainer: HTMLElement | null = null;
      while (box && box !== document.body) {
        if (box.dataset.rb) {
          if (!rbContainer) rbContainer = box;
          const sp = activeSprings.get(box);
          if (sp) {
            const curSpringPos = evalSpringPos(sp);
            const spPos = sp.axis === "y" ? box.scrollTop : box.scrollLeft;
            const spMax = Math.max(
              0,
              sp.axis === "y" ? box.scrollHeight - box.clientHeight : box.scrollWidth - box.clientWidth
            );
            const atSpringEdge =
              spMax <= 2 ||
              (curSpringPos > 0 && spPos <= 1) ||
              (curSpringPos < 0 && spPos >= spMax - 1.5);
            if (Math.abs(curSpringPos) < 4 || !atSpringEdge) {
              stopSpring(box);
              box.style.transition = "";
              box.style.transform = "";
              if (box.dataset.rbTab === "1" && sp.axis === "y") notifyTabOffset(0);
            } else {
              resuming = { el: box, spring: sp };
              break;
            }
          }
        }
        box = box.parentElement;
      }
      if (!rbContainer) {
        target = null;
        return;
      }

      startX = event.touches[0].clientX;
      startY = event.touches[0].clientY;

      if (resuming) {
        const sp = stopSpring(resuming.el)!;
        node = resuming.el;
        axis = sp.axis;
        always = node.dataset.rbAlways === "1";
        cachedMax = Math.max(
          0,
          axis === "y"
            ? node.scrollHeight - node.clientHeight
            : node.scrollWidth - node.clientWidth
        );
        cachedScrollable = cachedMax > 2;
        cachedRange = rangeOf(node, axis);
        prevScrollPos = axis === "y" ? node.scrollTop : node.scrollLeft;
        currentPos = sp.pos;
        rawDrag = miuixTouchDistance(sp.pos, cachedRange);
        overscrollSign = sp.pos >= 0 ? 1 : -1;
        prevCur = axis === "y" ? startY : startX;
        lockedAxis = true;
        node.style.transition = "none";
        node.style.transform =
          axis === "y"
            ? `translate3d(0, ${currentPos.toFixed(2)}px, 0)`
            : `translate3d(${currentPos.toFixed(2)}px, 0, 0)`;
        if (node.dataset.rbTab === "1" && axis === "y") notifyTabOffset(currentPos);
        attach(resuming.el);
        return;
      }

      attach(rbContainer);
    };

    const onMove = (event: TouchEvent) => {
      if (!target || event.touches.length !== 1) return;
      if (owning) return; // 接管后由 ownHandler 独占处理，别重复喂 delta
      const curX = event.touches[0].clientX;
      const curY = event.touches[0].clientY;

      if (!lockedAxis) {
        const dx = curX - startX;
        const dy = curY - startY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < 3) return;
        const want: "x" | "y" = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
        const el = find(target, want);
        if (!el) {
          target = null;
          detach();
          return;
        }
        const sp = stopSpring(el);
        node = el;
        axis = want;
        always = el.dataset.rbAlways === "1";
        cachedMax = Math.max(
          0,
          axis === "y" ? el.scrollHeight - el.clientHeight : el.scrollWidth - el.clientWidth
        );
        cachedScrollable = cachedMax > 2;
        cachedRange = rangeOf(el, axis);
        prevScrollPos = axis === "y" ? el.scrollTop : el.scrollLeft;
        prevCur = axis === "y" ? startY : startX;
        const atSpringEdge =
          !cachedScrollable ||
          (sp && sp.pos > 0 && prevScrollPos <= 1) ||
          (sp && sp.pos < 0 && prevScrollPos >= cachedMax - 1.5);
        if (sp && Math.abs(sp.pos) >= 4 && atSpringEdge) {
          currentPos = sp.pos;
          rawDrag = miuixTouchDistance(sp.pos, cachedRange);
          overscrollSign = sp.pos >= 0 ? 1 : -1;
          el.style.transition = "none";
          el.style.transform =
            axis === "y"
              ? `translate3d(0, ${currentPos.toFixed(2)}px, 0)`
              : `translate3d(${currentPos.toFixed(2)}px, 0, 0)`;
        } else if (sp) {
          el.style.transition = "";
          el.style.transform = "";
        }
        lockedAxis = true;
      }

      const el = node;
      if (!el) return;
      const cur = axis === "y" ? curY : curX;
      const step = cur - prevCur;
      prevCur = cur;
      const pos = axis === "y" ? el.scrollTop : el.scrollLeft;

      // 竖向 + 有原生滚动的容器：走「越界后接管」的 Miuix 路径。
      // 橡皮筋先吃反向位移，滚动只有一个来源，不会出现两边同时消耗导致的抢跑。
      if (axis === "y" && cachedScrollable) {
        if (rawDrag !== 0) {
          // 回弹进行中被手指接住：立刻接管，按 Miuix 的消耗规则继续
          beginOwn(el, 0);
          ownDelta(el, step);
          return;
        }
        const wantScroll = -step; // 手指上移 → 滚动位置要增加
        const gotScroll = pos - prevScrollPos; // 浏览器这一帧实际滚了多少
        prevScrollPos = pos;
        const leftover = wantScroll - gotScroll; // 没被滚动吃掉的位移
        const topEdge = pos <= 0.5 && leftover < -0.5;
        const bottomEdge = pos >= cachedMax - 1.5 && leftover > 0.5;
        if (topEdge || bottomEdge) {
          beginOwn(el, -leftover);
          return;
        }
        updateDragVel(step);
        return;
      }

      if (rawDrag === 0) {
        if (!cachedScrollable) {
          if (!always) {
            prevScrollPos = pos;
            return;
          }
          overscrollSign = step >= 0 ? 1 : -1;
          rawDrag = step;
        } else {
          const atTop = pos <= 0.5 && prevScrollPos <= 0.5;
          // 连续两帧都在底部就算到底。★ 不要加「这一帧没滚动」的条件（以前有）：
          // 那会让到底后先白卡一帧，下一帧才突然跟进一截，手感就是「停一下、猛地弹一下」。
          const atBottom = pos >= cachedMax - 1.5 && prevScrollPos >= cachedMax - 1.5;
          if (atTop && step > 0) {
            const consumed = Math.max(0, prevScrollPos - pos);
            const excess = step - consumed;
            if (excess <= 0) {
              prevScrollPos = pos;
              return;
            }
            const activeSp = stopSpring(el);
            const baseRaw =
              activeSp && activeSp.pos > 0 ? miuixTouchDistance(activeSp.pos, cachedRange) : 0;
            overscrollSign = 1;
            rawDrag = baseRaw + excess;
          } else if (atBottom && step < 0) {
            const consumed = Math.max(0, pos - prevScrollPos);
            const excess = step + consumed;
            if (excess >= 0) {
              prevScrollPos = pos;
              return;
            }
            const activeSp = stopSpring(el);
            const baseRaw =
              activeSp && activeSp.pos < 0 ? miuixTouchDistance(activeSp.pos, cachedRange) : 0;
            overscrollSign = -1;
            rawDrag = baseRaw + excess;
          } else {
            updateDragVel(step);
            prevScrollPos = pos;
            return;
          }
        }
        el.style.transition = "none";
        lastMoveTime = performance.now();
        releaseVel = 0;
      } else {
        if (cachedScrollable && step * overscrollSign < 0) {
          // 横向容器（轮播/横滑卡，带 scroll-snap）和竖向不同：这里没有接管滚动，
          // 手指一往回挪就整段交还原生滚动，snap 才能正常工作。
          const leftEdge = overscrollSign > 0 ? pos > 2 : pos < cachedMax - 2;
          if (leftEdge) {
            stopSpring(el);
            el.style.transition =
              Math.abs(currentPos) > 1 ? "transform 140ms cubic-bezier(0.22, 1, 0.36, 1)" : "";
            el.style.transform = "";
            if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(0);
            rawDrag = 0;
            currentPos = 0;
            releaseVel = 0;
            prevScrollPos = pos;
            return;
          }
        }
        rawDrag += step;
        if (cachedScrollable && overscrollSign * rawDrag <= 0) {
          rawDrag = 0;
          currentPos = 0;
          releaseVel = 0;
          el.style.transition = "";
          el.style.transform = "";
          if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(0);
          prevScrollPos = pos;
          return;
        }
      }
      prevScrollPos = pos;

      const nextPos = miuixDamping(rawDrag, cachedRange);
      updateVel(nextPos - currentPos);
      currentPos = nextPos;
      el.style.transform =
        axis === "y"
          ? `translate3d(0, ${nextPos.toFixed(2)}px, 0)`
          : `translate3d(${nextPos.toFixed(2)}px, 0, 0)`;
      if (el.dataset.rbTab === "1" && axis === "y") notifyTabOffset(nextPos);
    };

    const onEnd = (event: TouchEvent) => {
      if (event.type === "touchcancel") {
        cancelGesture();
        return;
      }
      target = null;
      const el = node;
      node = null;

      // 接管态收尾：橡皮筋回弹 + 自己跑惯性（原生滚动已被 preventDefault 停掉）
      if (owning && el) {
        const now = performance.now();
        const vScroll = now - lastDragTime > 60 ? 0 : dragVel; // 正 = 往页面下方滚
        const vBand = now - lastMoveTime > 45 ? 0 : releaseVel; // 正 = 继续往外拉
        releaseOwn();
        prevScrollPos = scrollPos;
        if (Math.abs(currentPos) > 0.3) {
          const towardContent = currentPos > 0 ? vScroll > 0 : vScroll < 0;
          startSpring(el, currentPos, vBand, axis);
          // 手指正把橡皮筋往回带：余速按 Miuix 的 /2.133 衰减后交给内容滚动
          if (towardContent && Math.abs(vScroll) > 400) startOwnFling(el, vScroll * 0.53);
        } else {
          notifyTabOffset(0);
          if (Math.abs(vScroll) > 160) startOwnFling(el, vScroll);
        }
        rawDrag = 0;
        currentPos = 0;
        prevScrollPos = 0;
        dragVel = 0;
        releaseVel = 0;
        detach();
        return;
      }

      if (el) {
        if (Math.abs(currentPos) > 0.3) {
          const vel = performance.now() - lastMoveTime > 45 ? 0 : releaseVel;
          startSpring(el, currentPos, vel, axis);
        } else {
          if (el.style.transition) el.style.transition = "";
          if (el.style.transform) el.style.transform = "";
          notifyTabOffset(0);
          const fVel = performance.now() - lastDragTime > 60 ? 0 : dragVel;
          if (cachedScrollable && Math.abs(fVel) > 160) {
            watchFling(el, axis, fVel);
          }
        }
      } else {
        notifyTabOffset(0);
      }
      rawDrag = 0;
      currentPos = 0;
      prevScrollPos = 0;
      dragVel = 0;
      detach();
    };

    function cancelGesture() {
      stopFlingWatch();
      stopOwnFling();
      releaseOwn();
      detach();
      if (node) {
        node.style.transition = "";
        node.style.transform = "";
      }
      node = null;
      target = null;
      runningSet.forEach(el => stopSpring(el));
      notifyTabOffset(0);
    }

    // 保留 WebView 原生滚动和惯性，关闭额外的越界位移与碰边回弹。
    cancelRef.current = cancelGesture;
    reduced.addEventListener("change", cancelGesture);
    document.addEventListener("touchstart", onStart, { passive: true });
    return () => {
      document.removeEventListener("touchstart", onStart);
      reduced.removeEventListener("change", cancelGesture);
      cancelRef.current = null;
      cancelGesture();
    };
  }, []);
}

/**
 * 系统 WebView 过旧时的说明页（安卓专有；桌面与浏览器预览走不到这里）。
 * 为什么要有：低版本 WebView 上界面是「半透明面整片消失 + 滚动区失效」，用户只会以为
 * App 坏了。这里给一句人话 + 一个「去更新」的直达入口（原生打开系统 WebView 的应用详情页），
 * 同时允许强行继续（有些内核版本号低但显示没问题）。
 */
