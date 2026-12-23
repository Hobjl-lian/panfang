/**
 * 盘坊创作者插件系统 — API 2–4 元素树白名单安全清洗与结构校验层（纯 TypeScript，零 DOM 依赖）
 *
 * 安全红线：
 * 1. 严格白名单映射 44 类上游声明组件（43 类 WIT ElementType + TEXT 文本卡片原语）与 14 类事件；
 * 2. 未知标签、危险属性（on* / dangerouslySetInnerHTML / srcdoc 等）、原始脚本/iframe/svg 注入一律丢弃；
 * 3. URL 仅允许 https: / http: / data:image/(png|jpeg|jpg|webp|gif) / blob:（严禁 javascript: / file: / data:text/html / data:image/svg+xml）；
 * 4. CSS 显式白名单，严禁 url()/expression()/javascript:/@import 与毛玻璃（backdrop-filter），强制将 position:fixed 降级为 absolute 并钳制 z-index <= 40；
 * 5. SVG 仅解析静态几何原语（path/circle/rect/line/polyline/polygon/ellipse），严禁 dangerouslySetInnerHTML；
 * 6. 超大树（默认 2000 节点）与深层嵌套（默认 32 层）自动截断并输出降级报告，防止卡死 WebView；
 * 7. 完整兼容 API 2/3 无 `props` 历史节点。
 */

import type {
  PluginElementType,
  PluginEventListener,
  PluginPermissionSnapshot,
  PluginUiEventType,
  RawPluginElementNode,
} from "./types";

export const DEFAULT_MAX_TREE_DEPTH = 32;
export const DEFAULT_MAX_TREE_NODES = 2000;
export const DEFAULT_MAX_STRING_LENGTH = 16384;
export const MAX_SVG_PRIMITIVES = 256;
export const MAX_PLUGIN_Z_INDEX = 40;

/** 44 类白名单组件类型（43 类上游 WIT ElementType + TEXT 文本卡片原语） */
export const ALLOWED_ELEMENT_TYPES: ReadonlySet<PluginElementType> = new Set<PluginElementType>([
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SWITCH",
  "SLIDER",
  "PROGRESS",
  "SELECT",
  "OPTION",
  "IMAGE",
  "VIDEO",
  "AUDIO",
  "SVG",
  "DIV",
  "SPAN",
  "P",
  "TEXT",
  "GRID",
  "SCROLL_AREA",
  "CODE",
  "CARD",
  "TABS_ROOT",
  "TABS_LIST",
  "TABS_TRIGGER",
  "TABS_CONTENT",
  "CONTEXT_MENU_ROOT",
  "CONTEXT_MENU_TRIGGER",
  "CONTEXT_MENU_CONTENT",
  "CONTEXT_MENU_ITEM",
  "CONTEXT_MENU_SEPARATOR",
  "DIALOG_ROOT",
  "DIALOG_TRIGGER",
  "DIALOG_CONTENT",
  "DIALOG_TITLE",
  "DIALOG_DESCRIPTION",
  "DIALOG_CLOSE",
  "DROPDOWN_MENU_ROOT",
  "DROPDOWN_MENU_TRIGGER",
  "DROPDOWN_MENU_CONTENT",
  "DROPDOWN_MENU_ITEM",
  "DROPDOWN_MENU_SEPARATOR",
  "TOOLTIP",
  "CHECKBOX",
  "SEPARATOR",
  "BADGE",
]);

/** API 2 兼容子集（11 类基础组件） */
export const API2_ELEMENT_TYPES: ReadonlySet<PluginElementType> = new Set<PluginElementType>([
  "BUTTON",
  "INPUT",
  "SELECT",
  "OPTION",
  "IMAGE",
  "VIDEO",
  "AUDIO",
  "SVG",
  "DIV",
  "SPAN",
  "P",
]);

/** 14 类上游白名单事件 */
export const ALLOWED_UI_EVENTS: ReadonlySet<PluginUiEventType> = new Set<PluginUiEventType>([
  "CLICK",
  "HOVER",
  "CHANGE",
  "INPUT",
  "FOCUS",
  "BLUR",
  "MOUSEENTER",
  "MOUSELEAVE",
  "POINTERDOWN",
  "POINTERUP",
  "POINTERMOVE",
  "KEY-DOWN",
  "KEY-UP",
  "LONG-PRESS",
]);

