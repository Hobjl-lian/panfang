import SettingsRow from "../components/SettingsRow";
import React from "react";
import appIcon from "../assets/app-icon.png";
import developerAvatar from "../assets/developer-avatar.png";
import sixoneLogo from "../assets/sixone-logo.png";
import {
  ArrowSquareOut, ShieldCheck, FileText, Scroll, Code, ArrowClockwise,
  ChatsCircle, CopySimple, EnvelopeSimple,
} from "@phosphor-icons/react";
import { LEGAL_BASE, APP_BEIAN_NO, BEIAN_URL, ECOSYSTEM_PARTNER, SETTINGS_ROW } from "../app/constants";
import { useAppCtx } from "../app/AppContext";

const licenses = [
  { title: "盘坊源码", detail: "GNU AGPL-3.0", icon: Code, href: "https://github.com/Hobjl-lian/panfang" },
  { title: "GNU AGPL-3.0", detail: "查看许可全文", icon: ShieldCheck, href: "https://www.gnu.org/licenses/agpl-3.0.html" },
  {
    title: "AstroBox-NG", detail: "AstralSight Studios · AGPL-3.0 + 附加署名条款", icon: Code,
    href: "https://github.com/AstralSightStudios/AstroBox-NG", showUrl: true,
  },
  {
    title: "AstroBox-NG-Module-PluginSystem", detail: "AstralSight Studios · AGPL-3.0 + 附加署名条款", icon: Code,
    href: "https://github.com/AstralSightStudios/AstroBox-NG-Module-PluginSystem", showUrl: true,
  },
  {
    title: "AstroBox-NG-Module-FrontBridge", detail: "AstralSight Studios · AGPL-3.0 + 附加署名条款", icon: Code,
    href: "https://github.com/AstralSightStudios/AstroBox-NG-Module-FrontBridge", showUrl: true,
  },
  {
    title: "AstroBox-Plugin-WIT", detail: "AstralSight Studios · MIT License", icon: FileText,
    href: "https://github.com/AstralSightStudios/AstroBox-Plugin-WIT", showUrl: true,
  },
  {
    title: "QuickJS-ng (WASI Runtime)", detail: "MIT License", icon: Code,
    href: "https://github.com/quickjs-ng/quickjs", showUrl: true,
  },
  {
    title: "CPython WASI Build", detail: "PSF License", icon: Code,
    href: "https://github.com/brettcannon/cpython-wasi-build", showUrl: true,
  },
  { title: "Noto Serif SC 字体", detail: "SIL OFL 1.1", icon: FileText, href: "https://openfontlicense.org/open-font-license-official-text/" },
];

const contacts = [
  {
    title: "功能交流 QQ 群",
    label: "群号",
    value: "769898824",
    Icon: ChatsCircle,
    tone: "bg-[var(--pf-primary-10)] text-[var(--pf-primary)]",
  },
  {
    title: "Bug 反馈邮箱",
    label: "邮箱地址",
    value: "Hobjl-lian@qq.com",
    Icon: EnvelopeSimple,
    tone: "bg-[var(--pf-amber-10)] text-[var(--pf-amber)]",
  },
];

function FeedbackContacts() {
  const { showToast } = useAppCtx();
  const [manualCopy, setManualCopy] = React.useState<string | null>(null);

  async function copyContact({ value, label }: (typeof contacts)[number]) {
    try {
      await navigator.clipboard.writeText(value);
      setManualCopy(null);
      showToast(`${label}已复制`);
    } catch {
      setManualCopy(value);
      showToast(`请长按${label}手动复制`, "info");
    }
  }

  return (
    <section aria-label="反馈与交流" className="mt-4 rounded-3xl overflow-hidden bg-[var(--pf-card)] pf-card-border divide-y divide-[var(--pf-bd-5)]">
      {contacts.map(contact => {
        const { title, label, value, Icon, tone } = contact;
        return (
          <div key={label} className={`relative ${SETTINGS_ROW} py-3.5`}>
            <span className={`grid size-9 place-items-center rounded-xl ${tone}`}>
              <Icon aria-hidden="true" size={22} weight="duotone" />
            </span>
            <div className="min-w-0">
              <h3 className="pf-fs-16 font-semibold leading-tight text-[var(--pf-ink)]">{title}</h3>
              {/* 剪贴板不可用时，让这段文字越过整行按钮，支持长按选中。 */}
              <p className={`mt-0.5 pf-fs-14 leading-normal tabular-nums text-[var(--pf-muted)] [overflow-wrap:anywhere] ${
                manualCopy === value ? "relative z-10 select-text cursor-text" : ""
              }`}>
                {value}
              </p>
            </div>
            <button
              type="button"
              aria-label={`复制${label} ${value}`}
              onClick={() => void copyContact(contact)}
              className="absolute inset-0 flex items-center justify-end pf-gutter text-[var(--pf-primary)] cursor-pointer"
            >
              <CopySimple aria-hidden="true" size={20} />
            </button>
          </div>
        );
      })}
    </section>
  );
}

