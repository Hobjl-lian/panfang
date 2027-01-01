import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  API5_MAX_TITLE_CHARS,
  Api5HostController,
  Api5RpcScheduler,
  clampBackProgress,
  truncateApi5Title,
} from "../api5Runtime.ts";

describe("API 5 宿主控制器：并发 8 限流、超时代管、返回手势与销毁清理", () => {
  it("右滑或关闭只结束当前窗口，重复打开不受旧事件影响，启动失败保留重试", async () => {
    const controller = new Api5HostController({
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async () => {},
        updateSafeArea: async () => {},
        postEvent: async () => {},
      },
    });
    const info = { pluginId: "demo.v5", pluginName: "Demo", runtimeGeneration: 1, generation: 1, html: "<html></html>" };
    const close = (sessionId: string, reason: string) => controller.handleLifecycleEvent({
      ...info, sessionId, event: "closed", detail: { reason },
    });
    await controller.startSession({ ...info, sessionId: "first" });
    close("first", "system_back_pressed");
    assert.equal(controller.getSnapshot().phase, "closed");
    await controller.startSession({ ...info, sessionId: "next" });
    close("first", "system_back_pressed");
    assert.equal(controller.getSnapshot().phase, "waiting_handshake");
    close("next", "user_clicked_close");
    assert.equal(controller.getSnapshot().phase, "closed");
    await controller.startSession({ ...info, sessionId: "failed" });
    close("failed", "open_failed");
    assert.equal(controller.getSnapshot().phase, "error");
  });

  it("原生退出等待宿主画好一帧，迟到的握手与重复关闭不会抢先销毁窗口", async (t) => {
    const frames: FrameRequestCallback[] = [];
    const calls: string[] = [];
    const original = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = cb => frames.push(cb);
    t.after(() => { globalThis.requestAnimationFrame = original; });
    const controller = new Api5HostController({
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async sid => { calls.push("close:" + sid); },
        updateSafeArea: async () => {},
        postEvent: async (sid, event) => { calls.push(event + ":" + sid); },
      },
    });
    const info = { pluginId: "demo.v5", pluginName: "Demo", runtimeGeneration: 1,
      generation: 1, sessionId: "first", html: "<html></html>" };
    await controller.startSession(info);
    const signal = (event: string) => controller.handleLifecycleEvent({ ...info, event });
    signal("closing");
    signal("ready");
    signal("closing");
    assert.equal(controller.getSnapshot().phase, "closing");
    assert.equal(controller.getSnapshot().handshakeDeadlineAt, null);
    assert.equal(controller.isActiveSession(info.sessionId), false);
    await controller.handleBackGesture();
    controller.releaseRunPage(info.sessionId);
    frames.shift()!(0);
    assert.deepEqual(calls, []);
    frames.shift()!(16);
    assert.deepEqual(calls, ["host-exit-ready:first"]);
    signal("closed");
    assert.equal(controller.getSnapshot().phase, "closed");
    controller.releaseRunPage(info.sessionId);
    assert.equal(frames.length, 0);
    assert.deepEqual(calls, ["host-exit-ready:first"]);
  });

  it("超时先关窗、再打开新窗口时，旧回执和关闭事件均失效，异常卸载仍直接清理", async (t) => {
    const frames: FrameRequestCallback[] = [];
    const original = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = cb => frames.push(cb);
    t.after(() => { globalThis.requestAnimationFrame = original; });
    const calls: string[] = [];
    const controller = new Api5HostController({
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async sid => { calls.push("close:" + sid); },
        updateSafeArea: async () => {},
        postEvent: async (sid, event) => { calls.push(event + ":" + sid); },
      },
    });
    const old = { pluginId: "demo.v5", pluginName: "Demo", runtimeGeneration: 1,
      generation: 1, sessionId: "old", html: "<html></html>" };
    await controller.startSession(old);
    controller.handleLifecycleEvent({ ...old, event: "closing" });
    controller.releaseRunPage("old");
    controller.handleLifecycleEvent({ ...old, event: "closed" });
    await controller.startSession({ ...old, sessionId: "new", generation: 2 });
    for (const event of ["closing", "closed"]) {
      controller.handleLifecycleEvent({ ...old, event });
      controller.handleLifecycleEvent({ ...old, sessionId: "new", event });
    }
    while (frames.length) frames.shift()!(16);
    assert.equal(controller.getSnapshot().phase, "waiting_handshake");
    assert.deepEqual(calls, []);
    controller.releaseRunPage(null);
    await Promise.resolve();
    assert.deepEqual(calls, ["close:new"]);
  });

  it("并发上限 8 精确限流并按 FIFO 排空后续请求", async () => {
    const scheduler = new Api5RpcScheduler({ maxConcurrent: 8, defaultTimeoutMs: 5000 });
    let active = 0;
    let peak = 0;

    const jobs = Array.from({ length: 16 }, (_, idx) =>
      scheduler.schedule("sess-1", async () => {
        active++;
        if (active > peak) peak = active;
        await new Promise((r) => setTimeout(r, 25));
        active--;
        return idx;
      }),
    );

    const results = await Promise.all(jobs);
    assert.equal(peak, 8);
    assert.equal(results.length, 16);
    assert.deepEqual(scheduler.getStats("sess-1"), { inFlight: 0, queued: 0 });
  });

  it("单次请求超时自动拒绝：响应 AbortSignal 时释放槽位，底层挂起未 settle 时持续占槽", async () => {
    const scheduler = new Api5RpcScheduler({ maxConcurrent: 2, defaultTimeoutMs: 60 });

    // 1. 可取消任务：收到 AbortSignal 后 settle 并释放并发槽位
    await assert.rejects(
      () =>
        scheduler.schedule(
          "sess-abortable",
          (signal) =>
            new Promise((_, reject) => {
              signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
            }),
          60,
        ),
      /RPC_TIMEOUT/,
    );
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(scheduler.getStats("sess-abortable"), { inFlight: 0, queued: 0 });

    // 2. 底层挂起任务：超时后向插件报 RPC_TIMEOUT，但槽位保持占用直到真正 settle
    let releaseHung!: () => void;
    const hungDone = new Promise<void>((resolve) => {
      releaseHung = resolve;
    });
    await assert.rejects(
      () => scheduler.schedule("sess-hung", () => hungDone, 60),
      /RPC_TIMEOUT/,
    );
    assert.deepEqual(scheduler.getStats("sess-hung"), { inFlight: 1, queued: 0 });

    releaseHung();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(scheduler.getStats("sess-hung"), { inFlight: 0, queued: 0 });
  });

  it("P1-3：8 个底层挂起调用超时后第 9 个调用不会启动，直到前序调用真正 settle 才放行", async () => {
    const scheduler = new Api5RpcScheduler({ maxConcurrent: 8, defaultTimeoutMs: 50 });
    const resolvers: Array<() => void> = [];
    let startedCount = 0;

    const firstEight = Array.from({ length: 8 }, () =>
      scheduler.schedule(
        "sess-cap8",
        () =>
          new Promise<string>((resolve) => {
            startedCount++;
            resolvers.push(() => resolve("late-done"));
          }),
        50,
      ),
    );

    // 等待前 8 个全部超时拒绝
    const settled8 = await Promise.allSettled(firstEight);
    assert.equal(settled8.every((r) => r.status === "rejected"), true);
    assert.equal(startedCount, 8);
    // 8 个底层 Promise 仍未 settle，inFlight 必须严格保持为 8
    assert.deepEqual(scheduler.getStats("sess-cap8"), { inFlight: 8, queued: 0 });

    // 发起第 9 个调用：绝不得启动底层 invoke，必须留在队列等待
    let ninthStarted = false;
    const ninthPromise = scheduler.schedule(
      "sess-cap8",
      async () => {
        ninthStarted = true;
        return "ninth-ok";
      },
      2000,
    );

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ninthStarted, false);
    assert.deepEqual(scheduler.getStats("sess-cap8"), { inFlight: 8, queued: 1 });

    // 释放 1 个前序挂起调用后，第 9 个立即启动并成功返回
    resolvers[0]();
    const ninthResult = await ninthPromise;
    assert.equal(ninthStarted, true);
    assert.equal(ninthResult, "ninth-ok");

    // 释放剩余 7 个
    for (let i = 1; i < resolvers.length; i++) resolvers[i]();
    await new Promise((r) => setTimeout(r, 10));
    assert.deepEqual(scheduler.getStats("sess-cap8"), { inFlight: 0, queued: 0 });
  });

  it("P1-3：executeSessionRpc 在排队前与真正执行前均校验当前活跃会话", async () => {
    const controller = new Api5HostController({
      handshakeTimeoutMs: 5000,
      maxConcurrentRpc: 1,
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async () => {},
        updateSafeArea: async () => {},
        postEvent: async () => {},
      },
    });

    await controller.startSession({
      sessionId: "wv-live-1",
      pluginId: "demo.v5",
      pluginName: "Demo",
      runtimeGeneration: 9,
      generation: 1,
      html: "<html></html>",
    });

    // 非当前会话 ID 在排队前直接拒绝，不触发 execute
    let staleInvoked = false;
    await assert.rejects(
      () =>
        controller.executeSessionRpc("wv-old-0", async () => {
          staleInvoked = true;
          return "should-not-run";
        }),
      /SESSION_INACTIVE/,
    );
    assert.equal(staleInvoked, false);

    // 占满并发槽位后排队第 2 个，随后关闭会话：排队中的请求不得执行 invoke
    const releaseHolder: { fn: (() => void) | null } = { fn: null };
    const first = controller.executeSessionRpc(
      "wv-live-1",
      () =>
        new Promise<string>((resolve) => {
          releaseHolder.fn = () => resolve("ok");
        }),
      5000,
    );
    let secondInvoked = false;
    const second = controller.executeSessionRpc(
      "wv-live-1",
      async () => {
        secondInvoked = true;
        return "second";
      },
      5000,
    );
    // 等待微任务让 first 进入 execute，并提前挂载拒绝断言避免 unhandledRejection
    await new Promise((r) => setTimeout(r, 10));
    const firstCheck = assert.rejects(() => first, /session_switched/);
    const secondCheck = assert.rejects(() => second, /session_switched/);
    await controller.closeSession("session_switched");
    releaseHolder.fn?.();
    await Promise.all([firstCheck, secondCheck]);
    assert.equal(secondInvoked, false);
  });

  it("P1-2：延迟 adapter.openWebView 期间触发 closeSession，迟到 resolve 后必须触发补偿 closeWebView", async () => {
    let resolveOpen!: (val: { supported: boolean; platform: string }) => void;
    let containerOpen = false;
    let closeCalls = 0;

    const controller = new Api5HostController({
      handshakeTimeoutMs: 5000,
      adapter: {
        openWebView: () =>
          new Promise((resolve) => {
            resolveOpen = (val) => {
              if (val.supported) containerOpen = true;
              resolve(val);
            };
          }),
        closeWebView: async () => {
          closeCalls++;
          containerOpen = false;
        },
        updateSafeArea: async () => {},
        postEvent: async () => {},
      },
    });

    const startPromise = controller.startSession({
      sessionId: "wv-race-1",
      pluginId: "demo.v5",
      pluginName: "Demo",
      runtimeGeneration: 9,
      generation: 1,
      html: "<html></html>",
    });

    assert.equal(controller.getSnapshot().phase, "opening");

    // openWebView 尚未 resolve 时用户退出/卸载触发 closeSession
    await controller.closeSession("run_page_unmounted");
    assert.equal(controller.getSnapshot().phase, "closed");
    const closeCallsBeforeResolve = closeCalls;

    // 迟到的 openWebView resolve（原生侧此时打开了容器）
    resolveOpen({ supported: true, platform: "android" });
    await startPromise;

    // 必须触发补偿 closeWebView，最终前端与适配器均确认容器已关闭
    assert.ok(closeCalls > closeCallsBeforeResolve);
    assert.equal(containerOpen, false);
    assert.equal(controller.getSnapshot().phase, "closed");
  });

  for (const stop of ["destroy", "closeSession", "reset"] as const) {
    it(`P1-2：等待旧容器关闭期间调用 ${stop} 会取消重拉`, async () => {
      let releaseClose!: () => void;
      let signalCloseStarted!: () => void;
      const oldClose = new Promise<void>((resolve) => { releaseClose = resolve; });
      const closeStarted = new Promise<void>((resolve) => { signalCloseStarted = resolve; });
      const openedSessions: string[] = [];
      const controller = new Api5HostController({
        adapter: {
          openWebView: async ({ sessionId }) => {
            openedSessions.push(sessionId);
            return { supported: true, platform: "android" };
          },
          closeWebView: () => {
            signalCloseStarted();
            return oldClose;
          },
          updateSafeArea: async () => {},
          postEvent: async () => {},
        },
      });
      const entry = { pluginId: "demo.v5", pluginName: "Demo", runtimeGeneration: 9, generation: 1, html: "<html></html>" };
      await controller.startSession({ ...entry, sessionId: "old" });

      const relaunch = controller.startSession({ ...entry, sessionId: "replacement" });
      await closeStarted;
      const stopped = controller[stop]();
      releaseClose();
      const snapshot = await relaunch;
      await stopped;

      assert.deepEqual(openedSessions, ["old"]);
      assert.equal(snapshot.phase, stop === "reset" ? "idle" : "closed");
    });
  }

  it("P1-2：adapter.openWebView 永不返回时，启动即计时的握手超时仍能触发超时关闭", (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const closedSessions: string[] = [];
    const controller = new Api5HostController({
      handshakeTimeoutMs: 210,
      adapter: {
        openWebView: () => new Promise(() => {
          /* 模拟原生 open 永不返回 */
        }),
        closeWebView: async (sid) => {
          closedSessions.push(sid);
        },
        updateSafeArea: async () => {},
        postEvent: async () => {},
      },
    });

    void controller.startSession({
      sessionId: "wv-open-hang",
      pluginId: "demo.v5",
      pluginName: "Demo",
      runtimeGeneration: 9,
      generation: 1,
      html: "<html></html>",
    });
    assert.equal(controller.getSnapshot().phase, "opening");

    t.mock.timers.tick(209);
    assert.equal(controller.getSnapshot().phase, "opening");
    assert.deepEqual(closedSessions, []);
    t.mock.timers.tick(1);
    assert.equal(controller.getSnapshot().phase, "timeout");
    assert.deepEqual(closedSessions, ["wv-open-hang"]);
  });

  it("启动握手超时自动关闭原生隔离 WebView 并清理挂起请求", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const closedSessions: string[] = [];
    const controller = new Api5HostController({
      handshakeTimeoutMs: 210,
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async (sid) => {
          closedSessions.push(sid);
        },
        updateSafeArea: async () => {},
        postEvent: async () => {},
      },
    });

    await controller.startSession({
      sessionId: "wv-hang-1",
      pluginId: "demo.v5",
      pluginName: "Demo",
      runtimeGeneration: 9,
      generation: 1,
      html: "<html></html>",
      title: "挂起插件",
    });

    assert.equal(controller.getSnapshot().phase, "waiting_handshake");

    t.mock.timers.tick(209);
    assert.equal(controller.getSnapshot().phase, "waiting_handshake");
    assert.deepEqual(closedSessions, []);
    t.mock.timers.tick(1);
    assert.equal(controller.getSnapshot().phase, "timeout");
    assert.deepEqual(closedSessions, ["wv-hang-1"]);
  });

  it("支持 navigation_state 120 字符截断、返回手势委托与退出销毁清理", async () => {
    const sentEvents: Array<{ sid: string; eventType: string; payload: string }> = [];
    const closedSessions: string[] = [];
    const controller = new Api5HostController({
      handshakeTimeoutMs: 5000,
      adapter: {
        openWebView: async () => ({ supported: true, platform: "android" }),
        closeWebView: async (sid) => {
          closedSessions.push(sid);
        },
        updateSafeArea: async () => {},
        postEvent: async (sid, eventType, payload) => {
          sentEvents.push({ sid, eventType, payload });
        },
      },
    });

    await controller.startSession({
      sessionId: "wv-ok-1",
      pluginId: "demo.v5",
      pluginName: "Demo",
      runtimeGeneration: 9,
      generation: 1,
      html: "<html></html>",
    });

    controller.handleLifecycleEvent({
      sessionId: "wv-ok-1",
      pluginId: "demo.v5",
      generation: 1,
      event: "ready",
    });
    assert.equal(controller.getSnapshot().phase, "ready");

    // 标题超过 120 字符自动截断 & canGoBack = true（兼容 Android 原生发出的 navigation-state 与下划线形式）
    controller.handleLifecycleEvent({
      sessionId: "wv-ok-1",
      pluginId: "demo.v5",
      generation: 1,
      event: "navigation-state",
      detail: { title: "盘".repeat(150), canGoBack: true },
    });
    assert.equal(Array.from(controller.getSnapshot().title).length, API5_MAX_TITLE_CHARS);
    assert.equal(controller.getSnapshot().canGoBack, true);

    // 原生端掌握最新的内部导航和未完成操作，统一由原生处理返回。
    const backRes1 = await controller.handleBackGesture();
    assert.equal(backRes1, "delegated");
    assert.equal(sentEvents.at(-1)?.eventType, "host-request-back");

    // 根页面不再由宿主重复弹出退出确认。
    controller.handleLifecycleEvent({
      sessionId: "wv-ok-1",
      pluginId: "demo.v5",
      generation: 1,
      event: "navigation_state",
      detail: { canGoBack: false },
    });
    const backRes2 = await controller.handleBackGesture();
    assert.equal(backRes2, "delegated");
    assert.equal(sentEvents.at(-1)?.eventType, "host-request-back");

    // 挂起一个未完成 RPC，关闭会话时必须立即被中断
    const pendingRpc = controller.rpcScheduler.schedule(
      "wv-ok-1",
      () => new Promise(() => {}),
      5000,
    );
    await controller.closeSession("page_unmounted");
    await assert.rejects(() => pendingRpc, /page_unmounted/);
    assert.deepEqual(closedSessions, ["wv-ok-1"]);

    assert.equal(clampBackProgress(-0.5), 0);
    assert.equal(clampBackProgress(1.8), 1);
    assert.equal(Array.from(truncateApi5Title("A".repeat(200))).length, 120);
  });
});