const EVENT_NORMALIZATION_MAP: Readonly<Record<string, PluginUiEventType>> = {
  CLICK: "CLICK",
  HOVER: "HOVER",
  CHANGE: "CHANGE",
  INPUT: "INPUT",
  FOCUS: "FOCUS",
  BLUR: "BLUR",
  MOUSEENTER: "MOUSEENTER",
  "MOUSE-ENTER": "MOUSEENTER",
  MOUSE_ENTER: "MOUSEENTER",
  MOUSELEAVE: "MOUSELEAVE",
  "MOUSE-LEAVE": "MOUSELEAVE",
  MOUSE_LEAVE: "MOUSELEAVE",
  POINTERDOWN: "POINTERDOWN",
  "POINTER-DOWN": "POINTERDOWN",
  POINTER_DOWN: "POINTERDOWN",
  POINTERUP: "POINTERUP",
  "POINTER-UP": "POINTERUP",
  POINTER_UP: "POINTERUP",
  POINTERMOVE: "POINTERMOVE",
  "POINTER-MOVE": "POINTERMOVE",
  POINTER_MOVE: "POINTERMOVE",
  "KEY-DOWN": "KEY-DOWN",
  KEYDOWN: "KEY-DOWN",
  KEY_DOWN: "KEY-DOWN",
  "KEY-UP": "KEY-UP",
  KEYUP: "KEY-UP",
  KEY_UP: "KEY-UP",
  "LONG-PRESS": "LONG-PRESS",
  LONGPRESS: "LONG-PRESS",
  LONG_PRESS: "LONG-PRESS",
};

/** 组件 props 白名单（不含任何危险事件处理器与 HTML 注入键） */
export const ALLOWED_PROP_KEYS: ReadonlySet<string> = new Set([
  "src",
  "poster",
  "alt",
  "placeholder",
  "value",
  "defaultValue",
  "default_value",
  "checked",
  "defaultChecked",
  "default_checked",
  "disabled",
  "readOnly",
  "readonly",
  "required",
  "min",
  "max",
  "step",
  "type",
  "rows",
  "cols",
  "maxLength",
  "maxlength",
  "name",
  "label",
  "title",
  "description",
  "variant",
  "size",
  "orientation",
  "side",
  "align",
  "open",
  "defaultOpen",
  "default_open",
  "controls",
  "loop",
  "muted",
  "playsInline",
  "viewBox",
  "fill",
  "stroke",
  "strokeWidth",
  "aria-label",
  "aria-describedby",
  "data-state",
  "data-value",
  "tabIndex",
]);

const SAFE_INPUT_TYPES: ReadonlySet<string> = new Set([
  "text",
  "number",
  "password",
  "search",
  "email",
  "tel",
  "url",
  "date",
  "time",
  "color",
  "range",
]);

/**
 * 显式 CSS 属性白名单（仅保留纯布局/排版/颜色/边框尺寸类安全属性）：
 * - 显式剔除 backdrop-filter / -webkit-backdrop-filter（遵守盘坊无毛玻璃红线）；
 * - 显式剔除所有可加载外部资源的属性（background / background-image / list-style-image /
 *   border-image / border-image-source / mask-image / cursor / content / filter / clip-path 等）。
 */
export const ALLOWED_CSS_PROPERTIES: ReadonlySet<string> = new Set([
  "display",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "flex-grow",
  "flex-shrink",
  "gap",
  "grid-template-columns",
  "grid-template-rows",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "width",
  "height",
  "min-width",
  "max-width",
  "min-height",
  "max-height",
  "background-color",
  "color",
  "font-size",
  "font-weight",
  "line-height",
  "text-align",
  "white-space",
  "word-break",
  "text-overflow",
  "overflow",
  "overflow-x",
  "overflow-y",
  "border",
  "border-width",
  "border-style",
  "border-color",
  "border-radius",
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "opacity",
  "transition",
  "transform",
  "transform-origin",
  "animation",
  "animation-name",
  "animation-duration",
  "animation-delay",
  "animation-timing-function",
  "animation-iteration-count",
  "animation-direction",
  "animation-fill-mode",
  "animation-play-state",
  "will-change",
  "perspective",
  "backface-visibility",
  "scroll-behavior",
  "z-index",
  "box-sizing",
]);

const PURE_SOLID_COLOR_RE =
  /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?)\(\s*[0-9.%\s,/+-]+\s*\)|transparent|currentcolor|[a-z]{3,20})$/i;

function isSafeSolidCssColor(raw: string): boolean {
  if (!raw || raw.length > 96 || isForbiddenCssValue(raw)) return false;
  return PURE_SOLID_COLOR_RE.test(raw.trim());
}

/** 显式禁止的可加载外部资源或毛玻璃 CSS 属性（含标准与常见前缀名，统一按 kebab-case 校验） */
export const FORBIDDEN_CSS_PROPERTIES: ReadonlySet<string> = new Set([
  "backdrop-filter",
  "-webkit-backdrop-filter",
  "background",
  "background-image",
  "list-style",
  "list-style-image",
  "border-image",
  "border-image-source",
  "mask",
  "mask-image",
  "-webkit-mask",
  "-webkit-mask-image",
  "cursor",
  "content",
  "filter",
  "-webkit-filter",
  "clip-path",
  "-webkit-clip-path",
  "shape-outside",
  "src",
  "behavior",
  "-moz-binding",
]);

