import { invoke, listen } from "../tauri.ts";

export type DeviceTarget = { addr: string; connectionGeneration: number };
export type ToolError = {
  code: "disconnected" | "deviceChanged" | "busy" | "unsupported" | "timeout" | "rejected"
    | "lowStorage" | "invalidFile" | "saveFailed" | "loginRequired" | "unknown";
  message: string;
  retryable: boolean;
};
type Capability = { state: string; reason?: string };
export type DeviceToolCapabilities = {
  addr: string;
  brand: string;
  connectionGeneration: number;
  syncTime: Capability;
  language: Capability & { locales: string[] };
  music: Capability & { upload: boolean; playlists: boolean; reorder: boolean; extensions: string[] };
  recordings: Capability;
  deviceLog: Capability;
  watchfaceFont: Capability;
  firmware: Capability;
};
export type ToolKey = "syncTime" | "language" | "music" | "recordings" | "deviceLog";
export type DeviceToolProgress = DeviceTarget & {
  taskId: string;
  kind: "musicUpload" | "recordingExport" | "logExport";
  phase: "preparing" | "waitingDevice" | "transferring" | "verifying" | "readyToSave" | "saving" | "completed" | "failed";
  progress?: number;
  transferredBytes?: number;
  totalBytes?: number;
  error?: ToolError;
};
export type Song = { id: string; name: string; artist?: string };
export type Playlist = { id: number; name: string };
export type MusicSummary = { songCount: number; songlistLimit: number; playlists: Playlist[]; supportFormats: string[] };
export type MusicPage = { songs: Song[]; nextIndex: number | null; hasMore: boolean };
export type Recording = { key: string; name: string; size?: number | null; durationSecs?: number | null; createdAtMs?: number | null; exportable: boolean };
export type DeviceExport = { exportId: string; fileName: string; size: number };
type SaveResult = Omit<DeviceExport, "exportId"> & { status: "saved" | "canceled" };
type Sent = { status: "sent" };
type Removed = { removed: boolean };

export function availableTools(caps: DeviceToolCapabilities | null) {
  const tools: ToolKey[] = ["syncTime", "language", "music", "recordings", "deviceLog"];
  return tools.filter(key => caps?.[key]?.state === "available");
}

export function matchesTask(task: DeviceTarget & { taskId: string }, value: DeviceToolProgress | null) {
  return value && value.taskId === task.taskId && value.addr === task.addr
    && value.connectionGeneration === task.connectionGeneration;
}

const errors: Record<ToolError["code"], string> = {
  disconnected: "设备已断开，请重新连接", deviceChanged: "连接已变化，请重新打开工具",
  busy: "设备正忙，请稍后再试", unsupported: "这台设备暂不支持此操作",
  timeout: "设备未响应，请稍后再试", rejected: "设备未接受请求，请重试",
  lowStorage: "空间不足，请清理后再试", invalidFile: "文件不可用，请重新选择",
  saveFailed: "保存失败，请重新选择保存位置", loginRequired: "请先登录再试",
  unknown: "操作未完成，请稍后再试",
};
export function toolError(error: unknown) {
  const code = (error as Partial<ToolError>)?.code;
  return code && Object.hasOwnProperty.call(errors, code) ? errors[code] : errors.unknown;
}

const languageNames: Record<string, string> = {
  zh_CN: "简体中文", zh_TW: "繁體中文（台灣）", zh_HK: "繁體中文（香港）",
  en_US: "English (US)", en_GB: "English (UK)", ja_JP: "日本語", ko_KR: "한국어",
};
export const languageName = (locale: string) => languageNames[locale.replace("-", "_")] ?? locale;

type Invoke = (command: string, args: Record<string, unknown>) => Promise<unknown>;
export function createDeviceTools(bridge: Invoke | null) {
  function call<T>(command: string, args: Record<string, unknown>): Promise<T> {
    if (!bridge) return Promise.reject({ code: "unsupported" });
    return bridge(command, args) as Promise<T>;
  }
  return {
    capabilities: (addr: string) => call<DeviceToolCapabilities>("device_tool_capabilities", { addr }),
    syncTime: (target: DeviceTarget) => call<Sent>("device_sync_time", { target }),
    language: (target: DeviceTarget, locale: string) => call<Sent>("device_set_language", { target, locale }),
    summary: (target: DeviceTarget) => call<MusicSummary>("device_music_summary", { target }),
    page: (target: DeviceTarget, index: number) => call<MusicPage>("device_music_page", { target, index }),
    upload: (target: DeviceTarget, sourceUri: string, fileName: string, taskId: string) =>
      call<{ song: Song; duplicated: boolean }>("device_music_upload", { target, sourceUri, fileName, taskId }),
    remove: (target: DeviceTarget, songId: string) => call<Removed>("device_music_remove", { target, songId }),
    members: (target: DeviceTarget, playlistId: number) => call<{ songIds: string[] }>("device_playlist_members", { target, playlistId }),
    create: (target: DeviceTarget, name: string) => call<{ playlist: Playlist }>("device_playlist_create", { target, name }),
    rename: (target: DeviceTarget, playlistId: number, name: string) =>
      call<{ playlist: Playlist }>("device_playlist_rename", { target, playlistId, name }),
    delete: (target: DeviceTarget, playlistId: number) => call<Removed>("device_playlist_delete", { target, playlistId }),
    change: (target: DeviceTarget, playlistId: number, action: "add" | "remove", songIds: string[]) =>
      call<{ songIds: string[] }>("device_playlist_change_songs", { target, playlistId, action, songIds }),
    recordings: (target: DeviceTarget) => call<{ items: Recording[] }>("device_recordings_list", { target }),
    recordingExport: (target: DeviceTarget, recordKey: string, taskId: string) =>
      call<DeviceExport>("device_recording_export", { target, recordKey, taskId }),
    logExport: (target: DeviceTarget, taskId: string) => call<DeviceExport>("device_log_export", { target, taskId }),
    save: (exportId: string) => call<SaveResult>("device_export_save", { exportId }),
    status: (taskId: string) => call<DeviceToolProgress | null>("device_tool_task_status", { taskId }),
  };
}
export const deviceTools = createDeviceTools(invoke);
export const listenProgress = (onProgress: (progress: DeviceToolProgress) => void) =>
  listen?.("device-tool-progress", event => onProgress(event.payload));

export function appendPage(previous: Song[], page: MusicPage, index: number) {
  if (page.hasMore && (!page.songs.length || page.nextIndex == null || page.nextIndex <= index))
    throw { code: "unknown" };
  const songs = new Map(previous.map(song => [song.id, song]));
  for (const song of page.songs) songs.set(song.id, song);
  return { songs: [...songs.values()], next: page.hasMore ? page.nextIndex : null };
}

export async function saveExport(file: DeviceExport, tools = deviceTools) {
  const result = await tools.save(file.exportId);
  return result.status === "saved" ? null : file;
}
