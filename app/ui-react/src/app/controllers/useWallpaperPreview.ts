import { useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react";
import {
  invoke, bytesToB64, b64ToDataUrl, dataUrlToB64, sniffImageMime, defaultGenParams, isGenHexColor,
  resolveCtl, type GenParams, type GenPlan, type GenConfig, type PhotoCrop, type LayerModelDoc,
} from "../../tauri";
import { PHOTO_ACCEPT } from "../../mediaSource";
import { drawClampedBlur } from "../../canvasBlur";
import { drawEmptyLayerGrid } from "../../components";
import { roundRectPath } from "../helpers";
import type { FlowStep } from "../types";
import { dragPosition, previewSize } from "../wallpaperPreviewMath";

type Setter<T> = Dispatch<SetStateAction<T>>;
type PhotoLayer = { prev: string; full: string };

interface PreviewInput {
  genPlan: GenPlan | null;
  genLayers: PhotoLayer[];
  genActive: number;
  genColor: number | null;
  genEffParams: GenParams[];
  genCanvasRef: RefObject<HTMLCanvasElement | null>;
  genImgs: RefObject<Map<string, HTMLImageElement>>;
  genFrame: RefObject<{ key: string; img: HTMLImageElement | null }>;
  genLiveDrag: RefObject<{ layer: number; dx: number; dy: number } | null>;
  genLastFill: RefObject<Record<number, string>>;
  setGenLayers: Setter<PhotoLayer[]>;
  setGenActive: Setter<number>;
  setGenParams: Setter<GenParams[]>;
  setGenSolidModes: Setter<boolean[]>;
  setGenFrameTick: Setter<number>;
  currentStep: FlowStep;
  binSession: RefObject<{ model: LayerModelDoc | null } | null>;
  wallpapers: string[];
  wallpaperMeta: RefObject<{ b64: string; crop: PhotoCrop | null; name: string; generated?: boolean }[]>;
  setWallpapers: Setter<string[]>;
  setCurrentWallpaperIndex: Setter<number>;
  showToast: (message: string, kind: "error") => void;
  humanize: (err: unknown, step?: string) => string;
  diagReport: (step: string, code: string, message: unknown) => void;
}

export function useWallpaperPreview({
  genPlan, genLayers, genActive, genColor, genEffParams, genCanvasRef, genImgs, genFrame,
  genLiveDrag, genLastFill, setGenLayers, setGenActive, setGenParams, setGenSolidModes,
  setGenFrameTick, currentStep, binSession, wallpapers, wallpaperMeta, setWallpapers,
  setCurrentWallpaperIndex, showToast, humanize, diagReport,
}: PreviewInput) {
  /** 照片缩一份给预览用（预览在画布上画，缩图就够；生成时才用原图） */
  const shrinkForPreview = (dataUrl: string, maxSide = 1200): Promise<string> =>
    new Promise(resolve => {
      const img = new Image();
      img.onload = () => {
        const size = previewSize(img.naturalWidth, img.naturalHeight, maxSide);
        if (!size) {
          resolve(dataUrl);
          return;
        }
        const c = document.createElement("canvas");
        c.width = size.width;
        c.height = size.height;
        const ctx = c.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL("image/jpeg", 0.92));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });

  /** 生成器里给某一层选照片（原图留着出图，另缩一份给预览画布） */
  const [processingPhoto, setProcessingPhoto] = useState(false);
  const processingPhotoRef = useRef(false);
  const pickGenPhoto = (layerIdx: number) => {
    if (processingPhotoRef.current) return;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = PHOTO_ACCEPT;
    input.style.display = "none";
    document.body.appendChild(input);
    input.addEventListener("cancel", () => input.remove());
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      input.remove();
      if (!file || processingPhotoRef.current) return;
      processingPhotoRef.current = true;
      setProcessingPhoto(true);
      void (async () => {
        try {
          const u8 = new Uint8Array(await file.arrayBuffer());
          // 选择器被第三方文件管理器无视时，这里按文件头兜底：只收浏览器能解码的静态图
          const mime = sniffImageMime(u8);
          if (!mime || mime === "image/gif") {
            showToast("这里只能选静态图片（JPG、PNG、WebP）", "error");
            return;
          }
          const b64 = bytesToB64(u8);
          const raw = b64ToDataUrl(b64, mime);
          // 原图直接进合成 = 按手机原图分辨率解码（4000 万像素 ≈ 160MB RGBA，还会再拷一份），
          // 低内存手机上应用会被系统杀掉。成品最大边只到设备屏宽（≤520），2048 已经过剩。
          const capped = await shrinkForPreview(raw, 2048);
          const prev = await shrinkForPreview(capped, 1200);
          setGenLayers(cur => {
            const next = [...cur];
            next[layerIdx] = { prev, full: dataUrlToB64(capped) || b64 };
            return next;
          });
          setGenActive(layerIdx);
        } catch (err) {
          showToast(humanize(err, "generator"), "error");
        } finally {
          processingPhotoRef.current = false;
          setProcessingPhoto(false);
        }
      })();
    });
    input.click();
  };

  /** 改某一层的参数（缺参数时用默认值补齐） */
  const setGenParam = (layerIdx: number, patch: Partial<GenParams>) => {
    setGenParams(cur => {
      const next = [...cur];
      const photo = genPlan?.config?.photos[layerIdx];
      next[layerIdx] = { ...(photo ? defaultGenParams(photo) : {}), ...(next[layerIdx] || {}), ...patch };
      return next;
    });
  };

  /** 某一层恢复默认（不是「重置全部」——拍立得两张图各管各的） */
  const resetGenLayer = (layerIdx: number) => {
    const photo = genPlan?.config?.photos[layerIdx];
    setGenParams(cur => {
      const next = [...cur];
      next[layerIdx] = photo ? defaultGenParams(photo) : {};
      return next;
    });
  };

  const setGenSolidMode = (layerIdx: number, solid: boolean) => {
    if (!genPlan?.config?.photos[layerIdx]) return;
    setGenSolidModes(cur => {
      const next = [...cur];
      next[layerIdx] = solid;
      return next;
    });
    const lastFill = genLastFill.current[layerIdx];
    if (!solid) {
      setGenParam(layerIdx, { fill: undefined });
    } else if (isGenHexColor(lastFill)) {
      setGenParam(layerIdx, { fill: lastFill });
    }
  };

  /** 选一个纯色（色板或自定义）：立即生效，并记住这一层上次的颜色 */
  const setGenFillColor = (layerIdx: number, color: string) => {
    if (!isGenHexColor(color)) return;
    genLastFill.current[layerIdx] = color;
    setGenSolidMode(layerIdx, true);
  };

  /**
   * 预览：**与 Rust 合成同一套语义，但画在 WebView 的画布上**。
   *
   * 为什么不用 Rust 预览：每动一下滑杆都要「合成 → 编码 PNG → 过 IPC → <img> 解码」，
   * 手指拖动画像时根本跟不上（用户 2026-10-16 反馈「几乎没法用」）。
   * 这里跟底图网站同一套做法（canvas 2D 直接画），拖动 60 帧跟手；
   * **点「生成」仍然走 Rust** —— 成品图的尺寸与质量以 Rust 那条为准。
   *
   * 语义对照（改一边要改另一边）：
   *   - cover×1.15 基准：底图按整画布、框内照片按画框窗口（`genRefFrameOf`）
   *   - 相框自带的倾角 → 框内照片跟着转；用户的旋转是在它之上叠加
   *   - 压暗 = 在图片范围上盖黑（与网站 `drawUserImage` 一致）
   *   - 模糊 = 画布像素的高斯（Chromium 直接给 ctx.filter 做）
   *   - 位移记在各自参考框的旋转坐标系里（拖动时反旋转，见 genDragDelta）
   *   - 最后按方案的画布圆角裁一遍：手环 9/10 圆角到顶 = 跑道屏
   */
  const drawGenPreview = () => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    if (!cv || !cfg) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cfg.canvas.w;
    const H = cfg.canvas.h;
    if (cv.width !== W || cv.height !== H) {
      cv.width = W;
      cv.height = H;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.filter = "none";
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";

    if (cfg.photos.some((photo, i) =>
      photo.base === "canvas" && !genLayers[i]?.full && !genEffParams[i]?.fill
    )) {
      drawEmptyLayerGrid(ctx, W, H);
    } else {
      ctx.fillStyle = "#262A33";
      ctx.fillRect(0, 0, W, H);
    }

    const drawFrame = () => {
      const fimg = genFrame.current.img;
      // 相框素材尺寸不一致就居中，与 Rust 的 blit 一致
      if (fimg && fimg.complete && fimg.naturalWidth) {
        ctx.drawImage(
          fimg,
          (W - fimg.naturalWidth) / 2,
          (H - fimg.naturalHeight) / 2,
          fimg.naturalWidth,
          fimg.naturalHeight
        );
      }
    };
    let frameDrawn = false;
    cfg.photos.forEach((photo, i) => {
      const p = { ...defaultGenParams(photo), ...(genEffParams[i] || {}) };
      if (cfg.frameBehindPhoto && !frameDrawn && photo.base === "frame") {
        drawFrame();
        frameDrawn = true;
      }
      const win = photo.base === "frame" ? cfg.frame?.window || null : null;
      // 纯色：裁进这一层的形状后整块填色，不参与照片的六个基础功能
      // （与 Rust `compose` 的 fill 分支同一套语义）
      if (p.fill) {
        ctx.save();
        if (win) {
          const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
          ctx.beginPath();
          ctx.save();
          ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
          ctx.rotate(((win.rot || 0) * Math.PI) / 180);
          roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
          ctx.restore();
          ctx.clip();
        }
        ctx.fillStyle = p.fill;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
        return;
      }
      const url = genLayers[i]?.prev || "";
      const img = url ? genImgs.current.get(url) : null;
      if (!img || !img.complete || !img.naturalWidth) return;
      // 拖动中：用实时位移画（不经过 React 状态，手指停/松才写回去）
      const live = genLiveDrag.current;
      if (live && live.layer === i) {
        p.dx = live.dx;
        p.dy = live.dy;
      }
      const c = photo.controls;
      const ref = win ? { x: win.x, y: win.y, w: win.w, h: win.h } : { x: 0, y: 0, w: W, h: H };
      const baseRot = win ? win.rot || 0 : 0;
      const cover = Math.max(ref.w / img.naturalWidth, ref.h / img.naturalHeight) * 1.15;
      const sc = cover * Math.max(0.02, resolveCtl(c.scale, p.scale));
      const darken = Math.min(1, Math.max(0, resolveCtl(c.darken, p.darken)));
      const blur = Math.max(0, resolveCtl(c.blur, p.blur));
      const rot = baseRot + resolveCtl(c.rotation, p.rotation);

      ctx.save();
      // 框内那张：先裁进画框的圆角（裁完的路径是画布坐标，再画图片）
      if (win) {
        const r = Math.max(0, Math.min(win.radius || 0, win.w / 2, win.h / 2));
        ctx.beginPath();
        ctx.save();
        ctx.translate(win.x + win.w / 2, win.y + win.h / 2);
        ctx.rotate(((win.rot || 0) * Math.PI) / 180);
        roundRectPath(ctx, -win.w / 2, -win.h / 2, win.w, win.h, r);
        ctx.restore();
        ctx.clip();
      }
      const cx = ref.x + ref.w / 2;
      const cy = ref.y + ref.h / 2;
      // 模糊在画布像素上做（与 Rust 一致）：边缘先延展再模糊，避免画布四周透出黑边
      drawClampedBlur(ctx, W, H, blur, c => {
        c.save();
        c.translate(cx + (p.dx || 0), cy + (p.dy || 0));
        c.rotate((rot * Math.PI) / 180);
        c.scale(sc * (p.flipX ? -1 : 1), sc * (p.flipY ? -1 : 1));
        c.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        if (darken > 0) {
          // 压暗盖在图片范围上（同一个变换里），与网站一致
          c.globalAlpha = darken;
          c.fillStyle = "#000000";
          c.fillRect(-img.naturalWidth / 2, -img.naturalHeight / 2, img.naturalWidth, img.naturalHeight);
          c.globalAlpha = 1;
        }
        c.restore();
      });
      ctx.restore();
    });

    if (!frameDrawn) drawFrame();

    // 屏幕圆角裁切交给外层 DialPreviewFrame 的 Squircle，
    // 画布内不再做 destination-in 裁切，避免两层圆角叠出细黑缝。
  };

  /** 照片位图缓存：同一个 data URL 只解码一次（解码完回调重画） */
  const ensureGenImg = (url: string): HTMLImageElement | null => {
    if (!url) return null;
    const hit = genImgs.current.get(url);
    if (hit) return hit.complete && hit.naturalWidth ? hit : null;
    const im = new Image();
    im.onload = () => setGenFrameTick(t => t + 1);
    im.onerror = () => genImgs.current.delete(url);
    im.src = url;
    genImgs.current.set(url, im);
    return null;
  };

  /** 取相框素材（按色号）：走 Rust 从本机缓存读，只拿一次，切色号才重取 */
  const loadGenFrame = async () => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    const wfid = plan?.watchfaceId || session?.model?.watchfaceId;
    if (!inv || !plan?.config || !wfid) return;
    const key = `${wfid}#${genColor ?? "first"}`;
    if (genFrame.current.key === key) return;
    genFrame.current = { key, img: null };
    try {
      const url = (await inv("watchface_generator_frame", {
        watchfaceId: wfid,
        configJson: JSON.stringify(plan.config),
        colorI: genColor
      })) as string | null;
      if (!url) return;
      const im = new Image();
      im.onerror = () => {
        if (genFrame.current.key !== key) return;
        diagReport("wallpaper", "frame_decode", "image decode failed");
        showToast("相框图片打不开，请重新进入编辑页", "error");
      };
      im.onload = () => {
        if (genFrame.current.key === key) {
          genFrame.current = { key, img: im };
          setGenFrameTick(t => t + 1);
        }
      };
      im.src = url;
    } catch (err) {
      if (genFrame.current.key !== key) return;
      diagReport("wallpaper", "frame_load", err);
      showToast("相框素材读取失败，请检查网络后重新进入编辑页", "error");
    }
  };

  /**
   * 预览里拖动 = 平移当前层照片。
   * 相框有倾角时把屏幕位移**反旋转**再累加（照抄底图网站的 getDragDelta）——
   * 位移记在画框自己的坐标系里，所以拖起来是「顺着画面」的。
   * 拖动过程只重画画布（不经过 React 状态），松手才把值写回去：手指跟得上。
   */
  const genDragStart = useRef({ x: 0, y: 0, dx: 0, dy: 0 });

  const genDragDelta = (clientX: number, clientY: number) => {
    const cv = genCanvasRef.current;
    const cfg = genPlan?.config;
    const photo = cfg?.photos[genActive];
    if (!cv || !cfg || !photo) return;
    // 纯色层没有位移，拖动不响应
    if (genEffParams[genActive]?.fill) return;
    const rect = cv.getBoundingClientRect();
    if (rect.width <= 0) return;
    const k = cfg.canvas.w / rect.width; // CSS px → 画布 px
    const win = photo.base === "frame" ? cfg.frame?.window : null;
    genLiveDrag.current = {
      layer: genActive,
      ...dragPosition(genDragStart.current, clientX, clientY, k, win?.rot || 0),
    };
    drawGenPreview();
  };

  const genDragCommit = () => {
    const live = genLiveDrag.current;
    if (live) {
      genLiveDrag.current = null;
      setGenParam(live.layer, { dx: live.dx, dy: live.dy });
    }
  };

  /** 按当前参数合成一张成品（不上列表）：「生成」「保存」与「快应用换壁纸」共用同一条 */
  const genRenderOnce = async (): Promise<string | null> => {
    const inv = invoke;
    const plan = genPlan;
    const session = binSession.current;
    if (!inv || !plan?.config) return null;
    const trial = currentStep === "photo_trial";
    if (!trial && !session?.model) return null;
    return (await inv("watchface_generator_render", {
      watchfaceId: trial ? plan.watchfaceId || "" : session?.model?.watchfaceId || "",
      configJson: JSON.stringify(plan.config),
      paramsJson: JSON.stringify(genEffParams),
      // 纯色层不传照片：Rust 见 fill 就按遮罩填色
      photosB64: genLayers.map((l, i) => (genEffParams[i]?.fill ? "" : (l.full || l.prev || ""))),
      colorI: genColor
    })) as string | null;
  };

  /** 成品进壁纸列表（列表是头插的：最新的在最前） */
  const genPushWallpaper = (png: string) => {
    const total = wallpapers.length + 1;
    setWallpapers(prev => [`data:image/png;base64,${png}`, ...prev]);
    wallpaperMeta.current = [
      { b64: png, crop: null, name: `生成壁纸 ${total}`, generated: true },
      ...wallpaperMeta.current
    ];
    setCurrentWallpaperIndex(0);
    return total;
  };

  /** 生成/保存之后把这一页的编辑现场清干净（照片、参数、拖拽、解码缓存） */
  const resetGenEditing = (cfg: GenConfig) => {
    setGenLayers(cfg.photos.map(() => ({ prev: "", full: "" })));
    setGenParams(cfg.photos.map(ph => defaultGenParams(ph)));
    setGenSolidModes(cfg.photos.map(() => false));
    {
      const frameIdx = cfg.photos.findIndex(ph => ph.base === "frame");
      setGenActive(frameIdx >= 0 ? frameIdx : 0);
    }
    genImgs.current = new Map();
    genLiveDrag.current = null;
    genLastFill.current = {};
  };

  return {
    processingPhoto, processingPhotoRef, pickGenPhoto, setGenParam, resetGenLayer, setGenSolidMode,
    setGenFillColor, drawGenPreview, ensureGenImg, loadGenFrame, genDragStart, genDragDelta,
    genDragCommit, genRenderOnce, genPushWallpaper, resetGenEditing,
  };
}
