import { test } from "node:test";
import assert from "node:assert/strict";
import { beginPackCheck, pluginQueueBusy, QUEUE_STALL_MS, waitForPluginQueueTask, watchInstallQueue } from "../resourceInstallBridge.ts";
import { rejectedPack, unconfirmedPack, unknownInstall } from "../../app/installIssues.ts";
import { hookHarness, loadModule } from "../../app/controllerTestHarness.mjs";

const flush = () => new Promise(resolve => setImmediate(resolve));
const hang = () => new Promise(() => {});

async function waiting(t, options, enqueue = async () => "job") {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let emit;
  let stopped = false;
  const tasks = [], states = [];
  const result = waitForPluginQueueTask(enqueue, value => value, {
    subscribe: async listener => { emit = listener; return () => { stopped = true; }; },
    onTask: value => tasks.push(value), onStatus: state => states.push(state),
    ...options,
  });
  await flush();
  const tick = async ms => { t.mock.timers.tick(ms); await flush(); };
  return { result, tick, tasks, states, stopped: () => stopped,
    emit: (status, progress) => emit({ taskId: "job", plugin: "owner", status, progress }) };
}

test("显式等待时限不因进度延长", async t => {
  const q = await waiting(t, { timeoutMs: 100 });
  await q.tick(90);
  q.emit("installing", 0.1);
  await q.tick(10);
  assert.deepEqual((await q.result).terminal, { ok: false, message: "等待队列安装结果超时" });
  assert.equal(q.stopped(), true);
  q.emit("completed");
});

test("大文件持续推进、排队转入写入时重新计时", async t => {
  assert.equal(QUEUE_STALL_MS, 180_000);
  const q = await waiting(t, {});
  q.emit("queued");
  await q.tick(170_000);
  q.emit("running");
  for (const ratio of [0.1, 0.2, 0.3]) {
    await q.tick(170_000);
    q.emit("installing", ratio);
  }
  q.emit("completed");
  assert.equal((await q.result).terminal.ok, true);
});

for (const stuck of [false, true]) {
  test(stuck ? "查询一直无响应，独立计时后保留排队和取消能力" : "重复写入状态与倒退的进度不续期，未确认前阻止重复提交", async t => {
    let count = 0;
    const q = await waiting(t, {
      deviceAddr: "device", pollMs: 1000, stallTimeoutMs: 3000,
      query: async taskId => {
        count++;
        return stuck ? hang() : { taskId, plugin: "owner", status: "running", progress: 0.2 };
      },
    });
    if (stuck) q.emit("queued");
    await q.tick(1000);
    if (!stuck) q.emit("installing", 0.1);
    await q.tick(1000);
    await q.tick(1000);
    assert.ok(count >= (stuck ? 2 : 4));
    await q.tick(4000);
    assert.deepEqual((await q.result).terminal, { ok: false, unconfirmed: true, message: unknownInstall });
    assert.deepEqual(q.tasks, ["job"]);
    assert.deepEqual(q.states, [stuck ? "queued" : "running"]);
    assert.equal(pluginQueueBusy("owner"), true);
    let enqueued = false;
    const retry = () => waitForPluginQueueTask(async () => { enqueued = true; }, () => null, { deviceAddr: "DEVICE" });
    await assert.rejects(retry(), /确认安装结果/);
    assert.equal(enqueued, false);
    q.emit(stuck ? "canceled" : "succeeded");
    assert.deepEqual(q.tasks, ["job", null]);
    assert.equal(q.stopped(), true);
    assert.equal(pluginQueueBusy("owner"), false);
    await retry();
    assert.equal(enqueued, true);
  });
}

for (const event of [false, true]) {
  test(event ? "最终复查挂起时接受迟到事件" : "轮询卡住时独立复查找到真实成功结果", async t => {
    let count = 0;
    const q = await waiting(t, { stallTimeoutMs: 10, query: async taskId =>
      ++count === 1 || event ? hang() : { taskId, status: "succeeded" } });
    await q.tick(10);
    assert.equal(count, 2);
    await q.tick(3000);
    if (event) q.emit("completed");
    assert.equal((await q.result).terminal.ok, true);
    assert.equal(q.stopped(), true);
  });
}