describe("API 5 宿主消息隔离", () => {
  const entry = { sessionId: "one", pluginId: "demo.id", generation: 3, pluginName: "示例", runtimeGeneration: 42, html: "demo" };
  const event = { plugin: "示例", generation: 42, topic: "qaic:recv", payload: '{"ok":true}' };

  function setup() {
    const sent: Array<[string, string, string]> = [];
    const controller = new Api5HostController({ adapter: {
      openWebView: async () => ({ supported: true, platform: "android" }),
      closeWebView: async () => {},
      updateSafeArea: async () => {},
      postEvent: async (id, type, body) => { sent.push([id, type, body]); },
    } });
    return { controller, sent };
  }

  it("打开和等待握手时按序缓存，就绪后实时转发，拒绝错插件、旧代次和非法消息", async () => {
    const { controller, sent } = setup();
    const opening = controller.startSession(entry);
    controller.forwardHostEvent(event);
    await opening;
    controller.forwardHostEvent({ ...event, payload: "2" });
    assert.equal(sent.length, 0);
    controller.handleLifecycleEvent({ ...entry, event: "ready" });
    controller.forwardHostEvent({ ...event, payload: "3" });
    controller.forwardHostEvent({ ...event, plugin: entry.pluginId });
    controller.forwardHostEvent({ ...event, plugin: "其他" });
    controller.forwardHostEvent({ ...event, generation: entry.generation });
    controller.forwardHostEvent({ ...event, generation: 41 });
    controller.forwardHostEvent({ ...event, topic: "bad/name" });
    controller.forwardHostEvent({ ...event, topic: "a".repeat(97) });
    controller.forwardHostEvent({ ...event, payload: "汉".repeat(90_000) });
    assert.deepEqual(sent, [event.payload, "2", "3"].map(payload =>
      ["one", "host-event", JSON.stringify({ topic: event.topic, payload })]));
    await controller.closeSession();
    controller.handleLifecycleEvent({ ...entry, event: "ready" });
    controller.forwardHostEvent(event);
    assert.equal(sent.length, 3);
  });

  it("切换窗口丢弃旧缓存，最多补发 32 条，重复握手不重复投递", async () => {
    const { controller, sent } = setup();
    await controller.startSession(entry);
    controller.forwardHostEvent(event);
    const next = { ...entry, sessionId: "two", generation: 4 };
    await controller.startSession(next);
    for (let i = 0; i < 35; i++) controller.forwardHostEvent({ ...event, payload: String(i) });
    controller.handleLifecycleEvent({ ...entry, event: "ready" });
    assert.equal(sent.length, 0);
    controller.handleLifecycleEvent({ ...next, event: "connected" });
    controller.handleLifecycleEvent({ ...next, event: "ready" });
    assert.deepEqual(sent.map(([id, , body]) => [id, JSON.parse(body).payload]),
      Array.from({ length: 32 }, (_, i) => ["two", String(i)]));
    await controller.closeSession();
  });
});
