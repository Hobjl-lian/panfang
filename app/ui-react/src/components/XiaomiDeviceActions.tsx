import React from "react";
import { useAppCtx } from "../app/AppContext";
import { PfButton, PfTextButton } from "./Button";

export function XiaomiDeviceActions({ drawer = false }: { drawer?: boolean }) {
  const { userProfile, mockDevicesList, xiaomiSync, hasHiddenXiaomi, xiaomiReimporting,
    reimportXiaomiDevices, pushRoute, requestMiKeyImport } = useAppCtx();
  const loggedIn = !!userProfile.nickname;
  const empty = !mockDevicesList.some(d => d.brand !== "vivo");
  const expired = loggedIn && xiaomiSync === "expired";
  const loading = xiaomiReimporting || (loggedIn && xiaomiSync === "loading");
  const login = () => pushRoute("login", drawer);
  const actions = (
    <div className="flex flex-col gap-2 text-center">
      {loggedIn && empty && (
        <div aria-live="polite" className="pb-2">
          <p className="pf-title">{loading ? "正在获取小米设备…" : expired ? "请重新登录小米账号"
            : xiaomiSync === "error" ? "设备同步失败" : hasHiddenXiaomi ? "小米设备已从列表移除" : "未找到小米设备"}</p>
          {!loading && <p className="pf-note mt-2 [overflow-wrap:anywhere]">
            {expired ? "登录已失效，请重新登录小米账号同步设备。"
              : xiaomiSync === "error" ? "请检查网络后重试，再重新同步设备。"
              : hasHiddenXiaomi ? "重新获取可恢复已移除的设备。"
              : <>请确认「{userProfile.nickname}」是小米运动健康中绑定设备的账号。若账号无误，请先在小米运动健康中同步设备，再重新获取。</>}
          </p>}
        </div>
      )}
      {loggedIn && !expired ? (
        <PfButton fullWidth disabled={loading} onClick={() => void reimportXiaomiDevices()}>
          {loading ? "获取中…" : empty ? "重新获取设备" : "从小米账号同步"}
        </PfButton>
      ) : <PfButton fullWidth onClick={login}>{expired ? "重新登录小米账号" : "登录小米账号"}</PfButton>}
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-0.5">
        <button
          type="button"
          onClick={() => requestMiKeyImport(drawer)}
          className="pf-press inline-flex min-h-10 items-center justify-center px-2 pf-fs-13 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-i-75)] active:opacity-60 cursor-pointer"
        >
          导入手环 Key
        </button>
        {loggedIn && !expired && <PfTextButton onClick={login}>切换小米账号</PfTextButton>}
      </div>
    </div>
  );
  if (empty && loggedIn) return actions;
  return (
    <details className="text-center">
      <summary className="min-h-11 flex items-center justify-center cursor-pointer pf-fs-15 font-medium text-[var(--pf-xiaomi-ink)]">
        ＋ 添加小米设备
      </summary>
      {actions}
    </details>
  );
}
