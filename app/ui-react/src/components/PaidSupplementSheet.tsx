import { useId } from "react";
import { createPortal } from "react-dom";
import { CheckCircle, Watch } from "@phosphor-icons/react";
import { supplementTitles } from "../app/paidSupplement";
import type { usePaidSupplement } from "../app/controllers/usePaidSupplement";
import { Meter } from "../pages/DeviceToolElements";
import { BottomSheet, SheetHeader } from "./ModalSheet";
import { PfButton } from "./Button";

export function PaidSupplementSheet({ flow }: { flow: ReturnType<typeof usePaidSupplement> }) {
  const heading = useId();
  const { view, close, retry, cancel } = flow;
  const busy = !!view && ["checking", "sending", "waiting"].includes(view.stage);
  const done = view?.stage === "completed";
  const retryable = !done && view?.stage !== "revoked";
  const Icon = done ? CheckCircle : Watch;
  return createPortal(<BottomSheet plainMask open={!!view} locked={busy} labelledBy={heading} onClose={close} zIndexClass="z-[180]">
    {view && <section data-rb="y" className="overflow-y-auto px-5 pt-3 pb-5 text-center">
      <SheetHeader id={heading} onClose={close} disabled={busy}>{supplementTitles[view.stage]}</SheetHeader>
      <Icon aria-hidden className="mx-auto my-3 size-8 text-[var(--pf-primary)]" />
      <p className="pf-scroll-name pf-confirm-name no-scrollbar text-center">{view.row.name}</p>
      {view.row.supplementFileName && <p className="mt-1 pf-note pf-scroll-name pf-confirm-name no-scrollbar text-center">
        {view.row.supplementFileName}
      </p>}
      {view.stage === "sending" && <div className="mt-4"><Meter value={view.percent} label="补传进度" /></div>}
      <p role="status" className="pf-note text-center mt-2 text-balance [overflow-wrap:anywhere]">
        {view.stage === "sending" ? view.percent + "%" : view.hint || (
          view.stage === "waiting" ? "请保持连接" :
          view.stage === "checking" ? "请打开手表上的配套快应用" :
          view.stage === "unconfirmed" ? "重试会先检查手表是否已应用" :
          view.stage === "reconnect" ? "请重连原设备，再检查素材" :
          view.stage === "revoked" ? "请同步已购资源，核对购买账号" :
          done ? "手表已确认应用素材" : "可从设备详情重新补传")}
      </p>
      <PfButton fullWidth size="md" className="mt-5 min-h-11" variant={busy ? "secondary" : "primary"}
        onClick={busy ? cancel : retryable ? retry : close}>
        {busy ? "取消补传" : retryable ? "重新核对并补传" : "知道了"}
      </PfButton>
    </section>}
  </BottomSheet>, document.body);
}
