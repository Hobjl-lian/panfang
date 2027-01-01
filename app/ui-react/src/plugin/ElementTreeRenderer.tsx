import { reportFailure } from "../app/diagnosticEvents.ts";
import { PfCheckbox } from "../components/Button";
/**
 * 盘坊创作者插件系统 — API 2–4 白名单元素树安全渲染器
 *
 * 特性与安全边界：
 * - 严格基于 `sanitizeElementTree` 输出的白名单 AST 渲染全部 44 类组件与 14 类事件；
 * - 零 `dangerouslySetInnerHTML`，SVG 仅用 React 几何节点安全绘制；
 * - DIALOG / DROPDOWN_MENU / CONTEXT_MENU 全部通过容器内 Portal（`portalHostRef`）挂载在
 *   插件隔离容器内部，配合 `isolation: isolate` 与 `overflow: hidden`，绝不覆盖宿主顶栏、返回键或权限弹窗；
 * - 支持 `CardRegistration`（`ELEMENT` 卡片与 `TEXT` 卡片）渲染；
 * - 超大树/深层嵌套截断时展示非阻塞降级提示，并内置 React ErrorBoundary 兜底。
 */

import React, {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ErrorInfo,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ShieldWarning, WarningCircle, X } from "@phosphor-icons/react";
import {
  isAllowedRegisteredEvent,
  sanitizeElementTree,
  type SanitizedElementNode,
  type SanitizedElementTree,
  type SanitizeTreeOptions,
  type SafeSvgPrimitive,
} from "./elementTreeSecurity";
import type {
  CardRegistration,
  PluginUiEventType,
  RawPluginElementNode,
} from "./types";

// ---------------------------------------------------------------- ErrorBoundary

interface ErrorBoundaryProps {
  pluginName?: string;
  onReset?: () => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class PluginErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, errorMessage: "" };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || "插件界面渲染出现异常",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    reportFailure("plugin", "render", error);
    console.error("[plugin/renderer] PluginErrorBoundary caught:", error, info.componentStack);
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="rounded-2xl bg-[var(--pf-danger-8)] border border-[var(--pf-danger-10)] p-4 flex flex-col gap-2"
        >
          <div className="flex items-center gap-2 text-[var(--pf-danger)] pf-fs-14 font-semibold">
            <WarningCircle weight="fill" className="size-5 shrink-0" />
            <span>暂时无法显示插件内容</span>
          </div>
          {this.props.onReset && (
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, errorMessage: "" });
                this.props.onReset?.();
              }}
              className="self-start mt-1 px-3 py-1.5 rounded-full bg-[var(--pf-card)] border border-[var(--pf-bd-10)] pf-fs-12 font-medium text-[var(--pf-ink)] cursor-pointer"
            >
              重试
            </button>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

// ---------------------------------------------------------------- 容器内 Portal 与复合组件上下文

interface RendererContextValue {
  portalContainer: HTMLElement | null;
  dispatchEvent: (eventId: string, eventType: PluginUiEventType, payload?: string) => void;
}

const RendererContext = createContext<RendererContextValue>({
  portalContainer: null,
  dispatchEvent: () => {},
});

interface TabsContextValue {
  activeValue: string;
  setActiveValue: (val: string) => void;
}
const TabsContext = createContext<TabsContextValue>({
  activeValue: "",
  setActiveValue: () => {},
});

interface OverlayContextValue {
  open: boolean;
  setOpen: (next: boolean) => void;
  titleId: string;
}
const DialogContext = createContext<OverlayContextValue>({
  open: false,
  setOpen: () => {},
  titleId: "",
});
const DropdownContext = createContext<{
  open: boolean;
  setOpen: (next: boolean) => void;
}>({ open: false, setOpen: () => {} });
const ContextMenuContext = createContext<{
  open: boolean;
  setOpen: (next: boolean) => void;
}>({ open: false, setOpen: () => {} });

// ---------------------------------------------------------------- 事件处理器映射（14 类事件）

const LONG_PRESS_DELAY_MS = 500;

