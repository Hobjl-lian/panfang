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
