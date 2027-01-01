import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { spriteMatchesImage, type ShowcaseManifest } from "./MarketShowcase";
import { advanceCoverTime, coverFade, useCoverPlayback, type CoverProps } from "./CollectionCover";
import { loadShowcaseImage } from "./showcaseAssets";

const ramp = (t: number, start: number, end: number) =>
  Math.min(1, Math.max(0, (t - start) / (end - start)));
const ease = (x: number) => 1 - (1 - x) ** 3;
const smooth = (x: number) => x * x * (3 - 2 * x);

async function prepareCover(canvas: HTMLCanvasElement, manifest: ShowcaseManifest, signal?: AbortSignal) {
  const loadImage = (imgUrl: string) => loadShowcaseImage(imgUrl, "normal", signal);
  const depth = manifest.panes.find(p => p.kind === "depth");
  const video = manifest.panes.find(p => p.kind === "video");
  const sprite = video?.sprite;
  const style = video?.styles[video.initialStyleIndex ?? 0];
  const glass = depth?.timeLayers.find(layer => layer.liquid);
  if (!depth?.rimUrl || !depth.timeLayers[0] || !glass || !sprite || !style) return;
  const slots = style.slots ?? [];
  const [bg, fg, rim, white, liquid, ocean, ...icons] = await Promise.all([
    depth.photoUrl, depth.foregroundUrl, depth.rimUrl, depth.timeLayers[0].url,
    glass.url, sprite.url, ...slots.map(slot =>
      (slot.variantUrls ?? video?.widgets ?? [])[slot.defaultWidget ?? 0]),
  ].map(loadImage));
  if (signal?.aborted) return;
  const oceanReady = spriteMatchesImage(sprite, ocean);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const [w, h] = manifest.screen;
  // 以表盘原生分辨率绘制，确保 212×520 等窄屏与高分屏封面同样锐利清晰
  canvas.width = w;
  canvas.height = h;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, "rgba(10,20,38,.28)");
  shade.addColorStop(.42, "rgba(10,20,38,.03)");
  shade.addColorStop(1, "rgba(10,20,38,.22)");

  function cover(image: HTMLImageElement, alpha = 1, y = 0) {
    if (alpha <= 0 || !ctx) return;
    const scale = Math.max(w / image.width, h / image.height);
    const dw = image.width * scale, dh = image.height * scale;
    ctx.globalAlpha = alpha;
    ctx.drawImage(image, (w - dw) / 2, (h - dh) / 2 + y, dw, dh);
  }

  return (t: number) => {
    const wave = oceanReady ? smooth(ramp(t, 2900, 3900)) * (1 - smooth(ramp(t, 5000, 6000))) : 0;
    cover(bg);
    if (wave > 0) {
      const { frameW, frameH, cols, total, frameMs } = sprite;
      const step = Math.floor(Math.max(0, t - 3200) / Math.max(50, frameMs ?? 92));
      const end = Math.max(1, total - 1);
      const frame = end - Math.abs(step % (2 * end) - end);
      const scale = Math.max(w / frameW, h / frameH);
      const dw = frameW * scale, dh = frameH * scale;
      ctx.globalAlpha = wave;
      ctx.drawImage(ocean, frame % cols * frameW, Math.floor(frame / cols) * frameH,
        frameW, frameH, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);

    // 时钟在主体后方上升，白字沿斜线逐渐替换成玻璃字。
    const rise = ease(ramp(t, 80, 1150));
    const sweep = ramp(t, 1500, 2300);
    const edge = sweep * (w + h * .2);
    for (const isGlass of [false, true]) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(edge, 0);
      ctx.lineTo(edge - h * .2, h);
      ctx.lineTo(isGlass ? 0 : w, h);
      ctx.lineTo(isGlass ? 0 : w, 0);
      ctx.clip();
      cover(isGlass ? liquid : white, rise, h * .14 * (1 - rise));
      ctx.restore();
    }
    cover(fg, 1 - wave);
    if (t < 1500) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, h * (1 - 1.2 * t / 1500), w, h * .2);
      ctx.clip();
      cover(rim, .85 * Math.sin(Math.PI * t / 1500));
      ctx.restore();
    }

    slots.forEach((slot, i) => {
      const enter = ramp(t, 1950 + i * 100, 2450 + i * 100);
      const exit = ease(ramp(t, 5000 + i * 75, 5420 + i * 75));
      if (!enter || exit === 1) return;
      const scale = (.72 + .28 * ease(enter) + .09 * Math.sin(Math.PI * enter)) * (1 - .38 * exit);
      ctx.globalAlpha = ease(enter) * (1 - exit);
      ctx.drawImage(icons[i], slot.x + slot.w * (1 - scale) / 2,
        slot.y + slot.h * (1 - scale) / 2, slot.w * scale, slot.h * scale);
    });
  };
}

