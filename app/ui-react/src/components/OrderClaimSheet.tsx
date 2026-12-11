import { useEffect, useId, useRef, useState } from "react";
import { CircleNotch, ClipboardText, X } from "@phosphor-icons/react";
import { invoke } from "../tauri";
import { PfButton } from "./Button";
import { BottomSheet } from "./ModalSheet";

export interface OrderClaimResult {
  ok?: boolean;
  out_trade_no?: string;
  already_owned?: boolean;
  claimed_products?: string[];
  claimed_templates?: string[];
  token?: string | null;
  display?: string | null;
}

/** 从混杂了中文或换行的粘贴文本里自动提取爱发电订单号 */
function extractOrderNo(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^[A-Za-z0-9]{12,40}$/.test(trimmed)) return trimmed;
  const hit = trimmed.match(/[A-Za-z0-9]{12,40}/);
  return hit ? hit[0] : trimmed.replace(/\s+/g, "");
}

/** 微信支付 28 位交易单号通常以 420000 开头，本地拦截提示，避免浪费查单次数 */
function isWechatPayTradeNo(no: string): boolean {
  return /^420000\d{22}$/.test(no);
}

export function OrderClaimSheet({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (res: OrderClaimResult) => void | Promise<void>;
}) {
  const titleId = useId();
  const [orderNo, setOrderNo] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
    }
  }, [open]);

  const handleClose = () => {
    if (inFlightRef.current) return;
    onClose();
  };

  const handlePaste = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      const extracted = extractOrderNo(text);
      if (extracted) {
        setOrderNo(extracted);
        if (isWechatPayTradeNo(extracted)) {
          setError("这是微信支付单号，请去爱发电「我的 → 订单」复制爱发电订单号");
        }
      }
    } catch {
      setError("无法读取剪贴板，请长按输入框粘贴");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = extractOrderNo(orderNo);
    if (!cleaned || inFlightRef.current) return;
    if (cleaned !== orderNo) setOrderNo(cleaned);
    if (isWechatPayTradeNo(cleaned)) {
      setError("这是微信支付单号，请去爱发电「我的 → 订单」复制爱发电订单号");
      return;
    }
    setError(null);
    inFlightRef.current = true;
    setBusy(true);
    try {
      if (!invoke) {
        await onSuccess({ ok: true, out_trade_no: cleaned, claimed_products: ["演示资源"] });
        setOrderNo("");
        onClose();
        return;
      }
      const res = (await invoke("paid_claim_order", { outTradeNo: cleaned })) as OrderClaimResult;
      setOrderNo("");
      await onSuccess(res);
      onClose();
    } catch (err) {
      setError(String(err).replace(/^Error:\s*/, "") || "订单激活失败，请核对订单号后重试");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={handleClose} zIndexClass="z-[135]" maxWidthClass="max-w-md" labelledBy={titleId}>
      <div className="px-5 pt-4 pb-6 safe-bottom">
        <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 mb-4">
          <span aria-hidden="true" className="w-11" />
          <h2 id={titleId} className="text-center pf-fs-17 font-semibold text-[var(--pf-ink)]">
            订单号激活
          </h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={busy}
            onClick={handleClose}
            className="grid size-11 place-items-center rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] active:scale-95 disabled:opacity-40 cursor-pointer"
          >
            <X className="size-4" weight="bold" />
          </button>
        </div>

        <form onSubmit={e => void handleSubmit(e)} className="space-y-3.5">
          <p className="pf-fs-13 text-[var(--pf-i-55)] px-1 leading-snug">
            在爱发电「我的 → 订单」复制爱发电订单号（不是微信或支付宝单号）
          </p>
          <div className="flex items-center gap-2 rounded-2xl bg-[var(--pf-bg-5)] border border-[var(--pf-bd-5)] pl-3.5 pr-1.5 py-1.5">
            <input
              type="text"
              inputMode="text"
              value={orderNo}
              onChange={e => {
                setOrderNo(e.target.value);
                if (error) setError(null);
              }}
              placeholder="输入爱发电订单号"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent pf-fs-15 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-i-30)] outline-none py-1.5"
            />
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="shrink-0 min-h-[44px] inline-flex items-center gap-1 rounded-full bg-[var(--pf-card)] pf-card-border px-3.5 pf-fs-12 font-medium text-[var(--pf-i-75)] active:scale-95 cursor-pointer"
            >
              <ClipboardText className="size-3.5" />
              粘贴
            </button>
          </div>

          {error && (
            <p role="alert" className="pf-fs-13 font-medium text-[var(--pf-danger)] px-1 leading-snug">
              {error}
            </p>
          )}

          <PfButton
            type="submit"
            fullWidth
            size="lg"
            disabled={!orderNo.trim() || busy}
          >
            {busy && <CircleNotch className="size-4 animate-spin" />}
            {busy ? "正在核验…" : "确认激活"}
          </PfButton>
        </form>
      </div>
    </BottomSheet>
  );
}