function useElementEventHandlers(
  node: SanitizedElementNode,
  dispatchEvent: RendererContextValue["dispatchEvent"],
) {
  const longPressTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
        longPressTimerRef.current = null;
      }
    };
  }, []);

  const listenersByType = useMemo(() => {
    const map = new Map<PluginUiEventType, string[]>();
    for (const item of node.eventListeners) {
      const arr = map.get(item.event);
      if (arr) arr.push(item.id);
      else map.set(item.event, [item.id]);
    }
    return map;
  }, [node.eventListeners]);

  const fire = useCallback(
    (type: PluginUiEventType, payload = "") => {
      const ids = listenersByType.get(type);
      if (!ids || ids.length === 0) return;
      for (const id of ids) {
        dispatchEvent(id, type, payload);
      }
    },
    [listenersByType, dispatchEvent],
  );

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  }, []);

  const handlers = useMemo(() => {
    const h: Record<string, (ev: unknown) => void> = {};

    if (listenersByType.has("CLICK")) {
      h.onClick = () => fire("CLICK", "");
    }
    if (listenersByType.has("HOVER") || listenersByType.has("MOUSEENTER")) {
      h.onMouseEnter = () => {
        if (listenersByType.has("HOVER")) fire("HOVER", "enter");
        if (listenersByType.has("MOUSEENTER")) fire("MOUSEENTER", "");
      };
    }
    if (listenersByType.has("MOUSELEAVE")) {
      h.onMouseLeave = () => fire("MOUSELEAVE", "");
    }
    if (listenersByType.has("FOCUS")) {
      h.onFocus = () => fire("FOCUS", "");
    }
    if (listenersByType.has("BLUR")) {
      h.onBlur = () => fire("BLUR", "");
    }
    if (listenersByType.has("POINTERDOWN") || listenersByType.has("LONG-PRESS")) {
      h.onPointerDown = (e: unknown) => {
        const pe = e as React.PointerEvent;
        if (listenersByType.has("POINTERDOWN")) {
          fire(
            "POINTERDOWN",
            JSON.stringify({ x: Math.round(pe?.clientX ?? 0), y: Math.round(pe?.clientY ?? 0) }),
          );
        }
        if (listenersByType.has("LONG-PRESS")) {
          clearLongPress();
          longPressTimerRef.current = window.setTimeout(() => {
            longPressTimerRef.current = null;
            fire("LONG-PRESS", "");
          }, LONG_PRESS_DELAY_MS);
        }
      };
    }
    if (listenersByType.has("POINTERUP") || listenersByType.has("LONG-PRESS")) {
      h.onPointerUp = (e: unknown) => {
        clearLongPress();
        if (listenersByType.has("POINTERUP")) {
          const pe = e as React.PointerEvent;
          fire(
            "POINTERUP",
            JSON.stringify({ x: Math.round(pe?.clientX ?? 0), y: Math.round(pe?.clientY ?? 0) }),
          );
        }
      };
      h.onPointerCancel = () => clearLongPress();
    }
    if (listenersByType.has("POINTERMOVE")) {
      h.onPointerMove = (e: unknown) => {
        const pe = e as React.PointerEvent;
        fire(
          "POINTERMOVE",
          JSON.stringify({ x: Math.round(pe?.clientX ?? 0), y: Math.round(pe?.clientY ?? 0) }),
        );
      };
    }
    if (listenersByType.has("KEY-DOWN")) {
      h.onKeyDown = (e: unknown) => {
        const ke = e as React.KeyboardEvent;
        fire("KEY-DOWN", JSON.stringify({ key: ke?.key ?? "", code: ke?.code ?? "" }));
      };
    }
    if (listenersByType.has("KEY-UP")) {
      h.onKeyUp = (e: unknown) => {
        const ke = e as React.KeyboardEvent;
        fire("KEY-UP", JSON.stringify({ key: ke?.key ?? "", code: ke?.code ?? "" }));
      };
    }

    return h;
  }, [listenersByType, fire, clearLongPress]);

  return { handlers, fire, listenersByType };
}

// ---------------------------------------------------------------- 安全 SVG 原语绘制

function renderSvgPrimitive(prim: SafeSvgPrimitive, idx: number): ReactNode {
  const key = `${prim.tag}-${idx}`;
  switch (prim.tag) {
    case "path":
      return <path key={key} {...prim.attrs} />;
    case "circle":
      return <circle key={key} {...prim.attrs} />;
    case "rect":
      return <rect key={key} {...prim.attrs} />;
    case "line":
      return <line key={key} {...prim.attrs} />;
    case "polyline":
      return <polyline key={key} {...prim.attrs} />;
    case "polygon":
      return <polygon key={key} {...prim.attrs} />;
    case "ellipse":
      return <ellipse key={key} {...prim.attrs} />;
    default:
      return null;
  }
}

// ---------------------------------------------------------------- 节点递归渲染

function parseBoolProp(val: string | undefined, fallback = false): boolean {
  if (val === undefined) return fallback;
  const lower = val.trim().toLowerCase();
  if (lower === "true" || lower === "1" || lower === "yes") return true;
  if (lower === "false" || lower === "0" || lower === "no") return false;
  return fallback;
}