export default React.memo(function AwosCover({ url, fallback, forceActive, frozen, loop = forceActive === undefined }: CoverProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const controlled = forceActive !== undefined;
  const { active, manifest } = useCoverPlayback(ref, url, forceActive, frozen);
  // 每次进入集市重新演示，同一页面内滚动只暂停。
  const elapsed = useRef(0);
  const [draw, setDraw] = useState<Awaited<ReturnType<typeof prepareCover>>>();


  useEffect(() => {
    if (!active || draw || !manifest || !ref.current) return;
    let cancelled = false;
    const ctrl = new AbortController();
    prepareCover(ref.current, manifest, ctrl.signal).then(render => {
      if (!cancelled && render) setDraw(() => render);
    }).catch(() => { /* 动效素材不可用时保留柴犬首帧 */ });
    return () => {
      cancelled = true;
      ctrl.abort();
    };
  }, [active, draw, manifest]);

  useLayoutEffect(() => {
    const canvas = ref.current;
    if (forceActive === false && canvas) {
      elapsed.current = 0;
      canvas.style.opacity = "0";
    }
    if (!active || !draw || !canvas) return;
    let last = performance.now();
    let id = 0;
    const frame = (now: number) => {
      if (now - last >= 1000 / 30) {
        elapsed.current = advanceCoverTime(elapsed.current, now - last, loop);
        last = now;
        draw(elapsed.current);
        if (controlled) {
          canvas.style.opacity = String(coverFade(elapsed.current));
        }
      }
      if (elapsed.current < 6000) id = requestAnimationFrame(frame);
    };
    draw(elapsed.current);
    canvas.style.opacity = controlled ? String(coverFade(elapsed.current)) : "1";
    if (elapsed.current < 6000) id = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(id);
  }, [active, draw, url, controlled, forceActive, loop]);

  // 首帧与 canvas 使用相同裁切和明暗，等待素材、滚动中和减少动态效果时都不显示旧蕨叶封面。
  const [bgFailed, setBgFailed] = useState(false);
  const shibaStable = new URL(/\/(192x490|212x520)\//.test(url) ? "shiba-tall.webp" : "../../../shared/depth-shiba-bg.webp", url).href;
  const background = controlled ? (bgFailed ? fallback : shibaStable) :
    manifest?.panes.find(p => p.kind === "depth")?.photoUrl ?? (bgFailed ? fallback : shibaStable);
  return <>
    <img src={background} onError={() => setBgFailed(true)} alt="" className="w-full h-full block object-cover" />
    <span aria-hidden="true" className="absolute inset-0 pointer-events-none"
      style={{ background: "linear-gradient(rgba(10,20,38,.28),rgba(10,20,38,.03) 42%,rgba(10,20,38,.22))" }} />
    <canvas ref={ref} aria-hidden="true" className="absolute inset-0 w-full h-full pointer-events-none"
      style={{ opacity: 0, transition: controlled ? undefined : "opacity 220ms ease-out" }} />
  </>;
});
