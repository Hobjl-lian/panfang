/** 缓存也要重新校验。仅接受与安卓更新检查相同的夸克分享地址。 */
export function verifiedQuarkLink(input: unknown): string | undefined {
  return typeof input === "string" && /^https:\/\/pan\.quark\.cn\/s\/[A-Za-z0-9]+\/?$/.test(input)
    ? input
    : undefined;
}

export function deferUpdatePrompt(agreementOpen: boolean, installPhase: string, pluginPhase?: string) {
  const busy = (phase?: string) => phase === "installing" || phase === "error";
  return agreementOpen || busy(installPhase) || busy(pluginPhase);
}

export interface PendingUpdateCheck {
  manual: boolean;
  refresh: boolean;
  done: Promise<void>;
}

/** 手动重试要等正在进行的查询结束。资源请求遇到强更时，旧查询结束后再复查一次。 */
export function shareUpdateCheck(
  active: { current: PendingUpdateCheck | null },
  mode: "startup" | "manual" | "required",
  perform: (check: { manual: boolean }) => Promise<void>,
): Promise<void> {
  if (active.current) {
    if (mode === "manual") active.current.manual = true;
    if (mode === "required") active.current.refresh = true;
    return active.current.done;
  }
  const check: PendingUpdateCheck = {
    manual: mode === "manual",
    refresh: false,
    done: Promise.resolve().then(() => perform(check)).finally(() => {
      active.current = null;
      if (check.refresh) return shareUpdateCheck(active, "startup", perform);
    }),
  };
  active.current = check;
  return check.done;
}