function parseNumberProp(val: string | undefined, fallback: number): number {
  if (val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function PluginNodeView({ node }: { node: SanitizedElementNode }) {
  const { portalContainer, dispatchEvent } = useContext(RendererContext);
  const { handlers, fire } = useElementEventHandlers(node, dispatchEvent);
  const domRef = useRef<HTMLElement | null>(null);

  // 同步 scroll-top / scroll-left 伪样式
  useEffect(() => {
    const el = domRef.current;
    if (!el) return;
    if (typeof node.flags.scrollTop === "number") {
      el.scrollTop = node.flags.scrollTop;
    }
    if (typeof node.flags.scrollLeft === "number") {
      el.scrollLeft = node.flags.scrollLeft;
    }
  }, [node.flags.scrollTop, node.flags.scrollLeft]);

  const isDisabled = Boolean(node.flags.disabled || parseBoolProp(node.props.disabled, false));
  const style = node.style as CSSProperties;
  const useDefaultStyle = !node.withoutDefaultStyles;
  const tabIndex =
    typeof node.flags.tabIndex === "number"
      ? node.flags.tabIndex
      : node.props.tabIndex !== undefined
        ? parseNumberProp(node.props.tabIndex, 0)
        : undefined;

  const renderChildren = () =>
    node.children.map((child, idx) => <PluginNodeView key={`${child.id}-${idx}`} node={child} />);

  const childrenOrText = (
    <>
      {node.content}
      {renderChildren()}
    </>
  );

  switch (node.type) {
    // 1. 基础容器与文本
    case "DIV":
      return (
        <div
          ref={(el) => {
            domRef.current = el;
          }}
          style={style}
          tabIndex={tabIndex}
          aria-label={node.props["aria-label"]}
          className={useDefaultStyle ? "min-w-0 max-w-full" : undefined}
          {...handlers}
        >
          {childrenOrText}
        </div>
      );

    case "SPAN":
    case "TEXT":
      return (
        <span style={style} tabIndex={tabIndex} {...handlers}>
          {childrenOrText}
        </span>
      );

    case "P":
      return (
        <p
          style={style}
          tabIndex={tabIndex}
          className={useDefaultStyle ? "pf-fs-14 text-[var(--pf-ink)] leading-relaxed m-0" : undefined}
          {...handlers}
        >
          {childrenOrText}
        </p>
      );

    case "CODE":
      return (
        <code
          style={style}
          className={
            useDefaultStyle
              ? "font-mono pf-fs-12 px-1.5 py-0.5 rounded-lg bg-[var(--pf-bg-6)] text-[var(--pf-ink)] break-all"
              : undefined
          }
          {...handlers}
        >
          {childrenOrText}
        </code>
      );

    case "CARD":
      return (
        <div
          style={style}
          className={
            useDefaultStyle
              ? "bg-[var(--pf-card)] pf-card-border rounded-2xl p-3.5 flex flex-col gap-2"
              : undefined
          }
          {...handlers}
        >
          {childrenOrText}
        </div>
      );

    case "GRID":
      return (
        <div
          style={{ display: "grid", ...style }}
          className={useDefaultStyle ? "gap-2 min-w-0" : undefined}
          {...handlers}
        >
          {childrenOrText}
        </div>
      );

    case "SCROLL_AREA":
      return (
        <div
          ref={(el) => {
            domRef.current = el;
          }}
          style={style}
          className={useDefaultStyle ? "overflow-auto max-w-full min-h-0" : undefined}
          {...handlers}
        >
          {childrenOrText}
        </div>
      );

    case "SEPARATOR":
      return (
        <hr
          style={style}
          aria-orientation={node.props.orientation === "vertical" ? "vertical" : "horizontal"}
          className={
            useDefaultStyle
              ? node.props.orientation === "vertical"
                ? "w-px self-stretch border-0 bg-[var(--pf-bd-8)] mx-1"
                : "h-px w-full border-0 bg-[var(--pf-bd-8)] my-2"
              : undefined
          }
          {...handlers}
        />
      );

    case "BADGE":
      return (
        <span
          style={style}
          className={
            useDefaultStyle
              ? "inline-flex items-center px-2 py-0.5 rounded-full pf-fs-11 font-semibold bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
              : undefined
          }
          {...handlers}
        >
          {childrenOrText}
        </span>
      );

    case "TOOLTIP":
      return (
        <span
          style={style}
          title={node.props.title || node.props.label || node.content || undefined}
          className={useDefaultStyle ? "inline-flex items-center" : undefined}
          {...handlers}
        >
          {childrenOrText}
        </span>
      );

    // 2. 交互与表单组件
    case "BUTTON":
      return (
        <button
          type="button"
          disabled={isDisabled}
          style={style}
          tabIndex={tabIndex}
          aria-label={node.props["aria-label"]}
          className={
            useDefaultStyle
              ? "inline-flex items-center justify-center gap-1.5 min-h-11 px-4 py-2 rounded-2xl bg-[var(--pf-primary-solid)] text-white pf-fs-14 font-semibold disabled:opacity-45 cursor-pointer pf-press"
              : undefined
          }
          {...handlers}
        >
          {childrenOrText}
        </button>
      );

    case "INPUT":
      return (
        <PluginInputNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        />
      );

    case "TEXTAREA":
      return (
        <PluginTextareaNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        />
      );

    case "SWITCH":
      return (
        <PluginSwitchNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        />
      );

    case "CHECKBOX":
      return (
        <PluginCheckboxNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          handlers={handlers}
          fire={fire}
        />
      );

    case "SLIDER":
      return (
        <PluginSliderNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        />
      );

    case "PROGRESS": {
      const max = Math.max(1, parseNumberProp(node.props.max, 100));
      const val = Math.max(0, Math.min(max, parseNumberProp(node.props.value ?? node.content ?? undefined, 0)));
      const pct = Math.round((val / max) * 100);
      return (
        <div
          role="progressbar"
          aria-valuenow={val}
          aria-valuemin={0}
          aria-valuemax={max}
          style={style}
          className={
            useDefaultStyle
              ? "w-full h-2.5 rounded-full bg-[var(--pf-bg-6)] overflow-hidden"
              : undefined
          }
          {...handlers}
        >
          <div
            className="h-full rounded-full bg-[var(--pf-primary)] transition-[width] duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
      );
    }

    case "SELECT":
      return (
        <PluginSelectNode
          node={node}
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {renderChildren()}
        </PluginSelectNode>
      );

    case "OPTION":
      return (
        <option
          value={node.props.value ?? node.content ?? ""}
          disabled={isDisabled}
          style={style}
        >
          {node.content ?? node.props.label ?? node.props.value ?? ""}
        </option>
      );

    // 3. 安全媒体与静态 SVG
    case "IMAGE": {
      const src = node.props.src;
      if (!src) {
        return (
          <div
            style={style}
            className="rounded-xl bg-[var(--pf-bg-4)] border border-[var(--pf-bd-6)] px-3 py-2 pf-fs-12 text-[var(--pf-muted)] inline-flex items-center gap-1.5"
          >
            <ShieldWarning className="size-4 shrink-0" />
            <span>图片地址不可用或已被安全策略拦截</span>
          </div>
        );
      }
      return (
        <img
          src={src}
          alt={node.props.alt || ""}
          width={node.width ?? undefined}
          height={node.height ?? undefined}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          style={style}
          className={useDefaultStyle ? "max-w-full rounded-xl object-contain" : undefined}
          {...handlers}
        />
      );
    }

    case "VIDEO": {
      const src = node.props.src;
      if (!src) return null;
      return (
        <video
          src={src}
          poster={node.props.poster}
          controls={parseBoolProp(node.props.controls, true)}
          loop={parseBoolProp(node.props.loop, false)}
          muted={parseBoolProp(node.props.muted, false)}
          playsInline
          width={node.width ?? undefined}
          height={node.height ?? undefined}
          style={style}
          className={useDefaultStyle ? "max-w-full rounded-xl bg-black" : undefined}
          {...handlers}
        />
      );
    }

    case "AUDIO": {
      const src = node.props.src;
      if (!src) return null;
      return (
        <audio
          src={src}
          controls={parseBoolProp(node.props.controls, true)}
          loop={parseBoolProp(node.props.loop, false)}
          muted={parseBoolProp(node.props.muted, false)}
          style={style}
          className={useDefaultStyle ? "w-full" : undefined}
          {...handlers}
        />
      );
    }

    case "SVG": {
      const doc = node.svgDoc;
      if (!doc || doc.primitives.length === 0) {
        return null;
      }
      return (
        <svg
          viewBox={node.props.viewBox || doc.viewBox}
          width={node.width ?? 24}
          height={node.height ?? 24}
          fill={node.props.fill || "currentColor"}
          stroke={node.props.stroke}
          strokeWidth={node.props.strokeWidth}
          aria-hidden="true"
          style={style}
          {...handlers}
        >
          {doc.primitives.map((prim, idx) => renderSvgPrimitive(prim, idx))}
        </svg>
      );
    }

    // 4. 复合组件：Tabs
    case "TABS_ROOT":
      return (
        <PluginTabsRoot node={node} style={style} useDefaultStyle={useDefaultStyle}>
          {renderChildren()}
        </PluginTabsRoot>
      );
    case "TABS_LIST":
      return (
        <div
          role="tablist"
          style={style}
          className={
            useDefaultStyle
              ? "flex items-center gap-1 p-1 rounded-2xl bg-[var(--pf-seg-bg)] border border-[var(--pf-bd-6)]"
              : undefined
          }
          {...handlers}
        >
          {renderChildren()}
        </div>
      );
    case "TABS_TRIGGER":
      return (
        <PluginTabsTrigger
          node={node}
          style={style}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginTabsTrigger>
      );
    case "TABS_CONTENT":
      return (
        <PluginTabsContent node={node} style={style} useDefaultStyle={useDefaultStyle}>
          {childrenOrText}
        </PluginTabsContent>
      );

    // 5. 复合组件：Dialog（强制容器内 Portal，绝不遮挡宿主顶栏与权限弹窗）
    case "DIALOG_ROOT":
      return <PluginDialogRoot node={node}>{renderChildren()}</PluginDialogRoot>;
    case "DIALOG_TRIGGER":
      return (
        <PluginDialogTrigger
          style={style}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginDialogTrigger>
      );
    case "DIALOG_CONTENT":
      return (
        <PluginDialogContent
          portalContainer={portalContainer}
          style={style}
          useDefaultStyle={useDefaultStyle}
        >
          {childrenOrText}
        </PluginDialogContent>
      );
    case "DIALOG_TITLE":
      return (
        <h4
          style={style}
          className={useDefaultStyle ? "pf-fs-16 font-semibold text-[var(--pf-ink)] m-0" : undefined}
        >
          {childrenOrText}
        </h4>
      );
    case "DIALOG_DESCRIPTION":
      return (
        <p
          style={style}
          className={useDefaultStyle ? "pf-fs-13 text-[var(--pf-muted)] leading-relaxed m-0" : undefined}
        >
          {childrenOrText}
        </p>
      );
    case "DIALOG_CLOSE":
      return (
        <PluginDialogClose
          style={style}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginDialogClose>
      );

    // 6. 复合组件：Dropdown Menu（容器内 Portal）
    case "DROPDOWN_MENU_ROOT":
      return <PluginDropdownRoot node={node}>{renderChildren()}</PluginDropdownRoot>;
    case "DROPDOWN_MENU_TRIGGER":
      return (
        <PluginDropdownTrigger
          style={style}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginDropdownTrigger>
      );
    case "DROPDOWN_MENU_CONTENT":
      return (
        <PluginDropdownContent
          portalContainer={portalContainer}
          style={style}
          useDefaultStyle={useDefaultStyle}
        >
          {childrenOrText}
        </PluginDropdownContent>
      );
    case "DROPDOWN_MENU_ITEM":
      return (
        <PluginDropdownItem
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginDropdownItem>
      );
    case "DROPDOWN_MENU_SEPARATOR":
      return <hr className="h-px w-full border-0 bg-[var(--pf-bd-6)] my-1" style={style} />;

    // 7. 复合组件：Context Menu（容器内 Portal）
    case "CONTEXT_MENU_ROOT":
      return <PluginContextMenuRoot node={node}>{renderChildren()}</PluginContextMenuRoot>;
    case "CONTEXT_MENU_TRIGGER":
      return (
        <PluginContextMenuTrigger style={style} handlers={handlers}>
          {childrenOrText}
        </PluginContextMenuTrigger>
      );
    case "CONTEXT_MENU_CONTENT":
      return (
        <PluginContextMenuContent
          portalContainer={portalContainer}
          style={style}
          useDefaultStyle={useDefaultStyle}
        >
          {childrenOrText}
        </PluginContextMenuContent>
      );
    case "CONTEXT_MENU_ITEM":
      return (
        <PluginContextMenuItem
          style={style}
          isDisabled={isDisabled}
          useDefaultStyle={useDefaultStyle}
          handlers={handlers}
          fire={fire}
        >
          {childrenOrText}
        </PluginContextMenuItem>
      );
    case "CONTEXT_MENU_SEPARATOR":
      return <hr className="h-px w-full border-0 bg-[var(--pf-bd-6)] my-1" style={style} />;

    default:
      return null;
  }
}

// ---------------------------------------------------------------- 受控表单子组件

function PluginInputNode({
  node,
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
}) {
  const initialVal = node.props.value ?? node.props.defaultValue ?? node.props.default_value ?? node.content ?? "";
  const [val, setVal] = useState(initialVal);
  useEffect(() => {
    if (node.props.value !== undefined) setVal(node.props.value);
  }, [node.props.value]);

  return (
    <input
      type={node.props.type || "text"}
      value={val}
      placeholder={node.props.placeholder}
      disabled={isDisabled}
      readOnly={parseBoolProp(node.props.readOnly ?? node.props.readonly, false)}
      min={node.props.min}
      max={node.props.max}
      step={node.props.step}
      maxLength={node.props.maxLength ? parseNumberProp(node.props.maxLength, 1024) : undefined}
      style={style}
      className={
        useDefaultStyle
          ? "w-full rounded-2xl bg-[var(--pf-control-bg)] border border-[var(--pf-bd-10)] px-3.5 py-2 pf-fs-14 text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] focus:outline-none focus:border-[var(--pf-primary)]"
          : undefined
      }
      {...handlers}
      onChange={(e) => {
        const next = e.target.value;
        setVal(next);
        fire("INPUT", next);
        fire("CHANGE", next);
      }}
    />
  );
}

function PluginTextareaNode({
  node,
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
}) {
  const initialVal = node.props.value ?? node.props.defaultValue ?? node.props.default_value ?? node.content ?? "";
  const [val, setVal] = useState(initialVal);
  useEffect(() => {
    if (node.props.value !== undefined) setVal(node.props.value);
  }, [node.props.value]);

  return (
    <textarea
      value={val}
      placeholder={node.props.placeholder}
      disabled={isDisabled}
      readOnly={parseBoolProp(node.props.readOnly ?? node.props.readonly, false)}
      rows={parseNumberProp(node.props.rows, 3)}
      style={style}
      className={
        useDefaultStyle
          ? "w-full rounded-2xl bg-[var(--pf-control-bg)] border border-[var(--pf-bd-10)] px-3.5 py-2 pf-fs-14 text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] focus:outline-none focus:border-[var(--pf-primary)] resize-y"
          : undefined
      }
      {...handlers}
      onChange={(e) => {
        const next = e.target.value;
        setVal(next);
        fire("INPUT", next);
        fire("CHANGE", next);
      }}
    />
  );
}

function PluginSwitchNode({
  node,
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
}) {
  const init = parseBoolProp(node.props.checked ?? node.props.defaultChecked ?? node.props.default_checked, false);
  const [checked, setChecked] = useState(init);
  useEffect(() => {
    if (node.props.checked !== undefined) setChecked(parseBoolProp(node.props.checked, false));
  }, [node.props.checked]);

  return (
    <button
      type="button"
      role="switch"
      aria-label={node.props["aria-label"] || node.props.label || "开关"}
      aria-checked={checked}
      disabled={isDisabled}
      style={style}
      className={
        useDefaultStyle
          ? `relative inline-flex items-center w-11 h-6 rounded-full p-0.5 after:absolute after:inset-x-0 after:-inset-y-2.5 transition-colors cursor-pointer disabled:opacity-45 ${
              checked ? "bg-[var(--pf-primary-solid)]" : "bg-[var(--pf-i-35)]"
            }`
          : undefined
      }
      {...handlers}
      onClick={() => {
        if (isDisabled) return;
        const next = !checked;
        setChecked(next);
        fire("CHANGE", String(next));
        fire("CLICK", String(next));
      }}
    >
      <span
        className={`block size-5 rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-5" : "translate-x-0"
        }`}
      />
    </button>
  );
}

function PluginCheckboxNode({
  node,
  style,
  isDisabled,
  handlers,
  fire,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
}) {
  const init = parseBoolProp(node.props.checked ?? node.props.defaultChecked ?? node.props.default_checked, false);
  const [checked, setChecked] = useState(init);
  useEffect(() => {
    if (node.props.checked !== undefined) setChecked(parseBoolProp(node.props.checked, false));
  }, [node.props.checked]);

  return (
    <PfCheckbox style={style} checked={checked} disabled={isDisabled} {...handlers}
      aria-label={node.content ? undefined : "插件选项"}
      onChange={(e) => {
        const next = e.target.checked;
        setChecked(next);
        fire("CHANGE", String(next));
      }}>
      {node.content && <span className="pf-fs-14 text-[var(--pf-ink)]">{node.content}</span>}
    </PfCheckbox>
  );
}

function PluginSliderNode({
  node,
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
}) {
  const min = parseNumberProp(node.props.min, 0);
  const max = parseNumberProp(node.props.max, 100);
  const step = parseNumberProp(node.props.step, 1);
  const init = parseNumberProp(node.props.value ?? node.props.defaultValue, min);
  const [val, setVal] = useState(init);
  useEffect(() => {
    if (node.props.value !== undefined) setVal(parseNumberProp(node.props.value, min));
  }, [node.props.value, min]);

  return (
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={val}
      disabled={isDisabled}
      style={style}
      className={useDefaultStyle ? "w-full accent-[var(--pf-primary)] cursor-pointer" : undefined}
      {...handlers}
      onChange={(e) => {
        const next = Number(e.target.value);
        setVal(next);
        fire("INPUT", String(next));
        fire("CHANGE", String(next));
      }}
    />
  );
}

function PluginSelectNode({
  node,
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const init = node.props.value ?? node.props.defaultValue ?? node.props.default_value ?? "";
  const [val, setVal] = useState(init);
  useEffect(() => {
    if (node.props.value !== undefined) setVal(node.props.value);
  }, [node.props.value]);

  return (
    <select
      value={val}
      disabled={isDisabled}
      style={style}
      className={
        useDefaultStyle
          ? "rounded-2xl bg-[var(--pf-control-bg)] border border-[var(--pf-bd-10)] px-3 py-2 pf-fs-14 text-[var(--pf-ink)] focus:outline-none focus:border-[var(--pf-primary)]"
          : undefined
      }
      {...handlers}
      onChange={(e) => {
        const next = e.target.value;
        setVal(next);
        fire("CHANGE", next);
      }}
    >
      {children}
    </select>
  );
}

// ---------------------------------------------------------------- 复合组件：Tabs / Dialog / Menus（容器内 Portal）

function PluginTabsRoot({
  node,
  style,
  useDefaultStyle,
  children,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  useDefaultStyle: boolean;
  children: ReactNode;
}) {
  const initialTab = node.props.value ?? node.props.defaultValue ?? node.props.default_value ?? "";
  const [activeValue, setActiveValue] = useState(initialTab);
  useEffect(() => {
    if (node.props.value !== undefined) setActiveValue(node.props.value);
  }, [node.props.value]);

  return (
    <TabsContext.Provider value={{ activeValue, setActiveValue }}>
      <div style={style} className={useDefaultStyle ? "flex flex-col gap-2" : undefined}>
        {children}
      </div>
    </TabsContext.Provider>
  );
}

function PluginTabsTrigger({
  node,
  style,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { activeValue, setActiveValue } = useContext(TabsContext);
  const tabVal = node.props.value ?? node.content ?? node.id;
  const active = activeValue === tabVal || (!activeValue && tabVal === node.id);

  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      style={style}
      className={
        useDefaultStyle
          ? `flex-1 min-h-8 px-3 py-1 rounded-xl pf-fs-13 font-medium transition-colors cursor-pointer ${
              active
                ? "bg-[var(--pf-card)] text-[var(--pf-ink)] font-semibold shadow-xs"
                : "text-[var(--pf-muted)]"
            }`
          : undefined
      }
      {...handlers}
      onClick={() => {
        setActiveValue(tabVal);
        fire("CLICK", tabVal);
        fire("CHANGE", tabVal);
      }}
    >
      {children}
    </button>
  );
}

function PluginTabsContent({
  node,
  style,
  useDefaultStyle,
  children,
}: {
  node: SanitizedElementNode;
  style: CSSProperties;
  useDefaultStyle: boolean;
  children: ReactNode;
}) {
  const { activeValue } = useContext(TabsContext);
  const tabVal = node.props.value ?? node.id;
  if (activeValue && activeValue !== tabVal) return null;
  return (
    <div role="tabpanel" style={style} className={useDefaultStyle ? "pt-1" : undefined}>
      {children}
    </div>
  );
}

function PluginDialogRoot({
  node,
  children,
}: {
  node: SanitizedElementNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(parseBoolProp(node.props.open ?? node.props.defaultOpen, false));
  useEffect(() => {
    if (node.props.open !== undefined) setOpen(parseBoolProp(node.props.open, false));
  }, [node.props.open]);

  return (
    <DialogContext.Provider value={{ open, setOpen, titleId: `pf-plg-dlg-${node.id}` }}>
      <div className="contents">{children}</div>
    </DialogContext.Provider>
  );
}

function PluginDialogTrigger({
  style,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  style: CSSProperties;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { setOpen } = useContext(DialogContext);
  return (
    <button
      type="button"
      style={style}
      className={
        useDefaultStyle
          ? "inline-flex items-center justify-center px-3.5 py-2 rounded-2xl bg-[var(--pf-bg-6)] text-[var(--pf-ink)] pf-fs-14 font-medium cursor-pointer"
          : undefined
      }
      {...handlers}
      onClick={() => {
        setOpen(true);
        fire("CLICK", "open");
      }}
    >
      {children}
    </button>
  );
}

function PluginDialogContent({
  portalContainer,
  style,
  useDefaultStyle,
  children,
}: {
  portalContainer: HTMLElement | null;
  style: CSSProperties;
  useDefaultStyle: boolean;
  children: ReactNode;
}) {
  const { open, setOpen, titleId } = useContext(DialogContext);
  if (!open || !portalContainer) return null;

  // 强制容器内 Portal：覆盖层使用 absolute inset-0 限制在插件容器内部，严禁脱离覆盖盘坊宿主顶栏或系统权限弹窗
  return createPortal(
    <div
      className="absolute inset-0 z-30 bg-[var(--pf-mask)] flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={style}
        onClick={(e) => e.stopPropagation()}
        className={
          useDefaultStyle
            ? "w-full max-w-xs max-h-[82%] overflow-y-auto bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 shadow-xl flex flex-col gap-3 text-center"
            : "max-w-full max-h-full overflow-auto text-center"
        }
      >
        <div className="flex justify-end -mb-1">
          <button
            type="button"
            aria-label="关闭插件弹窗"
            onClick={() => setOpen(false)}
            className="size-11 rounded-full bg-[var(--pf-bg-6)] text-[var(--pf-muted)] inline-flex items-center justify-center cursor-pointer"
          >
            <X className="size-4" />
          </button>
        </div>
        {children}
      </div>
    </div>,
    portalContainer,
  );
}

function PluginDialogClose({
  style,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  style: CSSProperties;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { setOpen } = useContext(DialogContext);
  return (
    <button
      type="button"
      style={style}
      className={
        useDefaultStyle
          ? "inline-flex items-center justify-center px-3.5 py-2 rounded-2xl bg-[var(--pf-bg-6)] text-[var(--pf-ink)] pf-fs-13 font-medium cursor-pointer"
          : undefined
      }
      {...handlers}
      onClick={() => {
        setOpen(false);
        fire("CLICK", "close");
      }}
    >
      {children}
    </button>
  );
}

function PluginDropdownRoot({
  node,
  children,
}: {
  node: SanitizedElementNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(parseBoolProp(node.props.open ?? node.props.defaultOpen, false));
  return (
    <DropdownContext.Provider value={{ open, setOpen }}>
      <div className="relative inline-flex flex-col">{children}</div>
    </DropdownContext.Provider>
  );
}

function PluginDropdownTrigger({
  style,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  style: CSSProperties;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { open, setOpen } = useContext(DropdownContext);
  return (
    <button
      type="button"
      aria-expanded={open}
      style={style}
      className={
        useDefaultStyle
          ? "inline-flex items-center justify-center px-3 py-1.5 rounded-xl bg-[var(--pf-bg-6)] text-[var(--pf-ink)] pf-fs-13 font-medium cursor-pointer"
          : undefined
      }
      {...handlers}
      onClick={() => {
        setOpen(!open);
        fire("CLICK", String(!open));
      }}
    >
      {children}
    </button>
  );
}

function PluginDropdownContent({
  portalContainer,
  style,
  useDefaultStyle,
  children,
}: {
  portalContainer: HTMLElement | null;
  style: CSSProperties;
  useDefaultStyle: boolean;
  children: ReactNode;
}) {
  const { open, setOpen } = useContext(DropdownContext);
  if (!open || !portalContainer) return null;

  return createPortal(
    <div
      className="absolute inset-0 z-20 bg-[var(--pf-mask)] flex items-end justify-center p-3"
      onClick={() => setOpen(false)}
    >
      <div
        role="menu"
        style={style}
        onClick={(e) => e.stopPropagation()}
        className={
          useDefaultStyle
            ? "w-full max-w-xs max-h-[70%] overflow-y-auto bg-[var(--pf-card)] pf-card-border rounded-2xl p-2 shadow-lg flex flex-col gap-1"
            : "max-w-full max-h-full overflow-auto"
        }
      >
        {children}
      </div>
    </div>,
    portalContainer,
  );
}

function PluginDropdownItem({
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { setOpen } = useContext(DropdownContext);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={isDisabled}
      style={style}
      className={
        useDefaultStyle
          ? "w-full text-left px-3 py-2 rounded-xl pf-fs-13 text-[var(--pf-ink)] hover:bg-[var(--pf-bg-4)] active:bg-[var(--pf-bg-6)] disabled:opacity-45 cursor-pointer"
          : undefined
      }
      {...handlers}
      onClick={() => {
        if (isDisabled) return;
        fire("CLICK", "");
        setOpen(false);
      }}
    >
      {children}
    </button>
  );
}

function PluginContextMenuRoot({
  node,
  children,
}: {
  node: SanitizedElementNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(parseBoolProp(node.props.open ?? node.props.defaultOpen, false));
  return (
    <ContextMenuContext.Provider value={{ open, setOpen }}>
      <div className="relative">{children}</div>
    </ContextMenuContext.Provider>
  );
}

function PluginContextMenuTrigger({
  style,
  handlers,
  children,
}: {
  style: CSSProperties;
  handlers: Record<string, (ev: unknown) => void>;
  children: ReactNode;
}) {
  const { setOpen } = useContext(ContextMenuContext);
  return (
    <div
      style={style}
      {...handlers}
      onContextMenu={(e) => {
        e.preventDefault();
        setOpen(true);
      }}
    >
      {children}
    </div>
  );
}

function PluginContextMenuContent({
  portalContainer,
  style,
  useDefaultStyle,
  children,
}: {
  portalContainer: HTMLElement | null;
  style: CSSProperties;
  useDefaultStyle: boolean;
  children: ReactNode;
}) {
  const { open, setOpen } = useContext(ContextMenuContext);
  if (!open || !portalContainer) return null;

  return createPortal(
    <div
      className="absolute inset-0 z-20 bg-[var(--pf-mask)] flex items-end justify-center p-3"
      onClick={() => setOpen(false)}
    >
      <div
        role="menu"
        style={style}
        onClick={(e) => e.stopPropagation()}
        className={
          useDefaultStyle
            ? "w-full max-w-xs max-h-[70%] overflow-y-auto bg-[var(--pf-card)] pf-card-border rounded-2xl p-2 shadow-lg flex flex-col gap-1"
            : "max-w-full max-h-full overflow-auto"
        }
      >
        {children}
      </div>
    </div>,
    portalContainer,
  );
}

function PluginContextMenuItem({
  style,
  isDisabled,
  useDefaultStyle,
  handlers,
  fire,
  children,
}: {
  style: CSSProperties;
  isDisabled: boolean;
  useDefaultStyle: boolean;
  handlers: Record<string, (ev: unknown) => void>;
  fire: (t: PluginUiEventType, p?: string) => void;
  children: ReactNode;
}) {
  const { setOpen } = useContext(ContextMenuContext);
  return (
    <button
      type="button"
      role="menuitem"
      disabled={isDisabled}
      style={style}
      className={
        useDefaultStyle
          ? "w-full text-left px-3 py-2 rounded-xl pf-fs-13 text-[var(--pf-ink)] hover:bg-[var(--pf-bg-4)] active:bg-[var(--pf-bg-6)] disabled:opacity-45 cursor-pointer"
          : undefined
      }
      {...handlers}
      onClick={() => {
        if (isDisabled) return;
        fire("CLICK", "");
        setOpen(false);
      }}
    >
      {children}
    </button>
  );
}

// ---------------------------------------------------------------- 对外暴露主组件：ElementTreeRenderer & PluginCardView

export interface ElementTreeRendererProps {
  /** 插件 ID（用于标注容器属性供 host/ui/render_size 测量） */
  pluginId: string;
  /** 原始元素树（JSON 字符串或对象） */
  rawTree: string | RawPluginElementNode | null | undefined;
  /** 是否禁用容器默认内边距（对齐 manifest.disable_default_padding） */
  disableDefaultPadding?: boolean;
  /** 清洗选项（最大深度/节点数/是否允许外网媒体） */
  sanitizeOptions?: SanitizeTreeOptions;
  /** 安全校验通过后的事件回调 */
  onEvent?: (eventId: string, eventType: PluginUiEventType, payload: string) => void;
  /** 可选自定义容器类名 */
  className?: string;
}

export function ElementTreeRenderer({
  pluginId,
  rawTree,
  disableDefaultPadding = false,
  sanitizeOptions,
  onEvent,
  className = "",
}: ElementTreeRendererProps) {
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(null);
  const portalCallbackRef = useCallback((el: HTMLDivElement | null) => {
    setPortalContainer(el);
  }, []);

  const sanitized: SanitizedElementTree = useMemo(
    () => sanitizeElementTree(rawTree, sanitizeOptions),
    [rawTree, sanitizeOptions],
  );

  // 严格校验事件是否属于当前活跃渲染树登记的 (eventId, eventType)，防事件伪造
  const dispatchEvent = useCallback(
    (eventId: string, eventType: PluginUiEventType, payload = "") => {
      if (!isAllowedRegisteredEvent(sanitized, eventId, eventType)) {
        return;
      }
      onEvent?.(eventId, eventType, payload);
    },
    [sanitized, onEvent],
  );

  const ctxValue = useMemo(
    () => ({ portalContainer, dispatchEvent }),
    [portalContainer, dispatchEvent],
  );

  const hasTruncation = sanitized.report.truncatedByNodes || sanitized.report.truncatedByDepth;
  const rootHasOwnBg = Boolean(sanitized.root?.style?.backgroundColor);

  return (
    <PluginErrorBoundary pluginName={pluginId}>
      <div
        data-plugin-render-container={pluginId}
        style={{ isolation: "isolate" }}
        className={`relative overflow-hidden min-h-[120px] rounded-2xl bg-[var(--pf-card)] pf-card-border ${
          disableDefaultPadding || rootHasOwnBg ? "" : "p-4"
        } ${className}`}
      >
        {hasTruncation && (
          <div
            role="status"
            className="mb-3 rounded-xl bg-[var(--pf-amber-10)] px-3 py-2 flex items-start gap-2 pf-fs-12 text-[var(--pf-amber)]"
          >
            <ShieldWarning weight="fill" className="size-4 shrink-0 mt-0.5" />
            <span>
              部分内容无法显示，请联系插件作者。
            </span>
          </div>
        )}

        <RendererContext.Provider value={ctxValue}>
          {sanitized.root ? (
            <PluginNodeView node={sanitized.root} />
          ) : (
            <div className="py-8 text-center pf-fs-13 text-[var(--pf-muted)]">
              正在加载插件…
            </div>
          )}
        </RendererContext.Provider>

        {/* 容器内 Portal 专属挂载点：强制限制在插件运行容器内，绝不越界覆盖宿主顶栏/权限弹窗 */}
        <div
          ref={portalCallbackRef}
          data-plugin-portal-host={pluginId}
          className="pointer-events-auto"
        />
      </div>
    </PluginErrorBoundary>
  );
}

export interface PluginCardViewProps {
  card: CardRegistration;
  pluginId: string;
  elementTree?: string | RawPluginElementNode | null;
  textContent?: string | null;
  allowExternalNetwork?: boolean;
  onEvent?: (eventId: string, eventType: PluginUiEventType, payload: string) => void;
}

/** 渲染插件通过 `register_card` 注册的 ELEMENT / TEXT 卡片 */
export function PluginCardView({
  card,
  pluginId,
  elementTree,
  textContent,
  allowExternalNetwork = true,
  onEvent,
}: PluginCardViewProps) {
  return (
    <section className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-4 flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="pf-fs-15 font-semibold text-[var(--pf-ink)] truncate">
          {card.name || card.id}
        </h3>
        <span className="px-2 py-0.5 rounded-full pf-fs-11 font-medium bg-[var(--pf-bg-6)] text-[var(--pf-muted)] shrink-0">
          {card.cardType === "TEXT" ? "文本卡片" : "组件卡片"}
        </span>
      </div>

      {card.cardType === "TEXT" ? (
        <div className="rounded-2xl bg-[var(--pf-bg-4)] px-3.5 py-3 pf-fs-14 text-[var(--pf-ink)] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {textContent ?? "暂无卡片文本内容"}
        </div>
      ) : (
        <ElementTreeRenderer
          pluginId={`${pluginId}:card:${card.id}`}
          rawTree={elementTree}
          sanitizeOptions={{ allowExternalNetwork }}
          onEvent={onEvent}
        />
      )}
    </section>
  );
}
