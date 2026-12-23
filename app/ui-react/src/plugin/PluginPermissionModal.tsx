import { useId, useState, useSyncExternalStore } from "react";
import { PfButton, PfButtonGroup } from "../components/Button";
import { BottomSheet } from "../components/ModalSheet";
import { permissionRequestQueue, type QueuedPermissionPrompt } from "./permissions";

function PermissionActions({ prompt }: { prompt: QueuedPermissionPrompt }) {
  const [remember, setRemember] = useState(false);
  const canRemember = prompt.canRemember && prompt.rememberScope !== null
    && prompt.rule.risk !== "high_risk" && prompt.rule.risk !== "unknown_permission";

  return (
    <>
      <PfButtonGroup columns={2} className="mt-5">
        <PfButton variant="secondary" onClick={() => deny(prompt)}>拒绝</PfButton>
        <PfButton onClick={() => permissionRequestQueue.resolveCurrent(prompt.id, {
          granted: true, remember: canRemember && remember,
        })}>允许</PfButton>
      </PfButtonGroup>
      {canRemember && (
        <label className="mt-2 flex min-h-11 items-center justify-center gap-2 cursor-pointer pf-note">
          <input type="checkbox" className="size-[18px] shrink-0 accent-[var(--pf-primary-solid)]"
            checked={remember} onChange={event => setRemember(event.target.checked)} />
          不再询问
        </label>
      )}
    </>
  );
}

function deny(prompt: QueuedPermissionPrompt) {
  permissionRequestQueue.resolveCurrent(prompt.id, { granted: false, remember: false, reason: "user_denied" });
}

export function PluginPermissionModal() {
  const { current } = useSyncExternalStore(
    permissionRequestQueue.subscribe, permissionRequestQueue.getSnapshot, permissionRequestQueue.getSnapshot,
  );
  const titleId = useId();
  return (
    <BottomSheet open={!!current} labelledBy={titleId} zIndexClass="z-[130]"
      onClose={() => current && deny(current)}>
      {current && (
        <div className="px-5 pt-6 pb-3 text-center [overflow-wrap:anywhere]">
          <p className="pf-note text-balance">「{current.plugin}」申请权限</p>
          <h3 id={titleId} className="mt-1.5 pf-fs-18 font-semibold text-balance">{current.rule.name_zh}</h3>
          <PermissionActions key={current.id} prompt={current} />
        </div>
      )}
    </BottomSheet>
  );
}
