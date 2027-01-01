import { test } from "node:test";
import assert from "node:assert/strict";
import { registerInstallProgress } from "./controllers/registerInstallProgress.ts";

function setup() {
  const changes: (string | number | boolean | null)[] = [];
  const handlers = new Map<string, (ev: { payload: unknown }) => void>();
  const registrations: Promise<() => void>[] = [];
  const released: string[] = [];
  const busy = { current: true };
  const record = (value: string | number | boolean | null) => changes.push(value);
  registerInstallProgress(async (event, fn) => {
    handlers.set(event, fn);
    return () => released.push(event);
  }, registration => registrations.push(registration), {
    installBusyRef: busy, installBeat: { current: 0 }, trialProgressLabel: { current: "1/2 " },
    paidTarget: { current: { batch: { batchId: 3 } } },
    resetInstallEta: () => record("reset"), noteInstallEta: record, setInstallEtaSec: record,
    setInstallProgress: record, setProgressPhase: record, setInstallStoppable: record,
  });
  const emit = (event: string, payload: unknown) => handlers.get("wf-" + event)!({ payload });
  return { changes, busy, emit, handlers, released, registrations };
}

test("四个监听按原顺序交给主入口清理", async () => {
  const { handlers, registrations, released } = setup();
  assert.deepEqual([...handlers.keys()], ["wf-edit-progress", "wf-install-progress", "wf-install-stage", "wf-paid-progress"]);
  for (const off of await Promise.all(registrations)) off();
  assert.deepEqual(released, [...handlers.keys()]);
});

test("空闲时仅编辑进度生效，各阶段不混用百分比", () => {
  const { busy, emit, changes } = setup();
  busy.current = false;
  emit("paid-progress", { phase: "done" });
  emit("install-stage", { stage: "done" });
  emit("install-progress", { progress: 1 });
  emit("edit-progress", { detail: "编辑", sent: 1, total: 4 });
  assert.deepEqual(changes, [0.25, 25, "编辑 25%"]);
});

test("传输满格、通知手表、核对结果仍是三个阶段", () => {
  const { emit, changes } = setup();
  emit("install-progress", { progress: 1 });
  emit("install-stage", { stage: "push_done" });
  emit("install-stage", { stage: "done" });
  assert.deepEqual(changes, [1, null, 100, "1/2 传输完成，等待手表确认…", "传输完成，正在通知手表安装…", 100, "正在核对安装结果…"]);
});

test("旧批次不影响停止按钮，当前批次仅剩一个时不可停止", () => {
  const { emit, changes } = setup();
  for (const [batchId, remaining] of [[1, 1], [3, 2], [3, 1]]) emit("paid-progress", { phase: "batch", batchId, remaining });
  assert.deepEqual(changes, [true, false]);
});

test("断线与设备忙重试先清除预计时间再清零进度", () => {
  for (const stage of ["reconnecting", "retrying", "waiting_busy", "retrying_busy"]) {
    const { emit, changes } = setup();
    emit("install-stage", { stage });
    assert.deepEqual(changes.slice(0, 2), ["reset", 0]);
  }
});
