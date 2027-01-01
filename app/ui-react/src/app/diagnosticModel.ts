/** 诊断仅使用型号字段。设备昵称可由用户任意填写，缺失型号时不拿昵称补全。 */
export function diagnosticModel(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const model = value.trim();
  if (!model || model.length > 80) return null;

  // 仅用归一化副本识别全角符号和数字，保留正常型号的原始写法。
  const check = model.normalize("NFKC");
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}@?=]|:\/\//u.test(check)) return null;
  if (/\p{Nd}{11}/u.test(check.replace(/[\s().\p{Pd}]/gu, ""))) return null;
  if (/(?:[a-f\d]{2}[:.-]){5}[a-f\d]{2}|(?:[a-f\d]{4}\.){2}[a-f\d]{4}|(?:^|[^a-f\d])[a-f\d]{12}(?![a-f\d])/i.test(check)) return null;
  return model;
}
