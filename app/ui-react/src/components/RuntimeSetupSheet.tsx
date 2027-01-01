import { ArrowClockwise, DownloadSimple } from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { neededComponent, runtimeMessages } from "../app/runtimeSetup";
import { PfButton } from "./Button";
import { BottomSheet, SheetHeader } from "./ModalSheet";

export function RuntimeSetupSheet() {
  const { runtimeSetup: setup, runtimeOffer: offer, resumeRuntime, installRuntime, closeRuntimeSetup, retryRuntimeOffer } = useAppCtx();
  const component = setup && !setup.installed && neededComponent(setup.reason);
  const componentName = component === "canopus" ? "Canopus 管理器" : "Corona 主题引擎";
  const updating = setup?.reason === "canopus_version_low" || setup?.reason === "corona_version_low";
  const insufficient = component && offer?.state === "version_insufficient";
  const message = setup?.installed === "canopus" ? "管理器已安装。请在 Canopus 表盘点 Run 激活。"
    : setup?.installed === "reboot" ? "主题引擎已安装。重启手环后，在 Canopus 表盘点 Run 重新激活。"
    : setup?.installed === "corona" ? "主题引擎已安装。请在手环启用后继续。"
    : setup && runtimeMessages[setup.reason];
  const activateFirst = !setup?.installed && (setup?.reason === "canopus_missing_or_inactive" || setup?.reason === "canopus_activation_required");
  const resume = updating ? (setup?.installed ? "继续" : "重检") : setup?.installed === "corona" ? "继续安装原作品"
    : setup?.installed ? "我已激活，继续安装原作品"
    : activateFirst ? "我已激活，重新检测"
    : setup?.reason === "corona_inactive" ? "我已启用，重新检测"
    : "重新检测并继续";

  return <BottomSheet plainMask open={!!setup} onClose={closeRuntimeSetup} zIndexClass="z-[110]" cardClassName="p-5">
    {setup && <>
      <SheetHeader onClose={closeRuntimeSetup}>准备运行环境</SheetHeader>
      <p className="pf-note mt-2 text-center [overflow-wrap:anywhere]">待安装「{setup.name}」</p>
      <p className="mt-4 pf-fs-15 leading-relaxed text-center text-balance">{insufficient ? "当前机型暂无满足要求的官方版本" : message}</p>
      {component && !insufficient && <div role="status" className="mt-3 text-center text-balance rounded-2xl bg-[var(--pf-bg-5)] px-4 py-3 pf-fs-14 leading-relaxed [overflow-wrap:anywhere]">
        {!offer ? "正在查询适配的" + componentName + "…"
          : offer.state === "ready" ? <div className="flex flex-col items-center gap-y-1">
              <span className="font-medium">{offer.face.name}</span>
              <span className="text-[var(--pf-muted)]">{offer.face.officialComponent?.version}</span>
            </div>
          : offer.state === "failed" ? "官方组件查询失败，请稍后重试。"
          : offer.state === "hardware" ? "设备型号未确认，暂时无法安装。"
          : "当前设备和系统暂不支持" + componentName + "。"}
      </div>}
      <div className="mt-5 grid gap-2">
        {activateFirst && <PfButton onClick={resumeRuntime}>{resume}</PfButton>}
        {component && offer?.state === "ready" && <PfButton variant={activateFirst ? "secondary" : "primary"}
          onClick={installRuntime} aria-description={(updating ? "更新" : "安装") + componentName}>
          <DownloadSimple aria-hidden="true" />{updating ? "更新" : activateFirst ? "未安装？立即安装运行环境" : "立即安装运行环境"}
        </PfButton>}
        {component && offer?.state === "failed" && <PfButton variant={activateFirst ? "secondary" : "primary"} onClick={retryRuntimeOffer}>
          <ArrowClockwise aria-hidden="true" />{updating ? "重试" : "重新查询"}
        </PfButton>}
        {insufficient && !activateFirst && <PfButton onClick={closeRuntimeSetup}>关闭</PfButton>}
        {!insufficient && !activateFirst && <PfButton variant={component && (offer?.state === "ready" || offer?.state === "failed") ? "secondary" : "primary"}
          onClick={resumeRuntime}>{resume}</PfButton>}
      </div>
    </>}
  </BottomSheet>;
}
