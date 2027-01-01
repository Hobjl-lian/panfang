import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, WarningCircle, ChatCircleDots } from "@phosphor-icons/react";
import { invoke } from "../../tauri";
import {
  getDiagTicket, readLastDiagTicket, saveLastDiagTicket, uploadDiagTicket,
  type DiagScene, type DiagTicket, type SavedDiagTicket,
} from "../../smartDiag";
import { DiagSupportActions } from "../../components/AppSubComponents";
import type { SmartDiagRequest } from "../types";
import type { XiaomiDeviceInfo } from "../firmwareResources";
import { DIAG_BANNER_TIMEOUT_MS, DIAG_BANNER_EXIT_MS } from "../constants";
import { diagnosticModel } from "../diagnosticModel";
import { diagnosticText } from "../diagnosticPrivacy";

interface DiagnosticsInput {
  connected: React.RefObject<{ addr: string | null; model: string | null }>;
  connectBrand: React.RefObject<"xiaomi" | "vivo" | null>;
  lastConnectTarget: React.RefObject<{
    brand: "xiaomi" | "vivo";
    model: string | null;
    addr: string;
    attemptId: string;
    transport: "auto" | "spp" | "ble";
  } | null>;
  isDeviceConnected: boolean;
  xiaomiDeviceInfo: XiaomiDeviceInfo | null;
  paidBound: boolean;
  installBusyRef: React.RefObject<boolean>;
  appVersion: string | null;
  showToast: (msg: string, kind: "success" | "error") => void;
}

