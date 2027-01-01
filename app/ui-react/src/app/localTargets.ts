// 与服务端公开机型表逐项对应，系统版本始终按原字符串比较。
const models = new Map([
  ["xmb9", "xiaomi-band-9"], ["xmb9nfc", "xiaomi-band-9"],
  ["xmb9p", "xiaomi-band-9-pro"],
  ["xmb10", "xiaomi-band-10"], ["xmb10nfc", "xiaomi-band-10-nfc"],
  ["xmb10p", "xiaomi-band-10-pro"],
  ["xmb11", "xiaomi-band-11"], ["xmb11nfc", "xiaomi-band-11-nfc"],
  ["xmrw5", "redmi-watch-5"], ["xmrw5xring", "redmi-watch-5-xring"],
  ["xmrw6", "redmi-watch-6"],
]);

function parseTarget(value: string) {
  const split = value.lastIndexOf("-");
  const version = value.slice(split + 1);
  if (split < 1 || value.trim() !== value || version.length > 32 || !/^\d{1,8}(?:\.\d{1,8}){1,4}$/.test(version)) return;
  return { model: value.slice(0, split), version };
}

export function checkLocalTargets(module: boolean, targets: string[], device: {
  deviceCode: string; deviceLabel: string; firmwareVersion: string; targetId?: string | null;
}) {
  if (!targets.length) return module
    ? { error: "模块缺少必要的设备信息，请向作者获取完整版本" }
    : { notice: "作者未注明适用的设备和系统版本，导入后可能无法正常显示。" };
  const model = models.get(device.deviceCode);
  const generic = device.deviceCode === "xmb10nfc" || device.deviceCode === "xmb11nfc"
    ? model?.slice(0, -4) : undefined;
  const matches = (candidate: string) => candidate === model || candidate === generic;
  let current = model && device.firmwareVersion ? parseTarget(model + "-" + device.firmwareVersion) : undefined;
  // 升级固件后，设备快照可能仍是上次连接的版本。
  if (!current && device.targetId) {
    const cached = parseTarget(device.targetId);
    if (cached && (!model || matches(cached.model)) &&
        (!device.firmwareVersion || cached.version === device.firmwareVersion)) current = cached;
  }
  if (!current) return { error: "无法核对设备和系统版本，请重新连接设备并重新选择文件" };
  const versions = new Set<string>();
  for (const target of targets) {
    const parsed = parseTarget(target);
    if (parsed && (model ? matches(parsed.model) : parsed.model === current.model)) versions.add(parsed.version);
  }
  if (!versions.size) return { error: "这个文件不支持你的" + device.deviceLabel };
  if (!versions.has(current.version)) return {
    error: "当前系统版本是 " + current.version + "，这个文件仅支持 " + [...versions].join("、"),
  };
  return { notice: "已核对支持当前设备和系统版本", version: current.version };
}

export function moduleName(name: string, id?: string | null) {
  return id === "corona" && name === "corona" ? "Corona" : name;
}
