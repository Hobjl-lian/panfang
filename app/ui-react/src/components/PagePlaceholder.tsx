import { TopBar } from "./TopBar"

/** 使用与正文相同的安全区和顶栏。指引已有外层顶栏，只补内容。 */
export function PagePlaceholder({ title, onBack, label = "正在加载…" }: {
  title?: string
  onBack?: () => void
  label?: string
}) {
  return (
    <div role="status" className="relative flex-1 min-h-0 overflow-hidden bg-[var(--pf-page)] subpage-top pf-gutter">
      {title && <TopBar title={title} onBack={onBack} />}
      <div aria-hidden="true" className="flex flex-col gap-4 pt-4">
        <div className="h-[32vh] rounded-3xl bg-[var(--pf-bg-5)]" />
        <div className="h-4 w-1/2 rounded-full bg-[var(--pf-bg-5)]" />
        <div className="h-3 w-3/4 rounded-full bg-[var(--pf-bg-5)]" />
      </div>
      <p className="mt-6 text-center pf-note">{label}</p>
    </div>
  )
}
