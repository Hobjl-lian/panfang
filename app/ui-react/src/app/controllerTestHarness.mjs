import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import * as connectionMessages from "./connectionMessages.ts";
import { createErrorMessages, loginMessage } from "./errorMessages.ts";
import ts from "typescript";
import { catalogueRequest } from "./catalogueRequest.ts";

// 只装载指定的控制器回调与初始值。测试提供状态和设备指令，绝不启动 App 或连接设备。
const file = ts.createSourceFile("App.tsx", readFileSync(new URL("../App.tsx", import.meta.url), "utf8"),
  ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
const controller = file.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "useAppController");
const expressions = new Map();
collect(file, controller.body.statements);

// 旧测试可单独注入相邻回调（如屏幕读取），新测试可通过 loadModule 执行完整工厂。
for (const name of ["createMarketLoaders", "createPaidTransfer"]) {
  const path = "./controllers/" + name + ".ts";
  const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), "utf8"), ts.ScriptTarget.Latest);
  const factory = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
  collect(source, factory.body.statements);
}

function collect(file, statements) {
  for (const node of statements) {
    if (ts.isReturnStatement(node) && node.expression && ts.isObjectLiteralExpression(node.expression)) {
      const reset = node.expression.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText(file) === "resetXiaomiConnection");
      if (reset) expressions.set("resetXiaomiConnection", reset.initializer.getText(file));
    }
    if (ts.isVariableStatement(node)) {
      for (const { name, initializer } of node.declarationList.declarations) {
        if (ts.isIdentifier(name) && initializer) expressions.set(name.text, initializer.getText(file));
      }
    }
    if (ts.isExpressionStatement(node) && ts.isBinaryExpression(node.expression) &&
        node.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      expressions.set(node.expression.left.getText(file), node.expression.right.getText(file));
    }
    // 直接运行应用的历史同步与系统返回监听，测试只替换浏览器历史。
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression) &&
        ["useEffect", "useLayoutEffect"].includes(node.expression.expression.getText(file))) {
      const effect = node.expression.arguments[0].getText(file);
      if (effect.includes("writePersistedUi(")) expressions.set("persistUi", effect);
      if (effect.includes("marketViewRequest.current")) expressions.set("syncMarketView", effect);
      if (effect.includes("videoNoticeShown.current")) expressions.set("syncVideoNotice", effect);
      if (effect.includes('dialBackGuardRef.current = currentStep')) expressions.set("syncDialGuard", effect);
      if (effect.includes("afterBindRef.current = null")) expressions.set("syncBindingOrigin", effect);
      if (effect.includes("modalSentinelRef.current = true")) expressions.set("syncModalHistory", effect);
      if (effect.includes('addEventListener("popstate"')) expressions.set("listenForBack", effect);
    }
  }
}

export function loadController(names, context) {
  for (const [key, value] of Object.entries({
    getMarketBucket: () => context.marketBucket, catalogueRequest,
    topSheetLayer: () => undefined, hasSheetLayer: () => false, refreshModalHistory: () => {}, flushSync: fn => fn(),
    currentStep: "main", agreementNotice: false, sheetVisible: false, pluginDialog: null, extensionPrompt: null,
    manualFallback: null, redeem: null, flapRescueOpen: false, videoNoticeOpen: false,
    photoInstallAsk: null, photoInstallTargetRef: { current: null }, bundlePrompt: null, installSheetPhase: "idle",
  })) if (!(key in context)) context[key] = value;
  const wanted = new Set(names);
  const messages = {
    ...connectionMessages, loginMessage,
    ...createErrorMessages(() => context.paidAfdianBound, (...args) => context.diagReport(...args)),
  };
  for (const [key, fn] of Object.entries(messages)) if (wanted.delete(key)) context[key] = fn;
  const lines = [];
  for (const [name, expression] of expressions) {
    if (wanted.delete(name)) lines.push(`globalThis.${name} = (${expression});`);
  }
  if (wanted.size) throw new Error(`Missing controller declarations: ${[...wanted].join(", ")}`);
  const { outputText } = ts.transpileModule(lines.join("\n"), { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
  runInContext(outputText, createContext(context));
  return context;
}

// 在隔离环境中执行正式模块，替换原生桥接和 React 运行环境，避免启动应用。
export function loadModule(path, context) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
  const body = file.statements.filter(node => !ts.isImportDeclaration(node)).map(node => node.getText(file)).join("\n");
  const { outputText } = ts.transpileModule(body, {
    fileName: path,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  });
  const exports = {};
  runInContext(outputText, createContext({ ...context, exports }), { filename: path });
  return exports;
}

// 只模拟跨渲染的状态/引用槽位。由测试手动触发指定副作用与清理。
export function hookHarness() {
  const slots = [];
  const effects = [];
  let index = 0;
  const hooks = {
    useRef(current) { return slots[index++] ??= { current }; },
    useState(initial) {
      const i = index++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [slots[i], value => { slots[i] = typeof value === "function" ? value(slots[i]) : value; }];
    },
    useEffect(effect) { effects.push(effect); },
    useCallback(fn) { return fn; },
  };
  return {
    hooks, effects,
    render(fn, input) {
      index = 0;
      effects.length = 0;
      return fn(input);
    },
  };
}
