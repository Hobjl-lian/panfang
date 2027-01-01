import assert from "node:assert/strict";
import { test } from "node:test";
import { createNavigationHistory } from "./navigationHistory.ts";
import { availableTools, appendPage, createDeviceTools, languageName, matchesTask, saveExport, toolError } from "./deviceTools.ts";

const target = { addr: "watch", connectionGeneration: 2 };

test("只显示已确认可用的工具，未知能力及占位功能不展示", () => {
  const available = { state: "available" };
  assert.deepEqual(availableTools(null), []);
  assert.deepEqual(availableTools({ syncTime: available, language: available, music: { state: "unsupported" },
    deviceLog: true, recordings: { state: "unverified" }, firmware: available, watchfaceFont: available }), ["syncTime", "language"]);
  assert.equal(languageName("zh_CN"), "简体中文");
  assert.equal(languageName("ja_JP"), "日本語");
  assert.equal(languageName("ko_KR"), "한국어");
});

test("校时和语言请求锁定原连接，设备错误不回显内部信息", async () => {
  const calls = [];
  const tools = createDeviceTools(async (cmd, args) => { calls.push([cmd, args]); return { status: "sent" }; });
  await tools.capabilities(target.addr);
  await tools.syncTime(target);
  await tools.language(target, "zh_TW");
  assert.deepEqual(calls, [["device_tool_capabilities", { addr: "watch" }], ["device_sync_time", { target }],
    ["device_set_language", { target, locale: "zh_TW" }]]);
  assert.equal(toolError({ code: "busy" }), "设备正忙，请稍后再试");
  for (const code of ["disconnected", "timeout", "rejected"]) assert.match(toolError({ code }), /^设备/);
  assert.doesNotMatch(toolError({ code: "unknown", message: "raw" }), /raw/);
});

test("歌曲分页去重、终止重复游标，歌单与录音使用设备下发的编号", async () => {
  const song = { id: "0102", name: "暮色" };
  assert.deepEqual(appendPage([song], { songs: [song], nextIndex: 0, hasMore: false }, 1), { songs: [song], next: null });
  assert.throws(() => appendPage([], { songs: [song], nextIndex: 1, hasMore: true }, 1));
  const calls = [];
  const tools = createDeviceTools(async (cmd, args) => {
    calls.push([cmd, args]);
    if (cmd === "device_recordings_list") return { items: [{ key: "opaque", name: "晨间录音", exportable: true }] };
    if (cmd === "device_music_upload") return { duplicated: true, song };
    if (cmd === "device_playlist_members") return { songIds: [song.id] };
    return {};
  });
  const uploaded = await tools.upload(target, "content://music", "a.mp3", "u");
  assert.equal(uploaded.duplicated, true);
  const { songIds } = await tools.members(target, 9);
  await tools.change(target, 9, "remove", songIds);
  const { items } = await tools.recordings(target);
  await tools.recordingExport(target, items[0].key, "r");
  assert.deepEqual(calls[2], ["device_playlist_change_songs", { target, playlistId: 9, action: "remove", songIds: ["0102"] }]);
  assert.deepEqual(calls.at(-1), ["device_recording_export", { target, recordKey: "opaque", taskId: "r" }]);
});

test("切换设备、同地址重连、旧任务的进度均丢弃", () => {
  const task = { ...target, taskId: "running" };
  assert.ok(matchesTask(task, task));
  for (const patch of [{ addr: "other" }, { connectionGeneration: 1 }, { taskId: "previous" }])
    assert.ok(!matchesTask(task, { ...task, ...patch }));
  assert.ok(!matchesTask(task, null));
});

test("用户取消保存后，离线只用同一份文件重试", async () => {
  const file = { exportId: "cached", fileName: "设备日志", size: 333 };
  let attempts = 0;
  const tools = createDeviceTools(async (cmd, args) => {
    assert.equal(cmd, "device_export_save");
    assert.deepEqual(args, { exportId: "cached" });
    return { status: ++attempts === 1 ? "canceled" : "saved" };
  });
  const pending = await saveExport(file, tools);
  assert.equal(pending, file);
  assert.equal(await saveExport(pending, tools), null);
  assert.equal(attempts, 2);
});

test("音乐、歌单详情和录音逐层返回设备详情，保留设置入口", () => {
  for (const routes of [["device/music", "device/music/playlist"], ["device/recordings"]]) {
    const stack = [];
    const history = createNavigationHistory({
      replaceState: item => stack.splice(-1, 1, item), pushState: item => stack.push(item), back: () => stack.pop(),
    });
    history.reset(["settings/device", "device/detail"]);
    for (const route of routes) history.push(route);
    for (const route of [...routes].reverse()) {
      assert.equal(stack.at(-1).route, route);
      history.back();
      assert.ok(history.consume(stack.at(-1)));
    }
    assert.deepEqual(stack.map(item => item.route), ["settings/device", "device/detail"]);
  }
});
