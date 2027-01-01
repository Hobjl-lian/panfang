import { X } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAppCtx } from "../app/AppContext";
import { snoozeUpdate } from "../app/storage";
import { verifiedQuarkLink } from "../app/updatePolicy";
import { PfButton, PfIconButton, PfTextButton } from "./Button";
import { SheetLayer, SheetPresence } from "./ModalSheet";
import { BoundedScroll } from "./PageElements";

export function AppUpdateSheet() {
  const { appUpdate, appUpdatePrompt, setAppUpdatePrompt, openExternal, runAppUpdateCheck } = useAppCtx();
  const dialog = useRef<HTMLDialogElement>(null);
  const [downloadError, setDownloadError] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const mandatory = !!appUpdate?.mandatory;
  const link = verifiedQuarkLink(appUpdate?.quark_share_url);

  useEffect(() => {
    setDownloadError(false);
    setCopyStatus("idle");
    setChecked(false);
  }, [link, appUpdatePrompt]);

  const copyLink = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("manual");
    }
  };

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    element.showModal();
    return () => element.close();
  }, [mandatory]);

  const dismiss = () => {
    snoozeUpdate(appUpdate?.version_name);
    setAppUpdatePrompt(false);
  };

  const card = appUpdate && (
    <div className="pf-sheet-in w-full max-w-sm max-h-[84vh] bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-hidden! flex flex-col text-center">
      <div className="relative shrink-0 px-12 py-4">
        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight leading-snug [overflow-wrap:anywhere]">
          发现新版本{appUpdate.version_name && ` v${appUpdate.version_name}`}
        </h3>
        {mandatory ? (
          <p className="mt-1 pf-fs-12 font-medium text-[var(--pf-danger)]">当前版本过旧，更新后才能继续使用</p>
        ) : (
          <PfIconButton aria-label="关闭更新提示" className="absolute right-1.5 top-1.5" onClick={dismiss}>
            <X className="size-5 text-[var(--pf-muted)]" aria-hidden="true" />
          </PfIconButton>
        )}
      </div>
      <BoundedScroll viewportClassName="min-h-0 shrink" data-rb-soft="1"
        className="px-6 pb-4 text-center [overflow-wrap:anywhere]">
        {appUpdate.notes?.trim() ? (
          <p className="rounded-2xl bg-[var(--pf-bg-4)] px-4 py-3 text-center text-balance pf-note font-normal leading-relaxed whitespace-pre-line">
            {appUpdate.notes.trim()}
          </p>
        ) : (
          <p className="pf-note leading-relaxed">建议更新到最新版本</p>
        )}
        <p className="mt-3 pf-meta text-balance">
          {link ? "使用夸克下载后，请手动打开安装包。" : "暂时无法获取夸克链接，请重新检查更新。"}
        </p>
        <p className="mt-1 pf-meta">当前 v{appUpdate.current}</p>
      </BoundedScroll>
      <div className="shrink-0 px-5 pt-2 pb-5">
        {downloadError && link && copyStatus === "idle" && (
          <p role="alert" className="mb-2 pf-note text-[var(--pf-danger)]">未能打开夸克，可重试或复制链接到浏览器打开。</p>
        )}
        {!link && checked && !checking && (
          <p role="alert" className="mb-2 pf-note text-[var(--pf-danger)]">还没有获取到链接，请检查网络后再试。</p>
        )}
        <PfButton size="lg" fullWidth disabled={checking} onClick={async () => {
          setDownloadError(false);
          setCopyStatus("idle");
          if (link) {
            await openExternal(link).catch(() => setDownloadError(true));
          } else {
            setChecking(true);
            try {
              await runAppUpdateCheck("manual");
              setChecked(true);
            } finally {
              setChecking(false);
            }
          }
        }}>{link ? (downloadError ? "重新打开夸克" : "前往夸克下载") : checking ? "正在检查更新…" : "重新检查更新"}</PfButton>
        {link && (copyStatus === "manual" ? (
          <div className="mt-2">
            <p role="status" className="pf-note">请长按下方链接复制</p>
            <input aria-label="夸克下载链接" className="w-full select-text bg-transparent text-center pf-note" readOnly
              value={link} onFocus={event => event.currentTarget.select()} />
          </div>
        ) : (
          <PfTextButton onClick={() => void copyLink()} aria-live="polite">
            {copyStatus === "copied" ? "已复制，请粘贴到浏览器打开" : "复制夸克链接"}
          </PfTextButton>
        ))}
      </div>
    </div>
  );

  if (mandatory) {
    return (
      <dialog ref={dialog} aria-label="版本更新" onCancel={event => event.preventDefault()}
        className="fixed inset-0 m-0 h-full w-full max-h-none max-w-none overflow-hidden border-0 bg-transparent p-0 backdrop:bg-[var(--pf-mask)]">
        <div className="flex h-full items-end justify-center px-4 safe-top pf-sheet-layer" data-pf-shown="">{card}</div>
      </dialog>
    );
  }

  return (
    <SheetPresence>{appUpdatePrompt && card && (
      <SheetLayer label="版本更新" onEscape={() => setAppUpdatePrompt(false)}
        className="absolute inset-0 z-[60] bg-[var(--pf-mask)] backdrop-blur-[2px] flex items-end justify-center px-4 safe-top pf-sheet-layer">
        {card}
      </SheetLayer>
    )}</SheetPresence>
  );
}