const FORBIDDEN_CSS_VALUE_RE =
  /(?:url|image-set|-webkit-image-set|src|expression)\s*\(|(?:javascript|vbscript)\s*:|@import\b|behavior\s*:|-moz-binding|<\/?style|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/i;

/**
 * 解码 CSS 字符串中的注释与反斜杠转义（如 `\75rl(`、`\000075 rl(`、`u\r\l(`、`u\/\*x\*\/rl(`），
 * 供安全检查复查，彻底杜绝通过大小写/注释/反斜杠转义绕过 `url(` / `image-set(` / `@import` / `src(` 拦截。
 */
export function decodeCssEscapesForSecurityCheck(raw: string): string {
  // 1. 移除所有 CSS 注释（含未闭合注释）
  const withoutComments = raw.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, "");
  // 2. 按 CSS Syntax Module Level 3 规则解码反斜杠转义：\HHHHHH[可选单空白] 或 \<任意字符>
  const decodedOnce = withoutComments.replace(
    /\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?|\\([^\n\r\f])/g,
    (_, hex?: string, ch?: string) => {
      if (hex) {
        const code = Number.parseInt(hex, 16);
        if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
          return "\uFFFD";
        }
        return String.fromCodePoint(code);
      }
      return ch ?? "";
    },
  );
  // 3. 剥离控制字符与残留反斜杠进行纵深复查
  return decodedOnce.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
}

function isForbiddenCssValue(raw: string): boolean {
  if (FORBIDDEN_CSS_VALUE_RE.test(raw)) return true;
  const decoded = decodeCssEscapesForSecurityCheck(raw);
  if (FORBIDDEN_CSS_VALUE_RE.test(decoded)) return true;
  // 二次解码兜底（防止双重转义）及去除零宽字符/残余反斜杠复查
  const collapsed = decodeCssEscapesForSecurityCheck(decoded).replace(/\\|[\u200b-\u200f\ufeff]/g, "");
  return FORBIDDEN_CSS_VALUE_RE.test(collapsed);
}

/**
 * 判定插件是否在运行时获得用户的真实 `network` 授权（默认 fail-closed 为 `false`）：
 * - 绝不因 `manifest.permissions` 声明了 `network` 就放行外链；
 * - 若快照缺失或 `failClosed === true`，一律返回 `false`；
 * - 仅当 `grants` 中存在规范权限名为 `"network"` 且处于有效授权范围（`remembered` / `session` / `scoped` / `allow_always`）的记录时返回 `true`。
 */
export function hasGrantedNetworkPermission(
  permSnap: PluginPermissionSnapshot | null | undefined,
): boolean {
  if (!permSnap || permSnap.failClosed || !Array.isArray(permSnap.grants)) {
    return false;
  }
  return permSnap.grants.some((grant) => {
    if (!grant || typeof grant.permission !== "string") return false;
    if (grant.permission.trim().toLowerCase() !== "network") return false;
    if ((grant as { granted?: boolean }).granted === false) return false;
    const scope = grant.scope as unknown;
    if (typeof scope === "string") {
      const s = scope.trim().toLowerCase();
      return s === "remembered" || s === "allow_always" || s === "session" || s.startsWith("scoped:");
    }
    if (scope && typeof scope === "object") {
      const kind = (scope as { kind?: unknown }).kind;
      return kind === "remembered" || kind === "session" || kind === "scoped" || kind === "allow_always";
    }
    return false;
  });
}

const DATA_IMAGE_SAFE_RE = /^data:image\/(png|jpeg|jpg|webp|gif)(?:;charset=[a-z0-9-]+)?(?:;base64)?,/i;

export interface SafeUrlCheckOptions {
  /** 插件是否已获网络权限；为 false 时拦截外部 http/https 媒体请求防止绕过权限偷跑外网 */
  allowExternalNetwork?: boolean;
  /** 是否放行 blob: URL（默认 true） */
  allowBlob?: boolean;
}

export interface SafeUrlCheckResult {
  safe: boolean;
  url: string | null;
  reason?: string;
}

/**
 * 严格白名单 URL 协议校验：
 * - 放行 https: / http:（若 allowExternalNetwork === false 则拦截）/ data:image/(png|jpeg|jpg|webp|gif) / blob:
 * - 严禁 javascript: / vbscript: / file: / data:text/html / data:image/svg+xml / 协议相对 //
 */
