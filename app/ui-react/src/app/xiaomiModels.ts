/** 设备显示、已购资源与插件共用。相同的屏幕规格不代表相同的设备。 */
export const DEVICE_CODE_LABELS: Record<string, string> = {
  xmb9: "小米手环 9",
  xmb9p: "小米手环 9 Pro",
  xmb10: "小米手环 10",
  xmb10nfc: "小米手环 10",
  xmb10p: "小米手环 10 Pro",
  xmb11: "小米手环 11",
  xmb11nfc: "小米手环 11",
  xmrw5: "红米手表 5",
  xmrw5xring: "红米手表 5 eSIM",
  xmrw6: "红米手表 6",
  xmws3: "Xiaomi Watch S3",
  xmws4: "Xiaomi Watch S4 47mm",
  xmws441: "Xiaomi Watch S4 41mm",
  xmws4xring: "Xiaomi Watch S4 15 周年纪念版",
  xmws4sport: "Xiaomi Watch S4 Sport",
  xmws5: "小米 Watch S5 46mm",
  xmws541: "小米 Watch S5 41mm",
  xmw5: "小米 Watch 5",
};

const hardware: Record<string, string> = {
  n66: "xmb9", n66nfc: "xmb9", m2345b1: "xmb9", m2346b1: "xmb9",
  n67: "xmb9p", n67nfc: "xmb9p", m2401b1: "xmb9p", m2402b1: "xmb9p",
  o66: "xmb10", m2457b1: "xmb10", m2458b1: "xmb10", m2459b1: "xmb10",
  o66nfc: "xmb10nfc", m2456b1: "xmb10nfc",
  p67: "xmb10p", p67nfc: "xmb10p", m2551b1: "xmb10p", m2552b1: "xmb10p", m2553b1: "xmb10p",
  q66: "xmb11", m2616b1: "xmb11", m2618b1: "xmb11", m2619b1: "xmb11",
  q66nfc: "xmb11nfc", m2617b1: "xmb11nfc",
  o65: "xmrw5", m2427w1: "xmrw5",
  o65m: "xmrw5xring", m2428w1: "xmrw5xring",
  p65: "xmrw6", m2445w1: "xmrw6", m2523w1: "xmrw6", m2560w1: "xmrw6",
  n62: "xmws3", m2313w1: "xmws3", m2311w1: "xmws3", m2323w1: "xmws3",
  n62s: "xmws4sport", m2312w1: "xmws4sport",
  o62: "xmws4", m2425w1: "xmws4", m2424w1: "xmws4",
  o62m: "xmws4xring", m2426w1: "xmws4xring",
  o63: "xmws441", m2502w1: "xmws441",
  p62: "xmws5", m2530w1: "xmws5", m2517w1: "xmws5",
  q63: "xmws541", m2606w1: "xmws541", m2607w1: "xmws541",
  o61: "xmw5", m2501w1: "xmw5", m2505w1: "xmw5",
};

const names: Record<string, string> = {
  xmb9nfc: "xmb9", xmb9tc: "xmb9", xmb9pnfc: "xmb9p", xmb9ptc: "xmb9p",
  xmb10tc: "xmb10", xmb10pnfc: "xmb10p", xmb10ptc: "xmb10p", xmb11tc: "xmb11", xms5: "xmws5",
  band9: "xmb9", band9nfc: "xmb9", band9pro: "xmb9p",
  band10: "xmb10", band10nfc: "xmb10nfc", band10pro: "xmb10p",
  band11: "xmb11", band11nfc: "xmb11nfc",
  redmiwatch5: "xmrw5", redmiwatch5esim: "xmrw5xring", redmiwatch6: "xmrw6",
  watchs3: "xmws3", watchs3esim: "xmws3",
  watchs4: "xmws4", watchs447mm: "xmws4", watchs4esim: "xmws4",
  watchs441mm: "xmws441", watchs4sport: "xmws4sport",
  watchs415周年: "xmws4xring", watchs415thanniversaryedition: "xmws4xring",
  watchs4esim15thanniversaryedition: "xmws4xring",
  watchs415周年纪念: "xmws4xring", watchs4esim15周年纪念: "xmws4xring", watchs4玄戒: "xmws4xring",
  watchs5: "xmws5", watchs546mm: "xmws5", watchs5esim: "xmws5",
  watchs541mm: "xmws541", watchs5透明: "xmws541", watchs541mm透明: "xmws541",
  watch5: "xmw5", watch5esim: "xmw5",
};