test("最终复查期间实际进度恢复，撤销本次超时，依然等待真实回执", async t => {
  const q = await waiting(t, { stallTimeoutMs: 10_000, query: hang });
  q.emit("running");
  await q.tick(10_000);
  q.emit("installing", 0.5);
  await q.tick(5000);
  q.emit("succeeded");
  assert.equal((await q.result).terminal.ok, true);
});

test("查不到任务不能清除排队占用，迟到的写入事件关闭取消入口", async t => {
  const q = await waiting(t, { deviceAddr: "B" });
  q.emit("queued");
  q.emit("unknown");
  assert.equal((await q.result).terminal.unconfirmed, true);
  assert.deepEqual(q.tasks, ["job"]);
  assert.equal(pluginQueueBusy("owner"), true);
  q.emit("running");
  assert.deepEqual(q.states, ["queued", "running"]);
  q.emit("failed");
  assert.deepEqual(q.states, ["queued", "running", null]);
  assert.deepEqual(q.tasks, ["job", null]);
  assert.equal(pluginQueueBusy("owner"), false);
});

for (const early of [false, true]) {
  test(early ? "提交超时后先收到终态，迟到的编号仍能匹配并解除保护" : "提交挂起满 180 秒后先返回未确认，迟到编号与终态之间仍禁止重装", async t => {
    const submission = Promise.withResolvers();
    const deviceAddr = "pending";
    const q = await waiting(t, { deviceAddr, stallTimeoutMs: early ? 10 : undefined }, () => submission.promise);
    let settled = false;
    q.result.then(() => { settled = true; });
    q.emit("queued");
    await q.tick((early ? 10 : 180_000) - 1);
    assert.equal(settled, false);
    await q.tick(1);
    assert.deepEqual(await q.result, { result: undefined, terminal: { ok: false, unconfirmed: true, message: unknownInstall } });
    assert.equal(q.stopped(), false);
    const retry = () => waitForPluginQueueTask(async () => "retry", () => null, { deviceAddr: "PENDING" });
    if (early) q.emit("succeeded");
    await assert.rejects(retry(), /确认安装结果/);
    submission.resolve("job");
    await flush();
    if (!early) {
      assert.deepEqual(q.tasks, ["job"]);
      assert.deepEqual(q.states, ["queued"]);
      await assert.rejects(retry(), /确认安装结果/);
      q.emit("succeeded");
    }
    assert.deepEqual(q.tasks, ["job", null]);
    assert.equal(q.stopped(), true);
    await retry();
  });
}

test("任务编号迟到且漏收终态时，主动查询确认完成后解除调用方保护", async t => {
  const submission = Promise.withResolvers();
  const enqueue = () => submission.promise;
  const queried = [];
  const q = await waiting(t, {
    stallTimeoutMs: 10, query: async taskId => {
      queried.push(taskId);
      return { taskId, status: "succeeded" };
    },
  }, enqueue);
  await q.tick(10);
  assert.equal((await q.result).terminal.unconfirmed, true);
  assert.deepEqual(queried, []);
  await assert.rejects(waitForPluginQueueTask(enqueue, () => null), /确认安装结果/);
  submission.resolve("job");
  await flush();
  assert.deepEqual(queried, ["job"]);
  assert.equal(q.stopped(), true);
  await waitForPluginQueueTask(enqueue, () => null);
});

test("显式时限仍从提交返回编号后开始", async t => {
  const submission = Promise.withResolvers();
  const q = await waiting(t, { timeoutMs: 10, stallTimeoutMs: 1 }, () => submission.promise);
  await q.tick(180_000);
  submission.resolve("job");
  await flush();
  await q.tick(9);
  q.emit("completed");
  assert.equal((await q.result).terminal.ok, true);
});