export function sanitizeSafeUrl(
  rawUrl: unknown,
  options: SafeUrlCheckOptions = {},
): SafeUrlCheckResult {
  if (typeof rawUrl !== "string") {
    return { safe: false, url: null, reason: "non_string_url" };
  }
  const allowExternalNetwork = options.allowExternalNetwork ?? true;
  const allowBlob = options.allowBlob ?? true;

  // 清除控制字符与首尾空白，防止 "\tjava\nscript:" 混淆绕过
  const cleaned = rawUrl.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) {
    return { safe: false, url: null, reason: "empty_url" };
  }

  // 拦截协议相对链接 //evil.com
  if (cleaned.startsWith("//")) {
    return { safe: false, url: null, reason: "protocol_relative_blocked" };
  }

  const lower = cleaned.toLowerCase();

  // 显式拦截常见危险协议
  if (
    lower.startsWith("javascript:") ||
    lower.startsWith("vbscript:") ||
    lower.startsWith("file:") ||
    lower.startsWith("filesystem:") ||
    lower.startsWith("chrome:") ||
    lower.startsWith("about:")
  ) {
    return { safe: false, url: null, reason: "dangerous_protocol_blocked" };
  }

  if (lower.startsWith("data:")) {
    if (DATA_IMAGE_SAFE_RE.test(cleaned)) {
      return { safe: true, url: cleaned };
    }
    return { safe: false, url: null, reason: "unsafe_data_uri_blocked" };
  }

  if (lower.startsWith("blob:")) {
    if (!allowBlob) {
      return { safe: false, url: null, reason: "blob_disabled" };
    }
    return { safe: true, url: cleaned };
  }

  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    try {
      const parsed = new URL(cleaned);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return { safe: false, url: null, reason: "unsupported_protocol" };
      }
      if (!allowExternalNetwork) {
        return { safe: false, url: null, reason: "network_permission_required" };
      }
      return { safe: true, url: parsed.toString() };
    } catch {
      return { safe: false, url: null, reason: "malformed_url" };
    }
  }

  return { safe: false, url: null, reason: "unrecognized_protocol_blocked" };
}

/** 归一化组件标签名：将连字符转为下划线并转大写，仅白名单内合法 */
export function normalizeElementType(rawType: unknown): PluginElementType | null {
  if (typeof rawType !== "string") return null;
  const normalized = rawType.trim().toUpperCase().replace(/-/g, "_");
  if (!normalized) return null;
  return ALLOWED_ELEMENT_TYPES.has(normalized as PluginElementType)
    ? (normalized as PluginElementType)
    : null;
}

/** 归一化事件类型名：支持上游连字符/下划线/无分隔变体，仅白名单 14 类合法 */
export function normalizeUiEventType(rawEvent: unknown): PluginUiEventType | null {
  if (typeof rawEvent !== "string") return null;
  const key = rawEvent.trim().toUpperCase();
  return EVENT_NORMALIZATION_MAP[key] ?? null;
}

