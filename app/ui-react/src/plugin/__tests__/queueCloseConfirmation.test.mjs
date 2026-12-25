import { test } from "node:test";
import assert from "node:assert/strict";

test("插件队列关闭保护按窗口顺序同步，独立于卡片显示和其他插件", async () => {
  const calls = [];
  let release;
  const first = new Promise(resolve => { release = resolve; });
  globalThis.__TAURI__ = { core: { async invoke(command, { request }) {
    calls.push({ command, ...request });
    if (calls.length === 1) await first;
  } } };
  try {
    const { syncPluginNavigation } = await import("../frontbridge.ts");
    const queue = await import("../resourceInstallBridge.ts");
    let emit;
    const stop = await queue.subscribePluginQueueTaskEvents(undefined, async listener => {
      emit = listener;
      return () => {};
    });
    const updates = [];
    const busy = () => queue.pluginQueueBusy("timer", "计时器");
    let previous = busy();
    const unsubscribe = queue.subscribeStandalonePluginQueueState(() => {
      if (busy() === previous) return;
      previous = busy();
      updates.push(syncPluginNavigation("sess-1", previous));
    });
    const send = (taskId, status, plugin = "timer") => emit({ taskId, status, plugin });
    send("a", "pending");
    send("a", "waiting_device");
    queue.dismissStandalonePluginQueueTask("a");
    for (let i = 0; i < 6; i++) send("other-" + i, "running", "other");
    send("b", "installing", "计时器");
    send("b", "canceled", "计时器");
    assert.equal(busy(), true);
    send("a", "completed");
    assert.equal(busy(), false);
    assert.equal(queue.pluginQueueBusy("other"), true);
    send("c", "running");
    send("c", "failed");
    send("d", "pending");
    send("d", "canceled");
    assert.equal(calls.length, 1);
    release();
    await Promise.all(updates);
    assert.deepEqual(calls, [true, false, true, false, true, false].map(hostNeedsCloseConfirmation => ({
      command: "plugin:pluginwebview|post_event", sessionId: "sess-1",
      eventType: "host-close-state", payload: JSON.stringify({ hostNeedsCloseConfirmation }),
    })));
    unsubscribe();
    stop();
    queue.clearStandalonePluginQueueState();
  } finally {
    release();
    delete globalThis.__TAURI__;
  }
});
