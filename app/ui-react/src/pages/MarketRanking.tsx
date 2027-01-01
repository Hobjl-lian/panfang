import { useLayoutEffect, useRef } from "react";
import { CaretDown, NumberCircleOne, NumberCircleTwo, NumberCircleThree } from "@phosphor-icons/react";
import {
  categories,
  names,
  isPlugin,
  matches,
  ranked,
  type MarketSession,
  type Section,
  type Work,
} from "../app/marketDiscovery";
import { useMarketOrder } from "../app/marketOrder";
import { useAppCtx } from "../app/AppContext";
import { useMarketWindow } from "../app/useMarketWindow";
import { marketAuthorName } from "../app/marketUtils";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";
import MarketFilterPopover from "../components/MarketFilterPopover";
import { PfListActions } from "../components/Button";
import { AppIconFrame } from "../DialPreviewFrame";
import { PluginMarketTab } from "../plugin/PluginMarketTab";
import { findInstalledPluginForMarket, PluginIconFrame } from "../plugin/pluginUiHelpers";
import { AnimatedFace, AppRow, MarketThumbnail } from "./MarketCards";
import type { Catalogue } from "./MarketBrowser";

const dimensions = ["综合热榜", "免费榜", "新锐飙升"];
const sections: Section[] = ["watchface", "app", "ext_theme", "plugin"];

function Art({ work, section, position }: { work: Work; section: Section; position: number }) {
  const size = position === 1 ? 64 : position <= 3 ? 56 : 48;
  if (isPlugin(work)) return <PluginIconFrame size={size} src={work.iconUrl} />;
  if (section !== "watchface") return <AppIconFrame size={size} src={work.coverUrl} />;
  const ratio = work.screen[0] / work.screen[1];
  const limit = Math.min(136, Math.floor(((window.innerWidth - 56) / 3 - 9) / ratio));
  const h = position > 3 ? Math.min(78, Math.floor(size / ratio)) : position === 1 ? limit : Math.round(limit * 0.9);
  return (
    <MarketThumbnail face={work} height={h}>
      {work.animationUrl ? <AnimatedFace face={work} /> : undefined}
    </MarketThumbnail>
  );
}

