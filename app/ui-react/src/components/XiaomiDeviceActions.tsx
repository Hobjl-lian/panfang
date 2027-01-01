import React from "react";
import { useAppCtx } from "../app/AppContext";
import { EmptyState, LoadingState } from "./PageElements";
import { PfButton, PfTextButton } from "./Button";

export function XiaomiDeviceEmpty() {
  const { userProfile, xiaomiSync, hasHiddenXiaomi, miAction } = useAppCtx();
  const [title, hint] = miAction.loading ? ["正在获取小米设备…"]
    : !userProfile.nickname ? ["暂无小米设备", "登录小米账号同步设备，或导入手环 Key。"]
    : xiaomiSync === "expired" ? ["登录已失效", "请重新登录小米账号同步设备。"]
    : xiaomiSync === "error" ? ["设备同步失败", "请检查网络后重新同步设备。"]
    : hasHiddenXiaomi ? ["小米设备已从列表移除", "重新获取可恢复已移除的设备。"]
    : ["未找到小米设备", "请确认登录的是绑定设备的小米账号，在小米运动健康中同步后再试。"];
  return miAction.loading ? <LoadingState label={title} /> : <EmptyState title={title} note={hint} />;
}

export function XiaomiDeviceActions({ drawer = false }: { drawer?: boolean }) {
  const { miAction, reimportXiaomiDevices, pushRoute, requestMiKeyImport } = useAppCtx();
  const login = () => pushRoute("login", drawer);
  return (
    <div className="flex flex-col gap-1">
      <PfButton fullWidth disabled={miAction.loading}
        onClick={miAction.login ? login : () => void reimportXiaomiDevices()}>
        {miAction.label}
      </PfButton>
      <div className="flex flex-wrap items-center justify-center gap-x-3">
        <PfTextButton disabled={miAction.loading} onClick={() => requestMiKeyImport(drawer)}>导入手环 Key</PfTextButton>
        {!miAction.login && <PfTextButton disabled={miAction.loading} onClick={login}>切换小米账号</PfTextButton>}
      </div>
    </div>
  );
}
