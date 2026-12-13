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
  account,
  accountId,
  onSwitch,
}: {
  open: boolean;
  account: string | null;
  accountId: string;
  onSwitch: () => void;
  onClose: () => void;
  onSuccess: (res: OrderClaimResult) => void | Promise<void>;
}) {
  const titleId = useId();
  const fieldId = useId();
  const errorId = useId();
  const submitRef = useRef<HTMLButtonElement>(null);
  const [orderNo, setOrderNo] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !error) return;
    submitRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, error]);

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
          setError("这是微信单号，请改用爱发电订单号");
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
      setError("这是微信单号，请改用爱发电订单号");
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
      const status = await invoke("paid_status") as { afdian_bound?: boolean; afdian_user_id?: string };
      if (!!status.afdian_bound !== !!account || (account && (status.afdian_user_id ?? "") !== accountId)) {
        setError("账号状态已变化，请关闭后核对当前账号，再重新激活。");
        return;
      }
      const res = (await invoke("paid_claim_order", { outTradeNo: cleaned })) as OrderClaimResult;
      setOrderNo("");
      await onSuccess(res);
      onClose();
    } catch (err) {
      setError(String(err).replace(/^Error:\s*/, "") || "激活失败，请核对订单号后重试");
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} onClose={handleClose} zIndexClass="z-[135]" maxWidthClass="max-w-md" labelledBy={titleId}>
      <div className="px-4 pt-3 pb-4 min-h-0 overflow-y-auto">
        <div className="grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center gap-2 mb-3">
          <span aria-hidden="true" className="w-11" />
          <h2 id={titleId} className="text-center pf-fs-17 font-semibold text-[var(--pf-ink)]">
            使用订单号激活
          </h2>
          <button
            type="button"
            aria-label="关闭"
            disabled={busy}
            onClick={handleClose}
            className="grid size-11 place-items-center rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-i-75)] pf-press disabled:opacity-40 cursor-pointer"
          >
            <X className="size-4" weight="bold" />
          </button>
        </div>

        <form onSubmit={e => void handleSubmit(e)} className="space-y-3">
          <div className="rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 pf-note [overflow-wrap:anywhere]">
            {account ? (
              <>
                资源将激活至当前爱发电账号「{account}」。请确认账号无误，激活后无法自行转移。
                <button type="button" className="block min-h-11 text-[var(--pf-primary)] font-medium cursor-pointer"
                  disabled={busy} onClick={onSwitch}>切换爱发电账号</button>
              </>
            ) : "当前未绑定爱发电账号。激活后建议绑定账号，方便换机同步。未绑定时卸载应用，需联系技术支持恢复资源。"}
          </div>
          <label htmlFor={fieldId} className="block pf-note">在爱发电「我的 → 订单」复制订单号</label>
          <div className="flex items-center gap-2 rounded-2xl bg-[var(--pf-bg-5)] border border-[var(--pf-bd-5)] pl-3.5 pr-1.5 py-1.5">
            <input
              id={fieldId}
              aria-label="爱发电订单号"
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              type="text"
              inputMode="text"
              value={orderNo}
              onChange={e => {
                setOrderNo(e.target.value);
                if (error) setError(null);
              }}
              placeholder="爱发电订单号"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent pf-fs-15 font-medium text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] outline-none py-1.5"
            />
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="shrink-0 min-h-9 min-w-[80px] justify-center inline-flex items-center gap-1 rounded-full bg-[var(--pf-card)] pf-card-border px-3 pf-fs-14 font-medium text-[var(--pf-i-75)] pf-press cursor-pointer"
            >
              <ClipboardText className="size-3.5" />
              粘贴
            </button>
          </div>

          {error && (
            <p id={errorId} role="alert" className="pf-fs-13 font-medium text-[var(--pf-danger)] px-1 leading-snug [overflow-wrap:anywhere]">
              {error}
            </p>
          )}

          <PfButton
            ref={submitRef}
            type="submit"
            fullWidth
            size="md"
            disabled={!orderNo.trim() || busy}
          >
            {busy && <CircleNotch className="size-4 animate-spin" />}
            {busy ? "正在核验订单…" : "确认激活"}
          </PfButton>
        </form>
      </div>
    </BottomSheet>
  );
}