function hardwareKey(raw: string) {
  // 只去掉已知地区、渠道、材质后缀，保留影响兼容性的版本。
  const key = raw.trim().toLowerCase().replace(/^(?:miwear|mijia|lchz)\.watch\./, "");
  if (!/^[a-z]\d\d[a-z0-9]*$/.test(key)) return key;
  return key.replace(/(?:cn|gl|tc|in|lj|u|ys|lte)+$/, "").replace(/^(o63|n62s|o61)w$/, "$1");
}

export function modelCode(model: string): string {
  const key = hardwareKey(model);
  if (Object.prototype.hasOwnProperty.call(hardware, key)) return hardware[key];
  const name = key.replace(/[\s_-]+/g, "").replace(/[（(]\d+[)）]$/, "").replace(/版$/, "")
    .replace(/^(?:小米|xiaomi)?(?:智能手环|手环|smartband|band)/, "band")
    .replace(/^(?:小米|xiaomi|mi)(?:手表|watch)/, "watch")
    .replace(/^红米手表/, "redmiwatch");
  return Object.prototype.hasOwnProperty.call(names, name) ? names[name] : key;
}

const faceBases: Record<string, string> = {
  xmws441: "xmws4", xmws4sport: "xmws4", xmws4xring: "xmws4",
  xmb10nfc: "xmb10", xmb11nfc: "xmb11",
};

export function watchfaceBaseCode(code: string): string | null {
  return Object.prototype.hasOwnProperty.call(faceBases, code) ? faceBases[code] : null;
}

export function smallRoundCanvas(code: string | null) {
  return code === "xmws3" || code === "xmws4" || code === "xmws541" ||
    (!!code && watchfaceBaseCode(code) === "xmws4");
}

export function xiaomiCodeFromSources(
  live: (string | null | undefined)[],
  saved?: string | null,
  hardwareOnly = false,
): string | null {
  const values = live.filter((s): s is string => !!s?.trim());
  const tokens = values.map(hardwareKey);
  const keys = tokens.filter(key => Object.prototype.hasOwnProperty.call(hardware, key));
  if (hardwareOnly && tokens.some(key => /^[a-z]\d\d[a-z0-9]*$/.test(key) && !keys.includes(key))) return null;
  if (keys.length) {
    // 部分手环同时上报系列代号和完整 NFC 代号。两份明确的硬件信息矛盾时不猜型号。
    const specific = keys.filter(key => key !== "o66" && key !== "q66");
    const series = hardware[keys[0]];
    const code = specific.length ? hardware[specific[0]] :
      !hardwareOnly && tokens.includes(series + "nfc") ? series + "nfc" : series;
    return keys.every(key => hardware[key] === code ||
      ((key === "o66" || key === "q66") && hardware[key] + "nfc" === code)) ? code : null;
  }
  if (hardwareOnly) return null;
  if (saved && Object.prototype.hasOwnProperty.call(hardware, hardwareKey(saved))) return modelCode(saved);
  const codes = [...values, saved ?? ""].map(modelCode).filter(code => Object.prototype.hasOwnProperty.call(DEVICE_CODE_LABELS, code));
  return codes.find(code => watchfaceBaseCode(code) || code === "xmws541" || code === "xmrw5xring") ?? codes[0] ?? null;
}