export function Ranking({
  data,
  section,
  session,
  update,
  scroll,
}: {
  data: Catalogue;
  section: Section;
  session: MarketSession;
  update: (patch: MarketSession) => void;
  scroll: React.RefObject<HTMLDivElement | null>;
}) {
  const ctx = useAppCtx();
  const anchor = useRef<HTMLDivElement>(null);
  const open = ctx.marketTagMenu;
  const types = sections.filter((c) => c !== "ext_theme" || data.showExt);
  const selected = session.chart ?? section;
  const chart = types.includes(selected) ? selected : "watchface";
  const dim = session.dimension ?? 0;
  const available = data[chart].filter(item => dim !== 1 || matches(item, "free"));
  const options = categories(chart, ctx.marketHome).filter((cat) =>
    available.some((item) => matches(item, cat.code)),
  );
  const zone = options.find((cat) => cat.code === session.zone);
  const { scope, ready, faceSnapshot, appSnapshot } = ctx.marketOrdering;
  const snapshot = chart === "plugin" ? JSON.stringify(data.plugin.map(x => [x.id, x.updatedAt]))
    : chart === "watchface" ? faceSnapshot : appSnapshot;
  const order = useMarketOrder(scope, ready && data[chart].length
    ? { scene: "ranking", channel: chart, dim, zone: zone?.code } : null, snapshot);
  const list = ranked(available.filter((item) => matches(item, zone?.code)), dim, chart, order.data?.ids);
  const limit = useMarketWindow(list, true, 1, scroll, session.limit);
  useLayoutEffect(() => {
    session.limit = Math.max(session.limit ?? 72, limit);
  }, [limit, session]);
  const loading =
    chart === "plugin"
      ? ctx.marketPlugins.loading && !ctx.marketPlugins.items.length
      : chart === "watchface"
        ? ctx.facePager.more || ctx.marketLoading
        : ctx.appPager.more || ctx.marketAppsLoading;
  const error =
    chart === "plugin"
      ? ["offline", "error"].includes(ctx.marketPlugins.marketState)
        ? ctx.marketPlugins.marketError
        : ""
      : chart === "watchface"
        ? ctx.marketError
        : ctx.marketAppsError;
  const detail = (x: Work) =>
    isPlugin(x)
      ? ctx.openMarketPluginDetail(x.id, findInstalledPluginForMarket(ctx.marketPlugins.installed, x)?.pluginId)
      : ctx.openMarketFace(x);
  return (
    <>
      <div className="ranktools">
        <div className="ranktypes" role="group" aria-label="榜单类型">
          {types.map((c) => (
            <button
              key={c}
              aria-label={names[c] + "榜"}
              className="pf-press"
              aria-pressed={chart === c}
              onClick={() => update({ chart: c, zone: "" })}
            >
              {names[c]}
            </button>
          ))}
        </div>
        <div className="rankline" ref={anchor}>
          <div className="dims" role="group" aria-label="榜单排序">
            {dimensions.map((d, i) => (
              <button
                key={d}
                className="pf-press"
                aria-pressed={dim === i}
                onClick={() => update({ dimension: i, zone: "" })}
              >
                {d}
              </button>
            ))}
          </div>
          {!!options.length && (
            <button
              className="zone pf-press"
              aria-expanded={open}
              aria-pressed={!!zone}
              onClick={() => ctx.setMarketTagMenu(!open)}
            >
              {zone?.label || "全部分区"}
              <CaretDown size={13} />
            </button>
          )}
          {open && (
            <MarketFilterPopover anchor={anchor} label="选择分区" onClose={ctx.closeMarketFilters} compact>
              <div className="market-options">
                <div role="group">
                  {[{ code: "", label: "全部分区" }, ...options].map((cat) => (
                    <button
                      key={cat.code}
                      aria-pressed={(zone?.code ?? "") === cat.code}
                      onClick={() => update({ zone: cat.code })}
                    >
                      {cat.label}
                    </button>
                  ))}
                </div>
              </div>
            </MarketFilterPopover>
          )}
        </div>
      </div>
      {error ? (
        <LoadError
          message={error}
          onRetry={() =>
            void (chart === "plugin"
              ? ctx.marketPlugins.loadMarket()
              : chart === "watchface"
                ? ctx.loadMarket()
                : ctx.loadMarketApps())
          }
        />
      ) : loading || order.loading ? (
        <LoadingState label="正在整理榜单…" />
      ) : !list.length ? (
        <EmptyState title="暂无符合条件的上榜作品" />
      ) : (
        <div className="charts8">
          <div className="podium8" aria-label="榜单前三名">
            {list.slice(0, 3).map((x, i) => {
              const Digit = [NumberCircleOne, NumberCircleTwo, NumberCircleThree][i];
              const title = isPlugin(x) ? x.displayName : x.name;
              return (
                <button
                  className={"step pf-press step" + (i + 1)}
                  aria-label={"第" + (i + 1) + "名 " + title}
                  key={x.id}
                  onClick={() => detail(x)}
                >
                  <span className="dial-shell">
                    <Art work={x} section={chart} position={i + 1} />
                  </span>
                  <span className="caption truncate">{title}</span>
                  <span className="step-base">
                    <Digit size={27} weight="fill" />
                  </span>
                </button>
              );
            })}
          </div>
          <div className="ranks">
            {list.slice(3, limit).map((x, i) =>
              isPlugin(x) ? (
                <PluginMarketTab item={x} key={x.id} rank={i + 4} />
              ) : chart !== "watchface" ? (
                <AppRow app={x} key={x.id} rank={i + 4} />
              ) : (
                <div key={x.id} className="market-row rank-face relative flex items-center gap-3">
                  <strong className="place">{i + 4}</strong>
                  <span className="rank-preview">
                    <Art work={x} section={chart} position={i + 4} />
                  </span>
                  <div className="flex-1 min-w-0">
                    <button
                      className="pf-title block truncate max-w-full after:absolute after:inset-0"
                      onClick={() => detail(x)}
                    >
                      {x.name}
                    </button>
                    <p className="pf-meta mt-1 truncate">{x.description || marketAuthorName(x)}</p>
                  </div>
                  <PfListActions
                    name={x.name}
                    className="relative z-10"
                    variant="primary"
                    label="查看"
                    onAction={() => detail(x)}
                  />
                </div>
              ),
            )}
          </div>
        </div>
      )}
    </>
  );
}
