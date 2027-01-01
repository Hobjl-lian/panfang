import { sendDiagnostic } from "../tauri.ts";
import { diagnosticModel } from "./diagnosticModel.ts";
import { parseError } from "./errorDisplay.ts";
import { diagnosticText } from "./diagnosticPrivacy.ts";

// 只取错误原因，不序列化请求、插件上下文或用户输入。
function reasonText(error: unknown): string {
  if (typeof error === "string") return error;
  if (!error || typeof error !== "object") return "unknown";
  const { error: detail, reason } = error as Record<string, unknown>;
  const fallback = detail ?? reason;
  return parseError(error).source || (typeof fallback === "string" ? fallback : "unknown");
}

export function reportFailure(step: string, code: string, error: unknown, deviceModel?: string | null, info?: boolean) {
  try {
    const message = diagnosticText(reasonText(error)).slice(0, 400);
    void sendDiagnostic("diag_report", { step, code, message, deviceModel: diagnosticModel(deviceModel), info });
  } catch { /* 异常对象本身可能无法读取 */ }
}

export function reportClaimFailure(error: unknown, order: string) {
  try {
    const raw = diagnosticText(reasonText(error), order);
    const code = /client_upgrade_required|\b426\b/.test(raw) ? "client_upgrade_required"
      : /timeout|timed out|超时/i.test(raw) ? "timeout"
      : /network|connect|网络/i.test(raw) ? "network"
      : raw.match(/\b(buyer_review_required|buyer_mismatch|order_lookup_unavailable)\b/)?.[1] ?? "rejected";
    reportFailure("order_claim", code, raw);
  } catch { /* 不影响激活结果 */ }
}

let scene = "startup";
export function setDiagnosticScene(step: string, tab: string) {
  scene = step === "main" ? tab : step;
}

type RuntimeKind = "react_render" | "unhandled_rejection" | "window_error";
const recent = new Map<string, number>();

export async function captureRuntimeError(kind: RuntimeKind, reason: unknown, context?: string) {
  try {
    const error = reason instanceof Error ? reason : null;
    const type = diagnosticText(error?.name ?? kind).slice(0, 40);
    const message = diagnosticText(reasonText(reason));
    const stack = diagnosticText([error?.stack, context].filter(Boolean).join("\n")
      .replace(/(?:https?|tauri|asset):\/\/[^\s()?#]*\/(assets\/[a-zA-Z0-9_.-]+\.js:\d+:\d+)/g, "$1"));
    const frames = stack.split("\n").map(line => line.trim()).filter(line => /^(?:at |.*@)/.test(line))
      .join("\n").slice(0, 600);
    const summary = `[${scene}] ${type}: ${message.slice(0, 300)}\n${frames}`.trim().slice(0, 500);
    const signature = kind + summary;
    const now = Date.now();
    for (const [key, time] of recent) if (now - time >= 30_000) recent.delete(key);
    if (recent.has(signature)) return;
    if (recent.size >= 100) recent.delete(recent.keys().next().value!);
    recent.set(signature, now);
    void sendDiagnostic("diag_report", {
      step: kind === "react_render" ? "frontend_crash" : "frontend_error", code: kind, message: summary,
    });
    // 导出诊断包只等待本机记录，自动事件不附带完整堆栈。
    await sendDiagnostic("diag_ui_error", { kind, message: message.slice(0, 1600), stack: stack.slice(0, 4000) });
  } catch { /* 白屏兜底自身不得再触发 unhandledrejection */ }
}
