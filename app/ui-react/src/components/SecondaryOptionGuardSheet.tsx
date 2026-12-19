import { useEffect, useId, useState } from "react";
import { Check } from "@phosphor-icons/react";
import { PfButton, SheetCloseButton } from "./Button";
import { BottomSheet } from "./ModalSheet";

export type SecondaryOptionGuardKind = "order_claim" | "mi_key";

const READ_SECONDS = 6;

const GUARD_COPY: Record<
  SecondaryOptionGuardKind,
  {
    title: string;
    body: string;
    primaryLabel: string;
    confirmLabel: string;
  }
> = {
  order_claim: {
    title: "建议先绑定爱发电账号",
    body: "直接用订单号仅激活当前这一笔，后续新购资源不会自动同步，卸载重装或换机后也需要重新绑定账号找回。",
    primaryLabel: "去绑定爱发电账号",
    confirmLabel: "仍要用订单号激活",
  },
  mi_key: {
    title: "建议先登录小米账号",
    body: "导入手环 Key 仅对当前设备生效，换机或重新配对后需要重新导出日志；登录小米账号可直接自动同步全部设备。",
    primaryLabel: "去登录小米账号",
    confirmLabel: "仍要导入手环 Key",
  },
};

export function SecondaryOptionGuardSheet({
  kind,
  onClose,
  onPrimary,
  onConfirmSecondary,
}: {
  kind: SecondaryOptionGuardKind | null;
  onClose: () => void;
  onPrimary: () => void;
  onConfirmSecondary: () => void;
}) {
  const titleId = useId();
  const [secondsLeft, setSecondsLeft] = useState(READ_SECONDS);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    if (!kind) return;
    setSecondsLeft(READ_SECONDS);
    setConfirmed(false);
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [kind]);

  const copy = kind ? GUARD_COPY[kind] : null;
  const reading = secondsLeft > 0;
  const canProceed = !reading && confirmed;

  return (
    <BottomSheet
      open={!!kind}
      onClose={onClose}
      zIndexClass="z-[145]"
      maxWidthClass="max-w-sm"
      labelledBy={titleId}
    >
      {copy && (
        <div className="relative px-6 pt-6 pb-5 safe-bottom text-center [overflow-wrap:anywhere]">
          <SheetCloseButton
            onClick={onClose}
            className="absolute right-3 top-3"
          />

          <h2
            id={titleId}
            className="px-6 pf-fs-18 font-semibold leading-snug tracking-tight text-[var(--pf-ink)] text-balance"
          >
            {copy.title}
          </h2>

          <p className="mt-3 rounded-2xl bg-[var(--pf-bg-4)] px-3.5 py-3 text-left pf-note leading-relaxed">
            {copy.body}
          </p>

          <button
            type="button"
            role="checkbox"
            aria-checked={confirmed}
            disabled={reading}
            onClick={() => setConfirmed((prev) => !prev)}
            className={`mt-4 inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-2xl px-2 py-1.5 text-center transition-colors ${
              reading
                ? "cursor-default opacity-60"
                : "cursor-pointer active:bg-[var(--pf-bg-5)]"
            }`}
          >
            <span
              aria-hidden="true"
              className={`grid size-[18px] shrink-0 place-items-center rounded-[6px] border-[1.75px] transition-colors ${
                confirmed
                  ? "border-[var(--pf-primary)] bg-[var(--pf-primary-solid)] text-white"
                  : "border-[var(--pf-bd-20)] bg-[var(--pf-card)]"
              }`}
            >
              {confirmed && <Check className="size-3" weight="bold" />}
            </span>
            <span className="pf-fs-13 font-medium leading-snug text-[var(--pf-i-75)]">
              {reading
                ? `请先阅读以上说明（${secondsLeft}s）`
                : "我已了解上述限制"}
            </span>
          </button>

          <div className="mt-3.5 flex flex-col gap-2">
            <PfButton fullWidth size="md" onClick={onPrimary}>
              {copy.primaryLabel}
            </PfButton>
            <PfButton
              fullWidth
              size="md"
              variant="secondary"
              disabled={!canProceed}
              onClick={onConfirmSecondary}
            >
              {copy.confirmLabel}
            </PfButton>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
