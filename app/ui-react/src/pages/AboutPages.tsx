import React from "react";
import developerAvatar from "../assets/developer-avatar.png";
import appIcon from "../assets/app-icon.png";
import { Lightning, CaretRight, ArrowSquareOut, ShieldCheck, FileText, Scroll, Code, ArrowClockwise } from "@phosphor-icons/react";
import { DIAG_SUPPORT_CARD, DIAG_SUPPORT_ROW, DIAG_SUPPORT_ICON, DIAG_SUPPORT_TITLE, DIAG_SUPPORT_TRAILING, LEGAL_BASE, APP_BEIAN_NO, BEIAN_URL } from "../app/constants";
import { useAppCtx } from "../app/AppContext";

export function AboutPages() {
  const {
    currentStep,
    aboutScroll,
    appUpdateKnown,
    runAppUpdateCheck,
    pushRoute,
    goBackOr,
    appVersion,
    openLink,
    diagSupportActions,
  } = useAppCtx();

  return (
    <>
          {/* 8. 关于应用主页（一级页面，简约清晰） */}
          {currentStep === "about_app" && (
            <div ref={aboutScroll.ref} onScroll={aboutScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 pb-4 select-none subpage-top">
              <div>
                {/* 顶部返回导航 */}

                {/* 应用主视觉：图标 + 盘坊 + v0.1.0 */}
                <div className="flex flex-col items-center text-center pt-3 pb-4">
                  {/* 参考参考图风格重新设计的应用图标：清透蓝青双色微光背景 + 悬浮白透毛玻璃表盘 + 立体卷角折纸与核心刻度 */}
                  {/* 应用图标：与桌面图标同一套手绘设计稿（Figma 节点 21:77 导出，白底 + 内容 62%） */}
                  <div className="w-24 h-24 rounded-[24px] overflow-hidden relative mb-4 select-none shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
                    <img src={appIcon} alt="盘坊" className="w-full h-full object-cover" />
                  </div>
                  <h2 className="pf-fs-24 font-bold text-[var(--pf-ink)] tracking-tight">
                    盘坊
                  </h2>
                </div>

                <div className="mb-4">{diagSupportActions}</div>

                {/* 功能与详情列表组（包含关于开发者与开源许可） */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)]">
                  {/* 一级入口：检查更新（App 自更新通道；发现新版本时副标题变蓝） */}
                  <button
                    type="button"
                    onClick={() => void runAppUpdateCheck("manual")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)] flex items-center justify-center">
                        <ArrowClockwise className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          检查更新
                        </h4>
                        <p
                          className={`pf-fs-13 font-normal mt-0.5 ${
                            appUpdateKnown ? "text-[var(--pf-primary)]" : "text-[var(--pf-i-40)]"
                          }`}
                        >
                          {appUpdateKnown
                            ? `有新版本 v${appUpdateKnown}`
                            : `当前版本 v${appVersion ?? "0.4.43"}`}
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 二级入口：关于开发者 */}
                  <button
                    type="button"
                    onClick={() => pushRoute("about/developer")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <img
                        src={developerAvatar}
                        alt="Hobjl"
                        className="w-9 h-9 shrink-0 rounded-full object-cover ring-2 ring-[var(--pf-primary-15)] shadow-sm"
                      />
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          关于开发者
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          Hobjl，小米官方表盘设计师
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 二级入口：开源许可与致谢 */}
                  <button
                    type="button"
                    onClick={() => pushRoute("about/licenses")}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <FileText className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          开源许可与致谢
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          AGPL-3.0 协议及 AstroBox-NG 致谢
                        </p>
                      </div>
                    </div>
                    <CaretRight className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 外部链接：隐私政策（挂在已备案域名上，App 内只做跳转） */}
                  <button
                    type="button"
                    onClick={(e) => {
                      openLink(e, `${LEGAL_BASE}/privacy`);
                    }}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <ShieldCheck className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          隐私政策
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          数据怎么处理
                        </p>
                      </div>
                    </div>
                    <ArrowSquareOut className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>

                  {/* 外部链接：用户协议 */}
                  <button
                    type="button"
                    onClick={(e) => {
                      openLink(e, `${LEGAL_BASE}/terms`);
                    }}
                    className="w-full p-4.5 flex items-center justify-between text-left active:bg-[var(--pf-bg-2)] transition-colors cursor-pointer group"
                  >
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-9 h-9 shrink-0 rounded-xl bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-70)]">
                        <Scroll className="w-5 h-5 stroke-[2]" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="pf-fs-16 font-semibold text-[var(--pf-ink)] leading-tight">
                          用户协议
                        </h4>
                        <p className="pf-fs-13 font-normal text-[var(--pf-i-40)] mt-0.5">
                          付费与使用规则
                        </p>
                      </div>
                    </div>
                    <ArrowSquareOut className="w-5 h-5 shrink-0 text-[var(--pf-i-25)] stroke-[2] group-hover:text-[var(--pf-i-50)] transition-colors" />
                  </button>
                </div>
              </div>

              {/* 底部极简版权 + 备案号（工信部要求：显著位置标明编号并链接备案管理系统） */}
              <div className="text-center pt-6 pb-2">
                <div className="mb-3">
                  <a
                    href="https://github.com/Hobjl-lian/panfang"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      openLink(e, "https://github.com/Hobjl-lian/panfang");
                    }}
                    className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-25)] hover:text-[var(--pf-primary)] transition-colors group cursor-pointer"
                  >
                    <span className="whitespace-nowrap">本应用以 AGPL-3.0 分发，点击查看源码</span>
                    <ArrowSquareOut className="w-3 h-3 stroke-[2] text-[var(--pf-i-20)] group-hover:text-[var(--pf-primary)]" />
                  </a>
                </div>
                <a
                  href={BEIAN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    openLink(e, BEIAN_URL);
                  }}
                  className="inline-flex items-center gap-1 pf-fs-12 font-medium text-[var(--pf-i-30)] hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
                >
                  <span>{APP_BEIAN_NO}</span>
                  <ArrowSquareOut className="w-3 h-3 stroke-[2]" />
                </a>
                <p className="pf-fs-12 font-normal text-[var(--pf-i-25)] mt-1.5">
                  Designed & Developed by Hobjl
                </p>
              </div>
            </div>
          )}

          {/* 9. 关于开发者界面（二级页：克制、留白的 Apple 极简风格） */}
          {currentStep === "about_developer" && (
            <div className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-7 pb-12 select-none subpage-top">
              {/* 顶部返回导航 */}

              {/* 中间核心留白信息区 */}
              <div className="flex flex-col items-center text-center my-auto px-2">
                {/* 开发者头像 */}
                <div className="mb-6">
                  <img
                    src={developerAvatar}
                    alt="Hobjl"
                    className="w-24 h-24 rounded-full object-cover shadow-[0_1px_3px_rgba(0,0,0,0.02)]"
                  />
                </div>

                {/* 名字 */}
                <h2 className="pf-fs-26 font-bold text-[var(--pf-ink)] tracking-tight">
                  Hobjl
                </h2>

                {/* 身份小标签 */}
                <p className="pf-fs-13 font-medium text-[var(--pf-primary)] mt-1.5">
                  开发者
                </p>

                {/* 简介文案：自然留白，纯净排版 */}
                <p className="pf-fs-13 font-normal text-[var(--pf-i-45)] leading-relaxed mt-6 max-w-[270px]">
                  小米官方表盘设计师，米坛社区认证创作者。无论是否发电，希望你开心。
                </p>
              </div>

              <div className="mt-6 grid w-full gap-4">
                {diagSupportActions}
                <div className={DIAG_SUPPORT_CARD}>
                  <a
                    href="https://afdian.com/a/Hobjl?utm_source=copylink&utm_medium=link"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      openLink(e, "https://afdian.com/a/Hobjl?utm_source=copylink&utm_medium=link");
                    }}
                    className={DIAG_SUPPORT_ROW}
                  >
                    <span className={`${DIAG_SUPPORT_ICON} bg-[var(--pf-bg-5)] text-[var(--pf-i-70)]`}>
                      <Lightning aria-hidden="true" className="size-5" weight="bold" />
                    </span>
                    <span className={DIAG_SUPPORT_TITLE}>前往爱发电</span>
                    <ArrowSquareOut aria-hidden="true" className={DIAG_SUPPORT_TRAILING} weight="bold" />
                  </a>
                </div>
              </div>
            </div>
          )}

          {/* 10. 开源许可与致谢（二级页：长文本可滚动、严格规范排版） */}
          {currentStep === "open_source_licenses" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar px-6 pb-10 subpage-top">
              <div>
                {/* 顶部返回导航 */}

                <div className="space-y-4 mt-3">
                  {/* 致谢项目：AstroBox-NG */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          AstroBox-NG
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-primary)] mt-0.5">
                          AGPL-3.0 + 附加署名条款
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-primary-10)] flex items-center justify-center text-[var(--pf-primary)]">
                        <Code className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 space-y-2.5 pf-fs-13">
                      <div>
                        <span className="text-[var(--pf-i-40)] block pf-fs-12 font-medium">作者</span>
                        <span className="font-medium text-[var(--pf-i-80)]">AstralSight Studios</span>
                      </div>
                      <div>
                        <span className="text-[var(--pf-i-40)] block pf-fs-12 font-medium">仓库地址</span>
                        <a
                          href="https://github.com/AstralSightStudios/AstroBox-NG"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => {
                            openLink(e, "https://github.com/AstralSightStudios/AstroBox-NG");
                          }}
                          className="font-medium text-[var(--pf-primary)] break-all inline-flex items-center gap-1 hover:underline"
                        >
                          <span>https://github.com/AstralSightStudios/AstroBox-NG</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2] shrink-0" />
                        </a>
                      </div>
                      <div className="bg-[var(--pf-page)] rounded-2xl p-3 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed mt-2">
                        遵循其 AGPL-3.0 附加署名条款，特此明确保留原项目仓库地址及作者 AstralSight Studios 署名，由衷感谢开源社区的杰出贡献。
                      </div>
                    </div>
                  </div>

                  {/* 本项目源码许可：GNU AGPL-3.0 */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          GNU AGPL-3.0
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5">
                          GNU Affero General Public License v3.0
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-40)]">
                        <ShieldCheck className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed space-y-2.5">
                      <p>
                        本项目「盘坊」源码遵循 GNU Affero General Public License v3.0 协议分发。
                      </p>
                      <p>
                        任何人均有权自由运行、研究、修改及分发本软件代码。若通过网络向用户提供修改后的版本服务，必须向该网络服务的所有使用者公开对应版本的完整源代码。
                      </p>
                      <div className="pt-1">
                        <a
                          href="https://www.gnu.org/licenses/agpl-3.0.html"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => openLink(e, "https://www.gnu.org/licenses/agpl-3.0.html")}
                          className="inline-flex items-center gap-1 pf-fs-13 font-medium text-[var(--pf-primary)] hover:underline"
                        >
                          <span>阅读 GNU AGPL-3.0 完整条款 (gnu.org)</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2]" />
                        </a>
                      </div>
                    </div>
                  </div>

                  {/* 内嵌字体：思源宋体子集（只用于首屏卡片标题） */}
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3 border-b border-[var(--pf-bd-5)]">
                      <div>
                        <h3 className="pf-fs-17 font-semibold text-[var(--pf-ink)] tracking-tight">
                          Noto Serif SC
                        </h3>
                        <p className="pf-fs-12 font-medium text-[var(--pf-i-40)] mt-0.5">
                          SIL Open Font License 1.1
                        </p>
                      </div>
                      <div className="w-8 h-8 rounded-full bg-[var(--pf-bg-5)] flex items-center justify-center text-[var(--pf-i-40)]">
                        <FileText className="w-4 h-4 stroke-[2]" />
                      </div>
                    </div>

                    <div className="pt-3.5 pf-fs-13 text-[var(--pf-i-45)] leading-relaxed space-y-2.5">
                      <p>
                        首屏卡片标题内嵌的思源宋体子集仅包含标题用字，遵循 SIL Open Font License 1.1 分发，许可全文随源码仓库提供。
                      </p>
                      <div className="pt-1">
                        <a
                          href="https://openfontlicense.org/open-font-license-official-text/"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) =>
                            openLink(e, "https://openfontlicense.org/open-font-license-official-text/")
                          }
                          className="inline-flex items-center gap-1 pf-fs-13 font-medium text-[var(--pf-primary)] hover:underline"
                        >
                          <span>阅读 SIL OFL 1.1 完整条款</span>
                          <ArrowSquareOut className="w-3.5 h-3.5 stroke-[2]" />
                        </a>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div className="pt-6">
                <button
                  type="button"
                  onClick={() => goBackOr("about")}
                  className="w-full h-[44px] rounded-full bg-[var(--pf-bg-5)] hover:bg-[var(--pf-bg-10)] active:scale-[0.98] transition-all text-[var(--pf-i-75)] font-medium pf-fs-16 cursor-pointer flex items-center justify-center tracking-tight"
                >
                  返回关于应用
                </button>
              </div>
            </div>
          )}

    </>
  );
}