export function AboutPages() {
  const {
    currentStep,
    aboutScroll, statsOptIn, chooseStats,
    appUpdateKnown,
    runAppUpdateCheck,
    pushRoute,
    appVersion,
    openLink,
    diagSupportActions,
  } = useAppCtx();

  return (
    <>
          {/* 8. 关于应用主页（一级页面，简约清晰） */}
          {currentStep === "about_app" && (
            <div ref={aboutScroll.ref} onScroll={aboutScroll.onScroll} data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar pf-gutter pb-4 select-none subpage-top">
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
                  {ECOSYSTEM_PARTNER.enabled && (
                    <div className="mt-3 inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[var(--pf-card)] pf-card-border shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                      <img
                        src={sixoneLogo}
                        alt={ECOSYSTEM_PARTNER.name}
                        className="h-[18px] w-auto object-contain pf-partner-logo"
                      />
                      <span aria-hidden="true" className="w-px h-3 bg-[var(--pf-bd-10)]" />
                      <span className="pf-fs-12 font-medium text-[var(--pf-i-65)] tracking-tight leading-none">
                        {ECOSYSTEM_PARTNER.badge}
                      </span>
                    </div>
                  )}
                </div>

                <div className="mb-4">{diagSupportActions}</div>

                {/* 功能与详情列表组 */}
                <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.02)] divide-y divide-[var(--pf-bd-5)]">
                  <SettingsRow icon={<ArrowClockwise size={20} />} title="检查更新"
                    highlighted={!!appUpdateKnown}
                    detail={appUpdateKnown ? `有新版本 v${appUpdateKnown}` : `当前版本 v${appVersion ?? "0.6.1"}`}
                    onClick={() => void runAppUpdateCheck("manual")} />
                  <SettingsRow avatar icon={<img src={developerAvatar} alt="" className="size-9 object-cover" />}
                    title="关于开发者" detail="Hobjl，独立设计与开发" onClick={() => pushRoute("about/developer")} />
                  <SettingsRow icon={<FileText size={20} />} title="开源许可与致谢"
                    detail="AGPL-3.0 与 AstroBox-NG" onClick={() => pushRoute("about/licenses")} />
                  <SettingsRow icon={<ShieldCheck size={20}/>} title="分享使用统计"
                    detail={statsOptIn ? "已开启 · 点击关闭" : "已关闭 · 点击开启"} onClick={()=>chooseStats(!statsOptIn)}/>
                  <SettingsRow external icon={<ShieldCheck size={20} />} title="隐私政策"
                    detail="数据怎么处理" onClick={e => openLink(e, `${LEGAL_BASE}/privacy`)} />
                  <SettingsRow external icon={<Scroll size={20} />} title="用户协议"
                    detail="付费与使用规则" onClick={e => openLink(e, `${LEGAL_BASE}/terms`)} />
                </div>

                <FeedbackContacts />
              </div>

              <div className="text-center pt-6 pb-2">
                <a
                  href={BEIAN_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    openLink(e, BEIAN_URL);
                  }}
                  className="inline-flex min-h-11 items-center gap-1 pf-fs-12 font-medium text-[var(--pf-muted)] hover:text-[var(--pf-primary)] transition-colors cursor-pointer"
                >
                  {APP_BEIAN_NO}
                </a>
              </div>
            </div>
          )}

          {/* 9. 关于开发者界面（二级页：留白克制，清晰呈现开发者主权与生态阵营关系） */}
          {currentStep === "about_developer" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 flex flex-col justify-between overflow-y-auto no-scrollbar pf-gutter pb-8 select-none subpage-top">
              <div className="flex flex-col items-center text-center pt-6 pb-6">
                <div className="mb-5">
                  <img
                    src={developerAvatar}
                    alt="Hobjl"
                    className="w-24 h-24 rounded-full object-cover shadow-[0_8px_24px_rgba(0,0,0,0.10)] ring-1 ring-[var(--pf-bd-10)]"
                  />
                </div>

                <h2 className="pf-fs-26 font-bold text-[var(--pf-ink)] tracking-tight">
                  Hobjl
                </h2>

                <span className="mt-2 inline-flex items-center px-3 py-1 rounded-full bg-[var(--pf-primary-10)] text-[var(--pf-primary)] pf-fs-12 font-medium leading-none">
                  独立开发者
                </span>

                <p className="pf-fs-13 font-normal text-[var(--pf-muted)] leading-relaxed mt-5 max-w-[280px]">
                  盘坊由 Hobjl 独立设计与开发，负责核心功能研发、设备适配与长期技术支持。
                </p>
              </div>

              <div className="space-y-4">
                {ECOSYSTEM_PARTNER.enabled && (
                  <div className="bg-[var(--pf-card)] pf-card-border rounded-3xl p-5 shadow-[0_1px_3px_rgba(0,0,0,0.02)]">
                    <div className="flex items-center justify-between pb-3.5 border-b border-[var(--pf-bd-5)]">
                      <img
                        src={sixoneLogo}
                        alt={ECOSYSTEM_PARTNER.name}
                        className="h-8 w-auto object-contain pf-partner-logo"
                      />
                      <span className="px-2.5 py-1 rounded-full bg-[var(--pf-bg-5)] text-[var(--pf-muted)] pf-fs-12 font-medium leading-none">
                        {ECOSYSTEM_PARTNER.roleLabel}
                      </span>
                    </div>
                    <div className="pt-3.5">
                      <h3 className="pf-fs-16 font-semibold text-[var(--pf-ink)] tracking-tight">
                        {ECOSYSTEM_PARTNER.badge}
                      </h3>
                      <p className="pf-fs-13 font-normal text-[var(--pf-muted)] leading-relaxed mt-1.5">
                        {ECOSYSTEM_PARTNER.summary}
                      </p>
                    </div>
                  </div>
                )}

                {diagSupportActions}
              </div>
            </div>
          )}

          {currentStep === "open_source_licenses" && (
            <div data-rb="y" data-rb-always="1" className="flex-1 overflow-y-auto no-scrollbar pf-gutter pb-10 subpage-top">
              <div className="mt-3 bg-[var(--pf-card)] pf-card-border rounded-3xl overflow-hidden divide-y divide-[var(--pf-bd-5)]">
                {licenses.map(({ title, detail, icon: Icon, href, showUrl }) => (
                  <a key={href} href={href} target="_blank" rel="noopener noreferrer"
                    onClick={e => openLink(e, href)} className={`${SETTINGS_ROW} py-3.5`}>
                    <Icon aria-hidden="true" className="size-9 p-2 rounded-xl bg-[var(--pf-primary-10)] text-[var(--pf-primary)]" />
                    <span className="min-w-0">
                      <span className="block pf-fs-16 font-semibold text-[var(--pf-ink)]">{title}</span>
                      <span className="block pf-fs-13 text-[var(--pf-muted)]">{detail}</span>
                      {showUrl && <span className="block pf-fs-12 break-all text-[var(--pf-primary)]">{href}</span>}
                    </span>
                    <ArrowSquareOut aria-hidden="true" className="size-5 text-[var(--pf-i-50)]" />
                  </a>
                ))}
              </div>
            </div>
          )}
    </>
  );
}