export function useDiagnosticsController({
  connected, connectBrand, lastConnectTarget, isDeviceConnected, xiaomiDeviceInfo,
  paidBound, installBusyRef, appVersion, showToast,
}: DiagnosticsInput) {
  /** 诊断信息正文（版本 + 机型 + 最近几条问题）：买家找开发者时不用自己描述现象 */
  const [diagText, setDiagText] = useState<string | null>(null);
  const copyDiag = async () => {
    const lines: string[] = [];
    try {
      const d = (await invoke?.("diag_recent")) as
        | {
            app_version?: string;
            recent?: { ts?: number; step?: string; code?: string; message?: string }[];
          }
        | null;
      lines.push(`盘坊 v${d?.app_version ?? appVersion ?? "?"}`);
      const device = connected.current;
      lines.push(`设备：${device.addr ? diagnosticModel(device.model) || "未知机型" : "未连接"}`);
      const all = d?.recent || [];
      const stampOf = (r: { ts?: number }) => {
        const t = r.ts ? new Date(r.ts * 1000) : null;
        return t
          ? `${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")} ` +
            `${String(t.getHours()).padStart(2, "0")}:${String(t.getMinutes()).padStart(2, "0")}`
          : "";
      };
      // 断链原因单列一行：它常被后面成串的「应用失败 / 安装停滞」挤到列表外，
      // 而它才是排障真正要看的那一条（2026-10-17 一位 9 Pro 买家就是这样丢的）。
      const lastLoss = all.find(r => r.code === "lost_auto" || r.code === "lost" || r.code === "relink_give_up");
      if (lastLoss) {
        lines.push(`最近一次断链：${stampOf(lastLoss)} ${diagnosticText(lastLoss.message || lastLoss.code || "")}`.trim());
      }
      // 20 条：以前只带 6 条，真因（lost_auto）永远是第 7 条，买家复制出来看不到。
      const rec = all.slice(0, 20);
      if (rec.length) {
        lines.push("最近问题：");
        for (const [i, r] of rec.entries()) {
          const detail = diagnosticText([r.step, r.code, r.message].join(" "));
          lines.push(`${i + 1}. ${stampOf(r)} ${detail}`.replace(/\s+/g, " ").trim());
        }
      } else {
        lines.push("最近没有问题记录");
      }
    } catch (err) {
      console.error("[diag_recent] 读取失败：", err);
      lines.push("（本机诊断信息读取失败）");
    }
    const text = lines.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setDiagText(null);
      showToast("已复制，粘贴给盘坊技术支持即可", "success");
    } catch {
      // WebView 不给剪贴板时不要装作成功：让用户长按下面的文字自己复制
      setDiagText(text);
      showToast("请长按下方文字复制", "error");
    }
  };

  const diagExtra = () => {
    const target = !isDeviceConnected ? lastConnectTarget.current : null;
    return {
      device_brand: target?.brand || connectBrand.current || null,
      device_model: diagnosticModel(target ? target.model : connected.current.model),
      device_firmware: xiaomiDeviceInfo?.firmwareVersion || null,
      connected: isDeviceConnected,
      attempt_id: target?.attemptId || null,
      transport: target?.transport || null,
    };
  };

  /** 导出诊断包：Rust 侧生成脱敏 zip，安卓走系统分享、桌面弹另存为；失败退回复制。 */
  const [diagBusy, setDiagBusy] = useState(false);
  const exportDiag = async () => {
    if (diagBusy) return;
    setDiagBusy(true);
    try {
      const r = (await invoke?.("diag_export", { extra: diagExtra() })) as { path?: string } | null;
      if (!r?.path) throw new Error("诊断包生成失败");
      const shared = await invoke?.("diag_share", { path: r.path });
      if (shared !== false) {
        showToast("诊断包已生成，请发送给盘坊技术支持", "success");
      }
    } catch (err) {
      console.error("[diag_export]", err);
      showToast("导出失败，已改为复制排查信息", "error");
      await copyDiag();
    } finally {
      setDiagBusy(false);
    }
  };

  const [smartDiag, setSmartDiag] = useState<(SmartDiagRequest & {
    id: number;
    open: boolean;
    savedTicket?: SavedDiagTicket;
    initialTicket?: DiagTicket | null;
  }) | null>(null);
  const [diagBanner, setDiagBanner] = useState<{
    request: SmartDiagRequest;
    ticket: DiagTicket | null;
    exiting?: boolean;
  } | null>(null);
  const [lastDiagTicket, setLastDiagTicket] = useState(readLastDiagTicket);
  const smartDiagId = useRef(0);
  const smartDiagOpen = useRef(false);
  const diagUpload = useRef<(SmartDiagRequest & { key: string }) | null>(null);

  useEffect(() => {
    if (!diagBanner) return;
    const timer = window.setTimeout(() => {
      setDiagBanner(current => {
        if (current !== diagBanner) return current;
        return current.exiting ? null : { ...current, exiting: true };
      });
    }, diagBanner.exiting ? DIAG_BANNER_EXIT_MS : DIAG_BANNER_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [diagBanner]);

  /**
   * 手动收起横幅：和 10 秒自动收起走同一条退场动画（先 exiting 再卸载），
   * 避免点 X 时整条横幅「啪」地消失。已经退场中则保持原样。
   */
  const dismissDiagBanner = useCallback(() => {
    setDiagBanner(current => (current && !current.exiting ? { ...current, exiting: true } : current));
  }, []);

  const closeSmartDiag = useCallback(() => {
    smartDiagOpen.current = false;
    setSmartDiag(prev => prev && { ...prev, open: false });
  }, []);

  const openSmartDiag = (request: SmartDiagRequest & {
    savedTicket?: SavedDiagTicket;
    initialTicket?: DiagTicket | null;
  }) => {
    smartDiagOpen.current = true;
    setDiagBanner(null);
    setDiagText(null);
    setSmartDiag({ ...request, id: ++smartDiagId.current, open: true });
  };

  const startSmartDiag = (scene: DiagScene, issue?: { package: string; version: string; category: string }) => {
    const targetKey = connected.current.addr || lastConnectTarget.current?.attemptId || lastConnectTarget.current?.addr || "";
    const key = JSON.stringify([scene, targetKey, issue, paidBound]);
    if (diagUpload.current?.key !== key) {
      const startedAt = Date.now();
      const extra = issue ? { ...diagExtra(), quickapp_feedback: issue } : diagExtra();
      const result = uploadDiagTicket(extra, scene).then(ticket => {
        if (diagUpload.current !== request) return ticket;
        const prev = readLastDiagTicket();
        const token = ticket.access_token ?? (prev?.code === ticket.ticket_code ? prev.accessToken : null);
        const saved = { code: ticket.ticket_code, accessToken: token };
        saveLastDiagTicket(saved);
        setLastDiagTicket(saved);
        return { ...ticket, access_token: token };
      }).catch(() => null);
      const request = { scene, startedAt, result, key };
      diagUpload.current = request;
      void result.then(ticket => {
        if (diagUpload.current !== request) return;
        diagUpload.current = null;
        if (!smartDiagOpen.current) setDiagBanner({ request, ticket });
      });
    }
    openSmartDiag(diagUpload.current);
  };

  const openLastSmartDiag = () => {
    if (!lastDiagTicket) return;
    openSmartDiag({
      scene: "other",
      savedTicket: lastDiagTicket,
      startedAt: Date.now(),
      result: getDiagTicket(lastDiagTicket.code, lastDiagTicket.accessToken).catch(() => null),
    });
  };

  // 只在前台跟进最近一张单。缓存用于去重，不将回复正文写进本地存储。
  useEffect(() => {
    if (!lastDiagTicket || !invoke) return;
    const { code, accessToken } = lastDiagTicket;
    const key = "panfang.diagLastUpdate";
    let stopped = false;
    let timer: number;
    let seen = "";
    try { seen = localStorage.getItem(key) ?? ""; } catch { /* 会话内去重 */ }
    const check = async () => {
      if (stopped) return;
      if (!document.hidden && !smartDiagOpen.current && !diagUpload.current && !installBusyRef.current) {
        try {
          const ticket = await getDiagTicket(code, accessToken);
          if (stopped || ["solved", "ignored"].includes(ticket.status)) return;
          if ((ticket.status === "human_replied" || ticket.progress?.includes("安装成功")) &&
              !document.hidden && !smartDiagOpen.current && !diagUpload.current && !installBusyRef.current) {
            const text = JSON.stringify([ticket.status, ticket.progress, ticket.human_reply]);
            let signature = 0;
            for (let i = 0; i < text.length; i++) signature = Math.imul(31, signature) + text.charCodeAt(i) | 0;
            const marker = code + ":" + signature;
            if (marker !== seen) {
              seen = marker;
              try { localStorage.setItem(key, marker); } catch { /* 会话内去重 */ }
              setDiagBanner({ request: { scene: "other", startedAt: Date.now(), result: Promise.resolve(ticket) }, ticket });
            }
          }
        } catch { /* 离线后下轮再查 */ }
      }
      if (!stopped) timer = window.setTimeout(check, 180000);
    };
    timer = window.setTimeout(check, 20000);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [lastDiagTicket]);

  const diagBannerView: {
    title: string;
    detail: string;
    Icon: React.ElementType;
    tone: string;
  } | null = !diagBanner
    ? null
    : !diagBanner.ticket
      ? {
        title: "智能排查未连上服务",
        detail: "点此改用离线排查",
        Icon: WarningCircle,
        tone: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]"
      }
      : diagBanner.ticket.status === "human_replied" || diagBanner.ticket.progress
        ? {
          title: "上次排查有新进展",
          detail: "点此查看并确认是否解决",
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        }
      : diagBanner.ticket.status === "auto_answered" && diagBanner.ticket.resolved_by === "confirm"
        ? {
          title: "需要你确认问题是否还在",
          detail: "点此查看或申请进一步排查",
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        }
      : diagBanner.ticket.status === "auto_answered"
        ? {
          title: "智能排查已完成",
          detail: "点此查看处理步骤",
          Icon: Check,
          tone: "bg-[var(--pf-ok-12)] text-[var(--pf-ok)]"
        }
        : {
          title: "已生成排查码",
          detail: `#${diagBanner.ticket.ticket_code}，点此查看`,
          Icon: ChatCircleDots,
          tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]"
        };
  const diagBannerMessage = diagBannerView ? `${diagBannerView.title}，${diagBannerView.detail}` : "";

  const diagSupportActions = (
    <DiagSupportActions
      onStart={scene => startSmartDiag(scene)}
      onViewLast={lastDiagTicket ? openLastSmartDiag : undefined}
      onCopy={() => void copyDiag()}
      onExport={() => void exportDiag()}
      exportBusy={diagBusy}
      diagText={diagText}
    />
  );

  return {
    diagText, copyDiag, diagBusy, exportDiag, smartDiag, diagBanner, dismissDiagBanner,
    closeSmartDiag, openSmartDiag, startSmartDiag, diagBannerView, diagBannerMessage, diagSupportActions,
  };
}
