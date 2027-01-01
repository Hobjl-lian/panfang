import { useLayoutEffect, useRef } from "react";
import { assetUrl } from "../app/marketDiscovery";

// 原生 img 无法暂停动图，改为按帧绘制。旧 WebView 或素材加载失败时保留静态封面。
export default function CreatorWebpCover({ animation, poster, centered, frozen }: {
  animation: string;
  poster: string;
  centered: boolean;
  frozen: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const nextFrame = useRef(0);
  useLayoutEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    if (!centered) {
      nextFrame.current = 0;
      canvas.style.opacity = "0";
      return;
    }
    if (frozen || typeof ImageDecoder === "undefined") return;
    const ctx = canvas.getContext("2d");
    const url = assetUrl(animation);
    if (!ctx || !url) return;
    const controller = new AbortController();
    const { signal } = controller;
    let decoder: ImageDecoder | undefined;
    let timer: number | undefined;
    async function play() {
      const response = await fetch(url!, { signal });
      if (!response.ok) return;
      const data = await response.arrayBuffer();
      if (signal.aborted) return;
      const source = decoder = new ImageDecoder({ type: "image/webp", data });
      await source.tracks.ready;
      const count = source.tracks.selectedTrack?.frameCount;
      if (!count || signal.aborted) return;
      const draw = async () => {
        const index = nextFrame.current % count;
        const { image } = await source.decode({ frameIndex: index });
        try {
          if (signal.aborted) return;
          if (canvas!.width !== image.displayWidth) canvas!.width = image.displayWidth;
          if (canvas!.height !== image.displayHeight) canvas!.height = image.displayHeight;
          ctx!.drawImage(image, 0, 0);
          canvas!.style.opacity = "1";
          nextFrame.current = (index + 1) % count;
          if (count > 1) timer = window.setTimeout(() => void draw().catch(stop), Math.max(33, (image.duration ?? 100000) / 1000));
        } finally {
          image.close();
        }
      };
      await draw();
    }
    function stop() {
      controller.abort();
      window.clearTimeout(timer);
      decoder?.close();
      decoder = undefined;
    }
    void play().catch(stop);
    return stop;
  }, [animation, centered, frozen]);
  return <>
    <img src={poster} alt="" className="size-full object-cover" decoding="async" />
    <canvas ref={ref} aria-hidden="true" className="absolute inset-0 size-full object-cover" style={{ opacity: 0 }} />
  </>;
}