/** kebab-case CSS 属性转 camelCase（供 React style 对象消费） */
export function cssKeyToCamelCase(prop: string): string {
  return prop.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

export interface SanitizedStyleResult {
  /** 可直接传给 React `style` 的安全对象 */
  style: Record<string, string | number>;
  /** 上游通过 styles 传递的伪属性开关 */
  flags: {
    disabled?: boolean;
    autofocus?: boolean;
    tabIndex?: number;
    scrollTop?: number;
    scrollLeft?: number;
  };
  blockedStyles: string[];
}

export function sanitizeStyles(rawStyles: unknown): SanitizedStyleResult {
  const style: Record<string, string | number> = {};
  const flags: SanitizedStyleResult["flags"] = {};
  const blockedStyles: string[] = [];

  if (!rawStyles || typeof rawStyles !== "object" || Array.isArray(rawStyles)) {
    return { style, flags, blockedStyles };
  }

  for (const [rawKey, rawVal] of Object.entries(rawStyles as Record<string, unknown>)) {
    const trimmedKey = rawKey.trim();
    if (!trimmedKey) continue;
    // 统一将 camelCase 转为 kebab-case（兼容如 backgroundImage / listStyleImage / clipPath）
    const key = trimmedKey
      .replace(/([A-Z])/g, "-$1")
      .replace(/^webkit-/, "-webkit-")
      .replace(/^moz-/, "-moz-")
      .toLowerCase();

    // 处理上游通过 styles 写入的非 CSS 控制标记
    if (key === "disabled") {
      flags.disabled = rawVal === true || rawVal === "true" || rawVal === "1";
      continue;
    }
    if (key === "autofocus") {
      flags.autofocus = rawVal === true || rawVal === "true" || rawVal === "1";
      continue;
    }
    if (key === "tab-index") {
      const n = Number(rawVal);
      if (Number.isFinite(n)) flags.tabIndex = Math.max(-1, Math.min(32767, Math.trunc(n)));
      continue;
    }
    if (key === "scroll-top") {
      const n = Number(rawVal);
      if (Number.isFinite(n) && n >= 0) flags.scrollTop = Math.trunc(n);
      continue;
    }
    if (key === "scroll-left") {
      const n = Number(rawVal);
      if (Number.isFinite(n) && n >= 0) flags.scrollLeft = Math.trunc(n);
      continue;
    }

    // AstroBox API 3/4 的 Element::bg(color) 统一写入 `background` 键。
    // 为兼顾安全与真实插件渲染，仅当值为严格纯色（#hex / rgb() / rgba() / hsl() / transparent / 颜色关键字）时
    // 归一化为 `backgroundColor`；含 url()/gradient/多 token 复合值的 `background` 一律拦截。
    if (key === "background") {
      const strVal = typeof rawVal === "string" ? rawVal.trim() : "";
      if (isSafeSolidCssColor(strVal)) {
        if (!("backgroundColor" in style)) {
          style.backgroundColor = strVal;
        }
      } else {
        blockedStyles.push("background");
      }
      continue;
    }

    // 显式拒绝毛玻璃、可加载外部资源的属性及任何非白名单属性
    if (FORBIDDEN_CSS_PROPERTIES.has(key) || !ALLOWED_CSS_PROPERTIES.has(key)) {
      blockedStyles.push(key);
      continue;
    }

    const strVal =
      typeof rawVal === "string"
        ? rawVal.trim()
        : typeof rawVal === "number" && Number.isFinite(rawVal)
          ? String(rawVal)
          : "";
    if (!strVal || strVal.length > 512) {
      blockedStyles.push(key);
      continue;
    }

    if (isForbiddenCssValue(strVal)) {
      blockedStyles.push(`${key}:unsafe_value`);
      continue;
    }

    if (key === "position") {
      const lowerPos = strVal.toLowerCase();
      if (lowerPos === "fixed" || lowerPos === "sticky") {
        // 防止插件元素脱离插件容器遮挡宿主顶栏或权限弹窗
        style.position = "absolute";
        blockedStyles.push("position:fixed_downgraded");
      } else if (lowerPos === "relative" || lowerPos === "absolute" || lowerPos === "static") {
        style.position = lowerPos;
      } else {
        blockedStyles.push(`position:${lowerPos}`);
      }
      continue;
    }

    if (key === "z-index") {
      const z = Number(strVal);
      if (Number.isFinite(z)) {
        style.zIndex = Math.max(0, Math.min(MAX_PLUGIN_Z_INDEX, Math.trunc(z)));
      }
      continue;
    }

    style[cssKeyToCamelCase(key)] = strVal;
  }

  return { style, flags, blockedStyles };
}

// ---------------------------------------------------------------- 静态安全 SVG 解析器（零 dangerouslySetInnerHTML）

export type SafeSvgTag =
  | "path"
  | "circle"
  | "rect"
  | "line"
  | "polyline"
  | "polygon"
  | "ellipse";

export interface SafeSvgPrimitive {
  tag: SafeSvgTag;
  attrs: Record<string, string>;
}

export interface SafeSvgDocument {
  viewBox: string;
  primitives: SafeSvgPrimitive[];
  blockedElements: string[];
}

const ALLOWED_SVG_TAGS: ReadonlySet<SafeSvgTag> = new Set<SafeSvgTag>([
  "path",
  "circle",
  "rect",
  "line",
  "polyline",
  "polygon",
  "ellipse",
]);

const ALLOWED_SVG_ATTRS: Readonly<Record<string, string>> = {
  d: "d",
  cx: "cx",
  cy: "cy",
  r: "r",
  rx: "rx",
  ry: "ry",
  x: "x",
  y: "y",
  x1: "x1",
  y1: "y1",
  x2: "x2",
  y2: "y2",
  width: "width",
  height: "height",
  points: "points",
  fill: "fill",
  stroke: "stroke",
  "stroke-width": "strokeWidth",
  strokewidth: "strokeWidth",
  "stroke-linecap": "strokeLinecap",
  strokelinecap: "strokeLinecap",
  "stroke-linejoin": "strokeLinejoin",
  strokelinejoin: "strokeLinejoin",
  "fill-rule": "fillRule",
  fillrule: "fillRule",
  "clip-rule": "clipRule",
  cliprule: "clipRule",
  opacity: "opacity",
  "fill-opacity": "fillOpacity",
  "stroke-opacity": "strokeOpacity",
};

const DANGEROUS_SVG_TAGS_RE =
  /<\s*(script|foreignobject|iframe|object|embed|use|animate|animatetransform|set|image|style|link|meta|handler)\b/gi;
const SAFE_SVG_COLOR_OR_NUM_RE = /^[#a-zA-Z0-9.,\s()%+-]{1,256}$/;
const SAFE_SVG_PATH_RE = /^[a-zA-Z0-9.,\s+-]{1,8192}$/;

/**
 * 将插件传入的 SVG 文本解析为受限静态几何原语列表：
 * - 绝不使用 dangerouslySetInnerHTML；
 * - 发现 <script>/<foreignObject>/<use>/<animate>/<image>/on*=/javascript: 一律拦截并记录。
 */
export function parseSafeSvgPrimitives(rawSvg: string): SafeSvgDocument {
  const blockedElements: string[] = [];
  if (typeof rawSvg !== "string" || !rawSvg.trim()) {
    return { viewBox: "0 0 24 24", primitives: [], blockedElements };
  }

  const trimmed = rawSvg.slice(0, DEFAULT_MAX_STRING_LENGTH);

  // 记录危险标签或事件脚本企图
  const dangerMatches = trimmed.match(DANGEROUS_SVG_TAGS_RE);
  if (dangerMatches) {
    for (const m of dangerMatches) {
      blockedElements.push(m.replace(/^<\s*/, "").toLowerCase());
    }
  }
  if (/\bon[a-z]+\s*=/i.test(trimmed)) {
    blockedElements.push("inline_event_handler");
  }
  if (/javascript\s*:|xlink:href|\bhref\s*=/i.test(trimmed)) {
    blockedElements.push("unsafe_svg_reference");
  }

  // 先剥离危险块级标签内部内容（防止 script 内容被误解析）
  const stripped = trimmed
    .replace(/<\s*script\b[^>]*>[\s\S]*?<\s*\/\s*script\s*>/gi, "")
    .replace(/<\s*foreignobject\b[^>]*>[\s\S]*?<\s*\/\s*foreignobject\s*>/gi, "")
    .replace(/<\s*style\b[^>]*>[\s\S]*?<\s*\/\s*style\s*>/gi, "");

  // 提取安全 viewBox
  let viewBox = "0 0 24 24";
  const vbMatch = stripped.match(/\bviewBox\s*=\s*["']\s*([0-9.+\-\s]{3,64})\s*["']/i);
  if (vbMatch && vbMatch[1]) {
    const parts = vbMatch[1].trim().split(/\s+/);
    if (parts.length === 4 && parts.every((p) => Number.isFinite(Number(p)))) {
      viewBox = parts.join(" ");
    }
  }

  // 扫描全部标签并仅收集白名单几何原语
  const primitives: SafeSvgPrimitive[] = [];
  const tagRegex = /<\s*([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)\/?\s*>/g;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(stripped)) !== null) {
    if (primitives.length >= MAX_SVG_PRIMITIVES) {
      blockedElements.push("svg_primitive_limit_exceeded");
      break;
    }
    const tag = match[1].toLowerCase();
    if (tag === "svg" || tag === "g") continue;
    if (!ALLOWED_SVG_TAGS.has(tag as SafeSvgTag)) {
      if (!blockedElements.includes(tag)) {
        blockedElements.push(tag);
      }
      continue;
    }

    const attrStr = match[2] || "";
    const attrs: Record<string, string> = {};
    const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let attrMatch: RegExpExecArray | null;
    while ((attrMatch = attrRegex.exec(attrStr)) !== null) {
      const rawName = attrMatch[1].toLowerCase();
      const rawVal = (attrMatch[2] ?? attrMatch[3] ?? "").trim();

      if (rawName.startsWith("on") || rawName.includes("href")) {
        blockedElements.push(`attr:${rawName}`);
        continue;
      }

      const mappedKey = ALLOWED_SVG_ATTRS[rawName];
      if (!mappedKey) continue;

      if (isForbiddenCssValue(rawVal)) {
        blockedElements.push(`attr_val:${rawName}`);
        continue;
      }

      if (mappedKey === "d") {
        if (SAFE_SVG_PATH_RE.test(rawVal)) {
          attrs[mappedKey] = rawVal;
        }
      } else if (SAFE_SVG_COLOR_OR_NUM_RE.test(rawVal)) {
        attrs[mappedKey] = rawVal;
      }
    }

    primitives.push({ tag: tag as SafeSvgTag, attrs });
  }

  return { viewBox, primitives, blockedElements };
}

// ---------------------------------------------------------------- 元素树清洗主入口

export interface SanitizedElementNode {
  id: string;
  type: PluginElementType;
  content: string | null;
  props: Record<string, string>;
  style: Record<string, string | number>;
  flags: SanitizedStyleResult["flags"];
  width: number | null;
  height: number | null;
  withoutDefaultStyles: boolean;
  eventListeners: PluginEventListener[];
  svgDoc?: SafeSvgDocument;
  children: SanitizedElementNode[];
}

export interface ElementTreeSanitizeReport {
  totalNodes: number;
  maxDepthReached: number;
  truncatedByNodes: boolean;
  truncatedByDepth: boolean;
  droppedNodes: number;
  droppedProps: number;
  blockedUrls: number;
  blockedSvgItems: number;
  blockedStyles: number;
  warnings: string[];
}

export interface SanitizedElementTree {
  root: SanitizedElementNode | null;
  /** 本次渲染版本已登记的合法事件表（eventId -> 允许的事件集合），用于事件派发校验防伪造 */
  allowedEvents: Map<string, Set<PluginUiEventType>>;
  report: ElementTreeSanitizeReport;
}

export interface SanitizeTreeOptions {
  maxDepth?: number;
  maxNodes?: number;
  maxStringLength?: number;
  allowExternalNetwork?: boolean;
  allowBlob?: boolean;
}

function clampString(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

function clampPositivePx(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.min(8192, Math.trunc(value));
}

function sanitizeProps(
  elementType: PluginElementType,
  rawProps: unknown,
  opts: {
    maxStringLength: number;
    allowExternalNetwork: boolean;
    allowBlob: boolean;
  },
  report: ElementTreeSanitizeReport,
): Record<string, string> {
  const result: Record<string, string> = {};
  // 兼容 API 2/3 无 props 历史节点
  if (!rawProps || typeof rawProps !== "object" || Array.isArray(rawProps)) {
    return result;
  }

  for (const [rawKey, rawVal] of Object.entries(rawProps as Record<string, unknown>)) {
    const key = rawKey.trim();
    if (!key) continue;

    // 显式阻断事件处理器与危险注入属性
    const lowerKey = key.toLowerCase();
    if (
      lowerKey.startsWith("on") ||
      lowerKey === "dangerouslysetinnerhtml" ||
      lowerKey === "innerhtml" ||
      lowerKey === "outerhtml" ||
      lowerKey === "srcdoc" ||
      lowerKey === "style" ||
      !ALLOWED_PROP_KEYS.has(key)
    ) {
      report.droppedProps++;
      continue;
    }

    const strVal =
      typeof rawVal === "string"
        ? rawVal.slice(0, opts.maxStringLength)
        : typeof rawVal === "number" || typeof rawVal === "boolean"
          ? String(rawVal)
          : null;
    if (strVal === null) {
      report.droppedProps++;
      continue;
    }

    // 媒体与外链属性走 URL 白名单
    if (key === "src" || key === "poster") {
      const checked = sanitizeSafeUrl(strVal, {
        allowExternalNetwork: opts.allowExternalNetwork,
        allowBlob: opts.allowBlob,
      });
      if (!checked.safe || !checked.url) {
        report.blockedUrls++;
        if (report.warnings.length < 16) {
          report.warnings.push(`已拦截非法媒体地址 (${key}: ${checked.reason ?? "blocked"})`);
        }
        continue;
      }
      result[key] = checked.url;
      continue;
    }

    if (key === "type" && elementType === "INPUT") {
      const safeType = strVal.trim().toLowerCase();
      result[key] = SAFE_INPUT_TYPES.has(safeType) ? safeType : "text";
      continue;
    }

    result[key] = strVal;
  }

  return result;
}

/**
 * 解析并安全清洗 API 2–4 元素树（支持 JSON 字符串或已反序列化对象）。
 */
export function sanitizeElementTree(
  rawInput: string | RawPluginElementNode | null | undefined,
  options: SanitizeTreeOptions = {},
): SanitizedElementTree {
  const maxDepth = Math.max(1, options.maxDepth ?? DEFAULT_MAX_TREE_DEPTH);
  const maxNodes = Math.max(1, options.maxNodes ?? DEFAULT_MAX_TREE_NODES);
  const maxStringLength = Math.max(64, options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH);
  const allowExternalNetwork = options.allowExternalNetwork ?? true;
  const allowBlob = options.allowBlob ?? true;

  const report: ElementTreeSanitizeReport = {
    totalNodes: 0,
    maxDepthReached: 0,
    truncatedByNodes: false,
    truncatedByDepth: false,
    droppedNodes: 0,
    droppedProps: 0,
    blockedUrls: 0,
    blockedSvgItems: 0,
    blockedStyles: 0,
    warnings: [],
  };
  const allowedEvents = new Map<string, Set<PluginUiEventType>>();

  if (!rawInput) {
    return { root: null, allowedEvents, report };
  }

  let parsed: unknown = rawInput;
  if (typeof rawInput === "string") {
    try {
      parsed = JSON.parse(rawInput) as unknown;
    } catch {
      report.warnings.push("元素树 JSON 解析失败");
      return { root: null, allowedEvents, report };
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    report.warnings.push("元素树根节点格式非法");
    return { root: null, allowedEvents, report };
  }

  let autoSeq = 1;

  const walk = (node: unknown, depth: number): SanitizedElementNode | null => {
    if (!node || typeof node !== "object" || Array.isArray(node)) {
      report.droppedNodes++;
      return null;
    }

    if (depth > maxDepth) {
      report.truncatedByDepth = true;
      return null;
    }

    if (report.totalNodes >= maxNodes) {
      report.truncatedByNodes = true;
      return null;
    }

    const raw = node as RawPluginElementNode;
    const elementType = normalizeElementType(raw.type);
    if (!elementType) {
      report.droppedNodes++;
      if (report.warnings.length < 16) {
        report.warnings.push(`已丢弃非白名单组件：${String(raw.type ?? "unknown")}`);
      }
      return null;
    }

    report.totalNodes++;
    if (depth > report.maxDepthReached) {
      report.maxDepthReached = depth;
    }

    const id =
      typeof raw.id === "string" && raw.id.trim()
        ? raw.id.trim().slice(0, 128)
        : `el_${autoSeq++}`;

    const props = sanitizeProps(
      elementType,
      raw.props,
      { maxStringLength, allowExternalNetwork, allowBlob },
      report,
    );

    const styleRes = sanitizeStyles(raw.styles);
    if (styleRes.blockedStyles.length > 0) {
      report.blockedStyles += styleRes.blockedStyles.length;
    }

    // 校验并登记 14 类白名单事件
    const eventListeners: PluginEventListener[] = [];
    if (Array.isArray(raw.event_listeners)) {
      for (const listener of raw.event_listeners) {
        if (!listener || typeof listener !== "object") continue;
        const evId = typeof listener.id === "string" ? listener.id.trim().slice(0, 128) : "";
        const evType = normalizeUiEventType(listener.event);
        if (!evId || !evType) continue;
        eventListeners.push({ id: evId, event: evType });
        let set = allowedEvents.get(evId);
        if (!set) {
          set = new Set<PluginUiEventType>();
          allowedEvents.set(evId, set);
        }
        set.add(evType);
      }
    }

    let content = clampString(raw.content, maxStringLength);
    let svgDoc: SafeSvgDocument | undefined;

    // 媒体元素在 API 2 中可能通过 content 传 URL（无 props）
    if (elementType === "IMAGE" || elementType === "VIDEO" || elementType === "AUDIO") {
      if (!props.src && content) {
        const checked = sanitizeSafeUrl(content, { allowExternalNetwork, allowBlob });
        if (checked.safe && checked.url) {
          props.src = checked.url;
        } else {
          report.blockedUrls++;
          if (report.warnings.length < 16) {
            report.warnings.push(`已拦截非法媒体内容 URL (${checked.reason ?? "blocked"})`);
          }
        }
        content = null;
      }
    }

    // SVG 元素只解析静态几何原语，清空原始文本防止误用
    if (elementType === "SVG") {
      svgDoc = parseSafeSvgPrimitives(content ?? "");
      if (svgDoc.blockedElements.length > 0) {
        report.blockedSvgItems += svgDoc.blockedElements.length;
        if (report.warnings.length < 16) {
          report.warnings.push(`已拦截 SVG 危险元素/属性：${svgDoc.blockedElements.join(", ")}`);
        }
      }
      content = null;
    }

    const children: SanitizedElementNode[] = [];
    if (Array.isArray(raw.children)) {
      for (const childRaw of raw.children) {
        if (report.totalNodes >= maxNodes) {
          report.truncatedByNodes = true;
          break;
        }
        const child = walk(childRaw, depth + 1);
        if (child) children.push(child);
      }
    }

    return {
      id,
      type: elementType,
      content,
      props,
      style: styleRes.style,
      flags: styleRes.flags,
      width: clampPositivePx(raw.width),
      height: clampPositivePx(raw.height),
      withoutDefaultStyles: Boolean(raw.without_default_styles),
      eventListeners,
      ...(svgDoc ? { svgDoc } : {}),
      children,
    };
  };

  const root = walk(parsed, 1);

  if (report.truncatedByNodes) {
    report.warnings.push(`节点总数超过上限（${maxNodes}），已安全截断以防止页面卡顿`);
  }
  if (report.truncatedByDepth) {
    report.warnings.push(`嵌套深度超过上限（${maxDepth} 层），已安全截断`);
  }

  return { root, allowedEvents, report };
}

/** 校验待派发事件是否属于当前渲染版本中真实登记的 (eventId, eventType) */
export function isAllowedRegisteredEvent(
  tree: SanitizedElementTree,
  eventId: string,
  eventType: PluginUiEventType,
): boolean {
  const registered = tree.allowedEvents.get(eventId);
  return Boolean(registered && registered.has(eventType));
}

/**
 * 脱敏 DeepLink URL（严禁将 token / code / auth / key / secret 等查询参数写入日志或展示给诊断上报）
 */
export function redactDeepLinkUrl(rawUrl: string): {
  scheme: string;
  redactedSummary: string;
} {
  const cleaned = rawUrl.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):\/\//);
  const scheme = schemeMatch ? schemeMatch[1].toLowerCase() : "unknown";

  try {
    const u = new URL(cleaned);
    const safeParams: string[] = [];
    const sensitiveKeyRe = /(token|secret|auth|code|key|ticket|session|cookie|password|pwd|sig)/i;
    for (const [k, v] of u.searchParams.entries()) {
      if (sensitiveKeyRe.test(k)) {
        safeParams.push(`${k}=[REDACTED]`);
      } else {
        safeParams.push(`${k}=${v.slice(0, 32)}`);
      }
    }
    const queryPart = safeParams.length > 0 ? `?${safeParams.join("&")}` : "";
    return {
      scheme,
      redactedSummary: `${scheme}://${u.host}${u.pathname}${queryPart}`,
    };
  } catch {
    return {
      scheme,
      redactedSummary: `${scheme}://[redacted]`,
    };
  }
}
