import test from "node:test";
import assert from "node:assert/strict";
import { createPaidInstallReader } from "./paidInstalls.ts";

function setup() {
  const pending = [];
  let visible = [];
  const reader = createPaidInstallReader(addr => {
    const request = Promise.withResolvers();
    pending.push({ addr, ...request });
    return request.promise;
  }, records => { visible = records; });
  return { reader, pending, visible: () => visible };
}

test("换表立即清空并读取新表，迟到的旧表记录不能覆盖新表", async () => {
  const { reader, pending, visible } = setup();
  const leaveA = reader.select("A");
  pending[0].resolve([{ dials: ["1"] }]);
  await pending[0].promise;
  assert.deepEqual(visible(), [{ dials: ["1"] }]);
  const late = reader.refresh();
  leaveA();
  reader.select("B");
  assert.deepEqual(visible(), []);
  assert.deepEqual(pending.map(r => r.addr), ["A", "A", "B"]);
  pending[2].resolve([{ dials: ["2"] }]);
  await pending[2].promise;
  pending[1].resolve([{ dials: ["1"] }]);
  await late;
  assert.deepEqual(visible(), [{ dials: ["2"] }]);
});

test("切回原设备、重连和安装后刷新时，只接收最后一次读取", async () => {
  const { reader, pending, visible } = setup();
  const refresh = reader.refresh;
  reader.select("A")();
  reader.select("B")();
  reader.select("A")();
  reader.select("A");
  const latest = refresh();
  assert.deepEqual(pending.map(r => r.addr), ["A", "B", "A", "A", "A"]);
  pending[4].resolve([{ dials: ["new"] }]);
  await latest;
  for (const request of pending.slice(0, 4)) request.resolve([{ dials: ["old"] }]);
  await Promise.all(pending.map(r => r.promise));
  assert.deepEqual(visible(), [{ dials: ["new"] }]);
});
