import { useState } from "react"
import { PfButton, PfButtonGroup } from "./Button"
import { BottomSheet, SheetHeader } from "./ModalSheet"

export function ExternalLinkSheet({ url, onClose }: { url: string; onClose: () => void }) {
  const [status, setStatus] = useState<"idle" | "copied" | "manual">("idle")
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setStatus("copied")
    } catch {
      setStatus("manual")
    }
  }
  return (
    <BottomSheet open onClose={onClose} zIndexClass="z-[160]">
      <div className="px-5 pt-3 pb-5 text-center">
        <SheetHeader onClose={onClose}>无法打开链接</SheetHeader>
        <p className="pf-note mt-2" role="status">
          {status === "manual" ? "请长按下方链接复制，再粘贴到浏览器打开" :
            status === "copied" ? "已复制，请粘贴到浏览器打开" : "可以复制链接，在浏览器中打开"}
        </p>
        <p className="mt-3 rounded-2xl bg-[var(--pf-bg-5)] p-3 text-center text-balance pf-fs-14 select-text [overflow-wrap:anywhere]">{url}</p>
        <PfButtonGroup columns={2} className="mt-5">
          <PfButton variant="secondary" onClick={onClose}>关闭</PfButton>
          <PfButton onClick={copy}>复制链接</PfButton>
        </PfButtonGroup>
      </div>
    </BottomSheet>
  )
}