for (const delayed of [false, true]) {
  test("换机后旧任务" + (delayed ? "迟到返回编号" : "恢复写入") + "与完成不影响新组合的排队和取消", async t => {
    let task, emitB, canceled;
    const active = { current: null };
    const watch = addr => watchInstallQueue(addr, active, next => { task = next; });
    const submission = Promise.withResolvers();
    const a = await waiting(t, { ...watch("A"), stallTimeoutMs: 5 }, delayed ? () => submission.promise : undefined);
    a.emit("queued");
    await a.tick(5);
    await a.tick(4000);
    assert.equal((await a.result).terminal.unconfirmed, true);
    const b = waitForPluginQueueTask(async () => "jobB", value => value, {
      ...watch("B"), subscribe: async listener => { emitB = listener; return () => {}; },
    });
    await flush();
    emitB({ taskId: "jobB", status: "queued" });
    const queued = task;
    assert.equal(queued.addr, "B");
    assert.equal(queued.status, "queued");
    submission.resolve("job");
    await flush();
    a.emit("running", 0.3);
    assert.equal(task, queued);
    a.emit("completed");
    assert.equal(task, queued);

    const { hooks } = hookHarness();
    const { usePluginInstallSheet } = loadModule("../plugin/usePluginInstallSheet.ts", {
      ...hooks, useSyncExternalStore: (_, snapshot) => snapshot(),
      subscribeTwoStageInstallState: null, getTwoStageInstallState: () => null,
      subscribeStandalonePluginQueueState: null, getStandalonePluginQueueState: () => [],
      phase4InstallOverlayStore: { getSnapshot: () => ({ bundled: { executing: true, executionItems: [] } }) },
      invoke: async (_, { taskId }) => { canceled = taskId; return true; },
    });
    const sheet = usePluginInstallSheet("idle", {}, null, null, 100, task.id, task.status);
    await sheet.queueCancel.run();
    assert.equal(canceled, "jobB");
    emitB({ taskId: "jobB", status: "canceled" });
    await b;
    assert.equal(task, null);
  });
}


for (const poll of [true, false]) {
  test("资源包明确拒绝可换包重装，结果未知须同表实读后才能再提交" + (poll ? "（轮询）" : "（事件）"), async () => {
    const addr = poll ? "Pack-A" : "Pack-B";
    let submissions = 0, stopped = 0;
    async function run(deviceAddr, event) {
      let emit;
      const failure = { taskId: "pack", status: "failed", ...event };
      const result = waitForPluginQueueTask(async () => {
        submissions++;
        if (!poll) emit(failure);
        return "pack";
      }, id => id, {
        deviceAddr, resourcePack: true,
        subscribe: async listener => { emit = listener; return () => { stopped++; }; },
        query: poll ? async () => failure : undefined,
      });
      return (await result).terminal;
    }
    const rejected = { error: rejectedPack, resumable: false, unconfirmed: false };
    assert.deepEqual(await run(addr, rejected), { ok: false, message: rejectedPack, resumable: false, unconfirmed: false });
    const stale = beginPackCheck(addr);
    assert.deepEqual(await run(addr, { unconfirmed: true, resumable: true }),
      { ok: false, message: unconfirmedPack, resumable: false, unconfirmed: true });
    assert.equal(stopped, 2);
    assert.equal(stale, undefined);
    assert.equal(beginPackCheck("other"), undefined);
    await assert.rejects(run(addr.toLowerCase(), rejected), /安装结果暂未确认/);
    assert.equal(submissions, 2);
    await run("other", rejected);
    const verified = beginPackCheck(addr.toUpperCase());
    verified();
    await run(addr, { unconfirmed: true, resumable: false });
    verified();
    await assert.rejects(run(addr, rejected), /安装结果暂未确认/);
    beginPackCheck(addr)();
    await run(addr, rejected);
    assert.equal(submissions, 5);
  });

  test("资源包中断保留阶段和总进度" + (poll ? "（轮询）" : "（事件）"), async () => {
    const failure = { taskId: "job", status: "failed", error: "导入中断",
      resumable: true, unconfirmed: false, resumeStage: "transferring", resumePercent: 42 };
    let emit;
    const result = waitForPluginQueueTask(async () => "job", id => id, {
      subscribe: async listener => { emit = listener; return () => {}; },
      query: poll ? async () => failure : undefined,
    });
    await flush();
    if (!poll) emit(failure);
    assert.deepEqual((await result).terminal, { ok: false, message: "导入中断",
      resumable: true, unconfirmed: false, resumeStage: "transferring", resumePercent: 42 });
  });
}

test("资源包恢复按设备实报进度校正，回到零后继续推进", async t => {
  const values = [];
  const q = await waiting(t, { resourcePack: true, onProgress: value => values.push(value) });
  for (const ratio of [0.7, 0, 0.2, 0.2, 0.94, 0.98]) q.emit("installing", ratio);
  q.emit("succeeded");
  await q.result;
  assert.deepEqual(values, [0.7, 0, 0.2, 0.94, 0.98]);
});
