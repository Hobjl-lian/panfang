import { useId, useSyncExternalStore } from "react";
import { PfButton } from "../components/Button";
import { BottomSheet } from "../components/ModalSheet";
import { permissionTarget, permissionRequestQueue, type QueuedPermissionPrompt } from "./permissions";

function PermissionActions({ prompt }: { prompt: QueuedPermissionPrompt }) {
  const allow = (remember: boolean) => permissionRequestQueue.resolveCurrent(prompt.id, { granted: true, remember });
  return <div className="mt-5 grid gap-2">
    <PfButton onClick={() => allow(false)}>仅允许一次</PfButton>
    {prompt.canRemember && prompt.rememberScope && prompt.rule.risk !== "high_risk" &&
      <PfButton variant="secondary" onClick={() => allow(true)}>
        {prompt.rememberScope === "remembered" ? "始终允许" : "本次连接允许"}
      </PfButton>}
    <PfButton variant="secondary" onClick={() => deny(prompt)}>拒绝</PfButton>
  </div>;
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
          <div className="mt-4 text-center text-balance pf-fs-14 space-y-2 leading-relaxed">
            <p>{current.rule.description_zh}</p>
            <p className="pf-note">影响对象　{permissionTarget(current.params)}</p>
            {current.rule.risk === "high_risk" ?
              <p className="text-[var(--pf-warn-ink)]">高风险操作可能导致设备异常或泄露数据。仅在了解用途且信任插件时允许。</p> :
              <p className="pf-note">{current.rememberScope === "remembered" ? "始终允许后，插件再次执行此操作时无需询问，可在插件详情撤销。" :
                current.rememberScope ? "仅对这台设备的本次连接有效，断开后需重新授权。" : "仅对这一次请求有效。"}</p>}
          </div>
          <PermissionActions key={current.id} prompt={current} />
        </div>
      )}
    </BottomSheet>
  );
}
