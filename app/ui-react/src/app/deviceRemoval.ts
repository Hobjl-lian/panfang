import type { InstalledDial, InstalledQuickApp } from "./types";

export interface RemovalSession {
  addr: string;
  connection: number;
  view: number;
}

export function sameSession(previous: RemovalSession, current: RemovalSession) {
  return !!previous.addr && previous.addr === current.addr && previous.connection === current.connection &&
    previous.view === current.view;
}

/** 清单重读后按真实设备侧身份逐项核对，编号相同但名称或版本变化也要重新确认。 */
export function sameInstalledApp(app: InstalledQuickApp, list: InstalledQuickApp[] | undefined) {
  const matching = list?.filter(item => item.packageName === app.packageName);
  return !!app.packageName && matching?.length === 1 && matching[0].name === app.name &&
    matching[0].version === app.version && matching[0].versionCode === app.versionCode;
}

export function sameInstalledDial(dial: InstalledDial, list: InstalledDial[] | undefined | false) {
  if (!dial.id || !list || (dial.isCurrent && list.length <= 1)) return false;
  const matching = list.filter(item => item.id === dial.id);
  return matching.length === 1 && matching[0].name === dial.name && matching[0].isCurrent === dial.isCurrent;
}
