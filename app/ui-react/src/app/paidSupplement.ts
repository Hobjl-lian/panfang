import type { ResourceRecord } from "./resourceRecords";

export const supplementTitles = {
  pending: "本体已装，待补传",
  checking: "核对已购权益",
  sending: "正在补传素材",
  waiting: "等待手表确认",
  completed: "补传完成",
  unconfirmed: "补传结果待确认",
  cancelled: "已取消，可重新补传",
  revoked: "权益失效",
  reconnect: "重启重连后复核",
} as const;
export type SupplementStage = keyof typeof supplementTitles;
export type SupplementView = {
  row: ResourceRecord;
  deviceId: string;
  stage: SupplementStage;
  percent: number;
  hint?: string;
};

export function supplementResult(result: { confirmed?: boolean; unconfirmed?: boolean } | null): SupplementStage {
  return result?.confirmed === true && result.unconfirmed === false ? "completed" : "unconfirmed";
}

export function supplementFailure(error: unknown): SupplementStage {
  const message = String(error);
  if (message.includes("已取消")) return "cancelled";
  if (message.includes("权益失效")) return "revoked";
  if (/重连|断开|未连接/.test(message)) return "reconnect";
  return "pending";
}

export function supplementProgress(view: SupplementView, stage: string, percent: number): SupplementView {
  const order = ["checking", "sending", "waiting"] as const;
  const next = order.find(item => item === stage);
  if (!next || !order.some(item => item === view.stage) ||
    order.indexOf(next) < order.findIndex(item => item === view.stage) || !Number.isFinite(percent)) return view;
  return { ...view, stage: next, percent: Math.min(100, Math.max(view.percent, Math.floor(percent))) };
}
