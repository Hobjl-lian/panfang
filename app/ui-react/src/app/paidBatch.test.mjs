import assert from "node:assert/strict";
import { test } from "node:test";
import { paidBatchIssue, paidBatchSelection, paidSelectionChanged, paidTargetChanged } from "./paidBatch.ts";

const files = ["a", "b", "c"].map(file_id => ({ file_id }));

test("单包和部分更新也固定选中的包，预览顺序就是安装顺序", () => {
  assert.deepEqual(paidBatchSelection(files.slice(0, 1), []).selected, ["a"]);
  assert.deepEqual(paidBatchSelection(files, ["c", "a"]), {
    picked: [true, false, true], selected: ["a", "c"], updateMode: true,
  });
  assert.deepEqual(paidBatchSelection(files, ["b"]).selected, ["b"]);
});

test("缺包、重复或无效清单要求重选，不能把部分命中当成已更新", () => {
  for (const rows of [[], [files[0], files[0]], [null], [{ file_id: " " }]]) {
    assert.throws(() => paidBatchSelection(rows, []), /重新选择/);
  }
  assert.throws(() => paidBatchSelection(files, ["b", "replaced"]), /重新选择/);
  assert.throws(() => paidBatchSelection(files, ["replaced"]), /重新选择/);
});

test("已过期的安装目标与清单提示重选，下载错误仍可重试", () => {
  assert.equal(paidBatchIssue("paid_selection_changed: ..."), paidSelectionChanged);
  assert.equal(paidBatchIssue(new Error("paid_selection_target_changed: ...")), paidTargetChanged);
  assert.match(paidBatchIssue(new Error("variant_maintenance")), /该机型暂时维护中/);
  assert.equal(paidBatchIssue("连接中断"), null);
});
