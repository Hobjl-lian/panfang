import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  ALLOWED_CSS_PROPERTIES,
  ALLOWED_ELEMENT_TYPES,
  ALLOWED_UI_EVENTS,
  decodeCssEscapesForSecurityCheck,
  FORBIDDEN_CSS_PROPERTIES,
  hasGrantedNetworkPermission,
  isAllowedRegisteredEvent,
  MAX_PLUGIN_Z_INDEX,
  normalizeElementType,
  normalizeUiEventType,
  parseSafeSvgPrimitives,
  redactDeepLinkUrl,
  sanitizeElementTree,
  sanitizeSafeUrl,
  sanitizeStyles,
} from "../elementTreeSecurity.ts";
import type { PluginPermissionSnapshot, RawPluginElementNode } from "../types.ts";

describe("API 2-4 ElementTree 安全白名单与清洗测试", () => {
  it("白名单覆盖 44 类组件与 14 类事件，并规范化连字符/下划线命名", () => {
    assert.equal(ALLOWED_ELEMENT_TYPES.size, 44);
    assert.equal(ALLOWED_UI_EVENTS.size, 14);

    assert.equal(normalizeElementType("SCROLL-AREA"), "SCROLL_AREA");
    assert.equal(normalizeElementType("TABS-ROOT"), "TABS_ROOT");
    assert.equal(normalizeElementType("DIALOG_CONTENT"), "DIALOG_CONTENT");
    assert.equal(normalizeElementType("DROPDOWN-MENU-ITEM"), "DROPDOWN_MENU_ITEM");
    assert.equal(normalizeElementType("CONTEXT-MENU-SEPARATOR"), "CONTEXT_MENU_SEPARATOR");
    assert.equal(normalizeElementType("TEXT"), "TEXT");

    assert.equal(normalizeUiEventType("MOUSE-ENTER"), "MOUSEENTER");
    assert.equal(normalizeUiEventType("KEYDOWN"), "KEY-DOWN");
    assert.equal(normalizeUiEventType("KEY-UP"), "KEY-UP");
    assert.equal(normalizeUiEventType("LONGPRESS"), "LONG-PRESS");
    assert.equal(normalizeUiEventType("LONG-PRESS"), "LONG-PRESS");
  });

  it("严格丢弃未知标签与危险 HTML 注入标签（script/iframe/object/style/form）", () => {
    const raw: RawPluginElementNode = {
      id: "root",
      type: "DIV",
      children: [
        { id: "bad1", type: "SCRIPT", content: "alert(1)" },
        { id: "bad2", type: "IFRAME", props: { src: "https://evil.example" } },
        { id: "bad3", type: "OBJECT", content: "x" },
        { id: "bad4", type: "STYLE", content: "body{display:none}" },
        { id: "bad5", type: "MARQUEE", content: "hi" },
        { id: "good", type: "P", content: "安全正文" },
      ],
    };

    const res = sanitizeElementTree(raw);
    assert.ok(res.root);
    assert.equal(res.root.children.length, 1);
    assert.equal(res.root.children[0].id, "good");
    assert.equal(res.report.droppedNodes, 5);
  });

  it("严禁危险属性与 XSS/事件注入 props（onClick/dangerouslySetInnerHTML/srcdoc）", () => {
    const raw: RawPluginElementNode = {
      id: "btn1",
      type: "BUTTON",
      content: "点我",
      props: {
        onClick: "alert(1)",
        onerror: "fetch('https://evil.com')",
        dangerouslySetInnerHTML: { __html: "<img src=x onerror=alert(1)>" },
        innerHTML: "<script>alert(1)</script>",
        srcdoc: "<script>alert(1)</script>",
        "aria-label": "合法标签",
      },
      event_listeners: [
        { id: "ev-click-1", event: "CLICK" },
        { id: "ev-bad", event: "EVAL" },
      ],
    };

    const res = sanitizeElementTree(raw);
    assert.ok(res.root);
    assert.equal(res.root.props["aria-label"], "合法标签");
    assert.equal("onClick" in res.root.props, false);
    assert.equal("onerror" in res.root.props, false);
    assert.equal("dangerouslySetInnerHTML" in res.root.props, false);
    assert.equal("innerHTML" in res.root.props, false);
    assert.equal("srcdoc" in res.root.props, false);
    assert.equal(res.report.droppedProps, 5);

    // 校验事件防伪造注册表
    assert.equal(isAllowedRegisteredEvent(res, "ev-click-1", "CLICK"), true);
    assert.equal(isAllowedRegisteredEvent(res, "ev-click-1", "HOVER"), false);
    assert.equal(isAllowedRegisteredEvent(res, "forged-id", "CLICK"), false);
  });

  it("URL 协议白名单放行 https/http/安全图片 data URI，严格拦截 javascript:/file:/data:text/html/data:image/svg+xml", () => {
    assert.equal(sanitizeSafeUrl("https://cdn.example.com/a.png").safe, true);
    assert.equal(sanitizeSafeUrl("http://example.com/a.jpg").safe, true);
    assert.equal(sanitizeSafeUrl("data:image/png;base64,iVBORw0KGgo=").safe, true);
    assert.equal(sanitizeSafeUrl("data:image/jpeg;base64,/9j/4AAQ").safe, true);
    assert.equal(sanitizeSafeUrl("data:image/webp;base64,UklGR").safe, true);
    assert.equal(sanitizeSafeUrl("data:image/gif;base64,R0lGODlh").safe, true);

    // 危险协议一律拦截
    assert.equal(sanitizeSafeUrl("javascript:alert(1)").safe, false);
    assert.equal(sanitizeSafeUrl("  \tjava\nscript:alert(1)").safe, false);
    assert.equal(sanitizeSafeUrl("vbscript:msgbox(1)").safe, false);
    assert.equal(sanitizeSafeUrl("file:///etc/passwd").safe, false);
    assert.equal(sanitizeSafeUrl("data:text/html,<script>alert(1)</script>").safe, false);
    assert.equal(
      sanitizeSafeUrl("data:image/svg+xml,<svg onload=alert(1)></svg>").safe,
      false,
    );
    assert.equal(sanitizeSafeUrl("//evil.example.com/x.png").safe, false);

    // 无 network 权限时阻断外网图片偷跑
    assert.equal(
      sanitizeSafeUrl("https://tracker.example.com/pixel.png", { allowExternalNetwork: false })
        .safe,
      false,
    );
    assert.equal(
      sanitizeSafeUrl("data:image/png;base64,iVBORw0KGgo=", { allowExternalNetwork: false }).safe,
      true,
    );
  });

  it("SVG 仅解析静态几何原语，完全剥离 script/foreignObject/use/onload/javascript:", () => {
    const maliciousSvg = `
      <svg viewBox="0 0 24 24" onload="alert(1)">
        <script>alert('xss')</script>
        <foreignObject><iframe src="https://evil.com"></iframe></foreignObject>
        <use xlink:href="https://evil.com/x.svg#a" />
        <path d="M0 0 L24 24" fill="#123456" onclick="steal()" />
        <circle cx="12" cy="12" r="6" stroke="currentColor" />
      </svg>
    `;

    const doc = parseSafeSvgPrimitives(maliciousSvg);
    assert.equal(doc.viewBox, "0 0 24 24");
    assert.equal(doc.primitives.length, 2);
    assert.equal(doc.primitives[0].tag, "path");
    assert.equal(doc.primitives[0].attrs.d, "M0 0 L24 24");
    assert.equal("onclick" in doc.primitives[0].attrs, false);
    assert.equal(doc.primitives[1].tag, "circle");
    assert.ok(doc.blockedElements.length > 0);
  });

  it("CSS 白名单禁止毛玻璃（backdrop-filter）、url()/expression()，并钳制 position:fixed 与 z-index", () => {
    assert.equal(ALLOWED_CSS_PROPERTIES.has("backdrop-filter"), false);
    assert.equal(ALLOWED_CSS_PROPERTIES.has("-webkit-backdrop-filter"), false);

    const res = sanitizeStyles({
      display: "flex",
      "backdrop-filter": "blur(12px)",
      "-webkit-backdrop-filter": "blur(12px)",
      background: "url(https://evil.com/track.png)",
      color: "#112233",
      position: "fixed",
      "z-index": "9999",
      disabled: "true",
    });

    assert.equal(res.style.display, "flex");
    assert.equal(res.style.color, "#112233");
    assert.equal("backdropFilter" in res.style, false);
    assert.equal("background" in res.style, false);
    assert.equal(res.style.position, "absolute");
    assert.equal(res.style.zIndex, MAX_PLUGIN_Z_INDEX);
    assert.equal(res.flags.disabled, true);
    assert.ok(res.blockedStyles.includes("backdrop-filter"));
  });

  it("防御超大树与深层嵌套，超限截断且报告准确", () => {
    // 1. 深度超限测试（深度 50 > maxDepth 10）
    let deep: RawPluginElementNode = { id: "leaf", type: "SPAN", content: "底" };
    for (let i = 0; i < 50; i++) {
      deep = { id: `n-${i}`, type: "DIV", children: [deep] };
    }
    const deepRes = sanitizeElementTree(deep, { maxDepth: 10, maxNodes: 500 });
    assert.equal(deepRes.report.truncatedByDepth, true);
    assert.equal(deepRes.report.maxDepthReached, 10);

    // 2. 节点总数超限测试（300 兄弟节点 > maxNodes 50）
    const wide: RawPluginElementNode = {
      id: "wide-root",
      type: "DIV",
      children: Array.from({ length: 300 }, (_, idx) => ({
        id: `c-${idx}`,
        type: "SPAN",
        content: `item-${idx}`,
      })),
    };
    const wideRes = sanitizeElementTree(wide, { maxDepth: 16, maxNodes: 50 });
    assert.equal(wideRes.report.truncatedByNodes, true);
    assert.equal(wideRes.report.totalNodes, 50);
  });

  it("完整兼容 API 2/3 无 props 历史节点与 JSON 字符串输入", () => {
    const legacyApi2Json = JSON.stringify({
      id: "legacy-root",
      type: "DIV",
      content: null,
      event_listeners: [],
      styles: { display: "flex", padding: "12px" },
      width: 300,
      height: null,
      without_default_styles: false,
      children: [
        {
          id: "legacy-img",
          type: "IMAGE",
          content: "data:image/png;base64,iVBORw0KGgo=",
          event_listeners: [],
          styles: {},
          width: 64,
          height: 64,
          without_default_styles: false,
          children: null,
        },
        {
          id: "legacy-btn",
          type: "BUTTON",
          content: "旧版按钮",
          event_listeners: [{ id: "btn-act", event: "CLICK" }],
          styles: { color: "#ffffff" },
          width: null,
          height: null,
          without_default_styles: false,
          children: null,
        },
      ],
    });

    const res = sanitizeElementTree(legacyApi2Json);
    assert.ok(res.root);
    assert.equal(res.root.type, "DIV");
    assert.deepEqual(res.root.props, {});
    assert.equal(res.root.children.length, 2);
    assert.equal(res.root.children[0].props.src, "data:image/png;base64,iVBORw0KGgo=");
    assert.equal(res.root.children[1].content, "旧版按钮");
    assert.equal(isAllowedRegisteredEvent(res, "btn-act", "CLICK"), true);
  });

  it("DeepLink 脱敏工具严格隐藏 token / code / auth 等敏感参数", () => {
    const out = redactDeepLinkUrl(
      "panfang://open?plugin=ab-plugin&token=SECRET_TOKEN_999&code=AUTH_123&ext=1",
    );
    assert.equal(out.scheme, "panfang");
    assert.equal(out.redactedSummary.includes("SECRET_TOKEN_999"), false);
    assert.equal(out.redactedSummary.includes("AUTH_123"), false);
    assert.equal(out.redactedSummary.includes("token=[REDACTED]"), true);
    assert.equal(out.redactedSummary.includes("code=[REDACTED]"), true);
    assert.equal(out.redactedSummary.includes("plugin=ab-plugin"), true);
  });

  it("P1-1：仅 manifest 声明 network 但未获运行时授权时默认 fail-closed 拒绝外链图片", () => {
    // 即使 manifest.permissions 包含 "network"，permSnap 为空 / grants 为空 / failClosed 时一律返回 false
    assert.equal(hasGrantedNetworkPermission(null), false);
    assert.equal(hasGrantedNetworkPermission(undefined), false);

    const declaredOnlySnap: PluginPermissionSnapshot = {
      pluginId: "demo.net",
      failClosed: false,
      definitions: [],
      unknownPermissions: [],
      unknownPermissionClassification: "unknown_permission",
      grants: [],
    };
    assert.equal(hasGrantedNetworkPermission(declaredOnlySnap), false);

    const failClosedSnap: PluginPermissionSnapshot = {
      ...declaredOnlySnap,
      failClosed: true,
      grants: [{ permission: "network", scope: { kind: "remembered" } }],
    };
    assert.equal(hasGrantedNetworkPermission(failClosedSnap), false);

    // 未授权时元素树中外链图片必须被拒
    const imgTree: RawPluginElementNode = {
      id: "img1",
      type: "IMAGE",
      props: { src: "https://evil.example/leak.png" },
    };
    const deniedRes = sanitizeElementTree(imgTree, {
      allowExternalNetwork: hasGrantedNetworkPermission(declaredOnlySnap),
    });
    assert.ok(deniedRes.root);
    assert.equal(deniedRes.root.props.src, undefined);
    assert.equal(deniedRes.report.blockedUrls, 1);

    // 真实获得运行时授权（remembered / session）后才放行外链图片
    const grantedSnap: PluginPermissionSnapshot = {
      ...declaredOnlySnap,
      grants: [{ permission: "network", scope: { kind: "remembered" } }],
    };
    assert.equal(hasGrantedNetworkPermission(grantedSnap), true);
    const allowedRes = sanitizeElementTree(imgTree, {
      allowExternalNetwork: hasGrantedNetworkPermission(grantedSnap),
    });
    assert.equal(allowedRes.root?.props.src, "https://evil.example/leak.png");
  });

  it("P1-1：CSS 显式禁止外部资源属性并解码反斜杠/大小写/注释转义拦截 url()/image-set()/@import/src()", () => {
    for (const forbidden of [
      "background",
      "background-image",
      "list-style-image",
      "border-image",
      "border-image-source",
      "mask-image",
      "cursor",
      "content",
      "filter",
      "clip-path",
      "backdrop-filter",
    ]) {
      assert.equal(ALLOWED_CSS_PROPERTIES.has(forbidden), false);
      assert.equal(FORBIDDEN_CSS_PROPERTIES.has(forbidden), true);
    }

    assert.equal(
      decodeCssEscapesForSecurityCheck("\\75rl(https://evil.example/a.png)").toLowerCase(),
      "url(https://evil.example/a.png)",
    );

    const res = sanitizeStyles({
      // 外部资源属性（含 camelCase 与 kebab-case）全部被拦截
      backgroundImage: "url(https://evil.example/bg.png)",
      background: "linear-gradient(red, blue)",
      listStyleImage: "url(https://evil.example/li.png)",
      borderImage: "url(https://evil.example/bi.png) 30 round",
      borderImageSource: "url(https://evil.example/bis.png)",
      maskImage: "url(https://evil.example/m.svg)",
      cursor: "url(https://evil.example/c.cur), auto",
      content: "url(https://evil.example/c.png)",
      filter: "url(https://evil.example/f.svg#x)",
      clipPath: "url(https://evil.example/clip.svg#c)",
      // 即便写在允许属性上，大小写 / 反斜杠转义 / 注释拆分的 url() / image-set() / @import / src() 均被拦截
      "background-color": "\\75rl(https://evil.example/a.png)",
      color: "U\\000052 L(https://evil.example/b.png)",
      "border-color": "image-set(url(https://evil.example/c.png) 1x)",
      border: "\\69mage-set('https://evil.example/d.png' 1x)",
      "animation-name": "u/*bypass*/rl(https://evil.example/e.png)",
      "font-weight": "@import 'https://evil.example/f.css'",
      "text-align": "\\73rc('https://evil.example/g.png')",
      // 纯安全属性正常保留
      padding: "12px",
      display: "flex",
    });

    assert.deepEqual(res.style, { padding: "12px", display: "flex" });
    assert.ok(res.blockedStyles.includes("background-image"));
    assert.ok(res.blockedStyles.includes("list-style-image"));
    assert.ok(res.blockedStyles.includes("border-image"));
    assert.ok(res.blockedStyles.includes("mask-image"));
    assert.ok(res.blockedStyles.includes("clip-path"));
    assert.ok(res.blockedStyles.includes("background-color:unsafe_value"));
    assert.ok(res.blockedStyles.includes("color:unsafe_value"));
    assert.ok(res.blockedStyles.includes("border-color:unsafe_value"));
    assert.ok(res.blockedStyles.includes("border:unsafe_value"));
    assert.ok(res.blockedStyles.includes("animation-name:unsafe_value"));
    assert.ok(res.blockedStyles.includes("font-weight:unsafe_value"));
    assert.ok(res.blockedStyles.includes("text-align:unsafe_value"));

    // AstroBox Element::bg() 写入的纯色 background 归一化为 backgroundColor，复合/外链值继续拦截
    const solidBg = sanitizeStyles({
      background: "#15161A",
      color: "#F5F6F8",
    });
    assert.deepEqual(solidBg.style, { backgroundColor: "#15161A", color: "#F5F6F8" });
    assert.equal(solidBg.blockedStyles.length, 0);

    const rgbaBg = sanitizeStyles({ background: "rgba(255,255,255,0.08)" });
    assert.deepEqual(rgbaBg.style, { backgroundColor: "rgba(255,255,255,0.08)" });

    const evilBg = sanitizeStyles({ background: "#15161A url(https://evil.example/x.png)" });
    assert.deepEqual(evilBg.style, {});
    assert.ok(evilBg.blockedStyles.includes("background"));
  });
});
