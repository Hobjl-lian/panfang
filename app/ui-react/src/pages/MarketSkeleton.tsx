import { useLayoutEffect, useState } from "react";
import { useAppCtx } from "../app/AppContext";
import { previewCornerRadius } from "../DialPreviewFrame";
import { featuredFaceSize } from "./MarketCards";
import { PreviewGrid } from "../components/PageElements";

// 只承接空列表的等待时间，不保留上一批作品或模拟可点击的按钮。
export function MarketSkeleton({ rows = false, featured = false }: { rows?: boolean; featured?: boolean }) {
  const { resourceBucket, marketColumns, marketScreen, paidAfdianId } = useAppCtx();
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    setReady(false);
    const timer = window.setTimeout(() => setReady(true), 150);
    return () => window.clearTimeout(timer);
  }, [resourceBucket, paidAfdianId, rows, featured]);
  if (!ready) return null;
  const columns = marketColumns === 2 ? 2 : 3;
  const [w, h] = marketScreen ?? [0, 0];
  const ratio = w && h ? w / h : 0.58;
  if (featured) {
    const screen: [number, number] = w && h ? [w, h] : [58, 100];
    const { width, height, cardWidth } = featuredFaceSize(screen);
    const borderRadius = previewCornerRadius(screen, width);
    return (
      <div role="status" aria-label="正在加载作品" className="market-skeleton featured">
        {Array.from({ length: 6 }, (_, i) => (
          <section key={i} aria-hidden="true">
            <div className="heading"><i className="w-20 h-4 rounded-full" /><i className="w-10 h-3 rounded-full" /></div>
            <div className="market-shelf">
              {Array.from({ length: 5 }, (_, j) => (
                <div key={j} className={i % 2 ? "market-shelf-app pf-card-border" : "market-shelf-face flex flex-col items-center"}
                  style={i % 2 ? undefined : { width: cardWidth }}>
                  {i % 2 ? <i className="size-[60px] rounded-full" /> : (
                    <i style={{ width, height, borderRadius }} />
                  )}
                  <div className="mt-2 w-3/4 pf-fs-14 flex items-center" style={{ height: "1.375em" }}>
                    <i className="w-full h-3 rounded-full" />
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    );
  }
  const height = 146;
  return (
    <div role="status" aria-label="正在加载作品" className="market-skeleton">
      {rows ? Array.from({ length: 6 }, (_, i) => (
        <div key={i} aria-hidden="true" className="flex gap-3 items-center py-3">
          <i className="size-12 rounded-2xl" />
          <div className="flex-1"><i className="w-3/5 h-3 rounded-full" /><i className="mt-2 w-2/5 h-2.5 rounded-full" /></div>
          <i className="w-16 h-8 rounded-full" />
        </div>
      )) : (
        <PreviewGrid columns={columns} maxWidth={height}>
          {width => Array.from({ length: columns * 2 }, (_, i) => (
            <div key={i} aria-hidden="true" className="w-full flex flex-col items-center">
              <i className="rounded-[24px]" style={{ width: Math.min(width, height * ratio), height: Math.min(height, width / ratio) }} />
              <i className="w-3/4 mt-3 h-3 rounded-full" />
              <i className="w-2/5 mt-2 h-2.5 rounded-full" />
            </div>
          ))}
        </PreviewGrid>
      )}
    </div>
  );
}
