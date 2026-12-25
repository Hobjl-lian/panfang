/**
 * 盘坊创作者插件系统 — 插件通用交互对话框（host/dialog/show_dialog）
 *
 * 严格对齐上游 `dialog.rs` 的 WebsiteDialogPayload / WebsiteDialogResult：
 * - 支持 `alert`（提示框）与 `input`（输入框）；
 * - 按 `info.buttons` 渲染按钮并区分 primary 样式；
 * - 返回 `{ clickedBtnId, inputResult }`；
 * - 遵循盘坊设计语言，严禁使用毛玻璃（backdrop-blur）。
 */

import { useEffect, useId, useState, useSyncExternalStore } from "react";
import { X } from "@phosphor-icons/react";
import { PfButton, PfButtonGroup, PfIconButton } from "../components/Button";
import { SheetLayer, SheetPresence } from "../components/ModalSheet";
import { dialogRequestQueue, type QueuedDialogPrompt } from "./frontbridge";

function DialogPromptCard({
  prompt,
}: {
  prompt: QueuedDialogPrompt;
}) {
  const titleId = useId();
  const [inputValue, setInputValue] = useState("");

  useEffect(() => {
    setInputValue("");
  }, [prompt.id]);

  const handleDismiss = () => {
    dialogRequestQueue.resolveCurrent(prompt.id, {
      clickedBtnId: "",
      inputResult: "",
    });
  };

  const handleClickButton = (btnId: string) => {
    dialogRequestQueue.resolveCurrent(prompt.id, {
      clickedBtnId: btnId,
      inputResult: prompt.dialogType === "input" ? inputValue : "",
    });
  };

  const twoColumns = prompt.buttons.length === 2;

  return (
    <SheetLayer
      className="fixed inset-0 z-[105] bg-[var(--pf-mask)] flex items-end justify-center px-4 safe-bottom pf-sheet-layer"
      onClick={handleDismiss}
      onEscape={handleDismiss}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={prompt.title ? titleId : undefined}
        aria-label={prompt.title ? undefined : prompt.plugin}
        className="w-full max-w-sm bg-[var(--pf-card)] pf-card-border rounded-3xl shadow-2xl overflow-y-auto max-h-[84vh] flex flex-col pf-sheet-in"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="p-5 flex flex-col gap-4">
          <div className="relative text-center px-8 [overflow-wrap:anywhere]">
            <p className="pf-note">{prompt.plugin}</p>
            {prompt.title && <h3 id={titleId} className="mt-1 pf-fs-17 font-semibold text-balance">{prompt.title}</h3>}
            <PfIconButton compact aria-label="关闭对话框" onClick={handleDismiss}
              className="absolute -right-2 -top-2">
              <X className="size-5" />
            </PfIconButton>
          </div>

          {/* 正文内容 */}
          {prompt.content && (
            <p className="pf-fs-14 text-center text-[var(--pf-i-75)] leading-relaxed whitespace-pre-line [overflow-wrap:anywhere]">
              {prompt.content}
            </p>
          )}

          {/* input 类型对话框输入框 */}
          {prompt.dialogType === "input" && (
            <input
              type="text"
              value={inputValue}
              onChange={(event) => setInputValue(event.target.value)}
              placeholder="请输入内容"
              autoFocus
              className="w-full rounded-2xl bg-[var(--pf-control-bg)] border border-[var(--pf-bd-10)] px-3.5 py-2.5 pf-fs-15 text-[var(--pf-ink)] placeholder:text-[var(--pf-muted)] focus:outline-none focus:border-[var(--pf-primary)]"
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  const primaryBtn =
                    prompt.buttons.find((b) => b.primary) ?? prompt.buttons[0];
                  if (primaryBtn) {
                    handleClickButton(primaryBtn.id);
                  }
                }
              }}
            />
          )}

          {/* 按钮区：2 个按钮双列横排，其余单列堆叠 */}
          <PfButtonGroup columns={twoColumns ? 2 : 1} className="mt-1">
            {prompt.buttons.map((btn) => (
              <PfButton
                key={btn.id}
                variant={btn.primary ? "primary" : "secondary"}
                onClick={() => handleClickButton(btn.id)}
              >
                {btn.content}
              </PfButton>
            ))}
          </PfButtonGroup>
        </div>
      </div>
    </SheetLayer>
  );
}

/** 全局挂载的插件通用交互对话框（自动订阅对话框队列） */
export function PluginDialogModal() {
  const { current } = useSyncExternalStore(
    dialogRequestQueue.subscribe,
    dialogRequestQueue.getSnapshot,
    dialogRequestQueue.getSnapshot,
  );

  return (
    <SheetPresence>
      {current && (
        <DialogPromptCard
          key={current.id}
          prompt={current}
        />
      )}
    </SheetPresence>
  );
}
