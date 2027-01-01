import { it } from "node:test";
import assert from "node:assert/strict";
import { createPluginDetailLoader, matchingPluginVersion, withLocalFallback } from "../pluginDetailLoader.ts";
import { fetchMarketPluginDetail } from "../pluginMarketApi.ts";
import type { MarketPluginDetail } from "../types";

function detail(id: string) {
  return { status: "ok" as const, data: { id, description: "完整介绍" } as MarketPluginDetail };
}

it("普通能力提示只取匹配的版本，去重并与声明权限分开，未识别的本地包不借用市场版提示", async () => {
  const result = await fetchMarketPluginDetail("demo", {
    fetchImpl: async () => Response.json({
      id: "demo", manifest_name: "Demo", display_name: "演示",
      current_version: { id: "rollback", version: "1", permissions: ["network"] },
      versions: [
        { id: "new", version: "2", sha256_plain: "abcd", capability_notes: ["打开外部链接"] },
        { id: "rollback", version: "1", sha256_plain: "dcba", permissions: ["network"],
          capability_notes: ["写入剪贴板", null, "", 3, " 写入剪贴板 "] },
        { id: "old", version: "0.9" },
      ],
    }),
  });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  const page = result.data;
  assert.deepEqual(matchingPluginVersion(page, null)?.capabilityNotes, ["写入剪贴板"]);
  assert.deepEqual(matchingPluginVersion(page, null)?.permissions, ["network"]);
  assert.deepEqual(matchingPluginVersion(page, { version: "2", packageSha256: "ABCD" })?.capabilityNotes, ["打开外部链接"]);
  assert.deepEqual(matchingPluginVersion(page, { version: "0.9" })?.capabilityNotes, []);
  assert.equal(matchingPluginVersion(page, { version: "2", packageSha256: "other" }), null);
  const ambiguous = { ...page, versions: [...page.versions, page.versions[1]] };
  assert.equal(matchingPluginVersion(ambiguous, null), null);
  assert.equal(matchingPluginVersion(ambiguous, { version: "1" }), null);
});

it("隐私说明只匹配当前市场版或本机安装包，旧版、回滚、无链接和错误链接不会串用", async () => {
  const pluginPrivacyUrl = (...args: Parameters<typeof matchingPluginVersion>) =>
    matchingPluginVersion(...args)?.privacyPolicyUrl ?? null;
  const recent = "https://example.com/plugin-privacy/recent";
  const rolledBack = "http://example.com/previous";
  const result = await fetchMarketPluginDetail("demo", {
    fetchImpl: async () => Response.json({
      id: "demo", manifest_name: "Demo", display_name: "演示",
      current_version: { id: "previous", version: "1" },
      versions: [
        { id: "recent", version: "2", sha256_plain: "abcd", privacy_policy_url: recent },
        { id: "previous", version: "1", sha256_plain: "dcba", privacyPolicyUrl: rolledBack },
        { id: "local", version: "0.9" },
        { id: "invalid", version: "0.8", privacy_policy_url: "javascript:void(0)" },
        { id: "broken", version: "0.7", privacy_policy_url: "https://" },
        { id: "userinfo", version: "0.6", privacy_policy_url: "https://a@b.example/" },
      ],
    }),
  });
  assert.equal(result.status, "ok");
  if (result.status !== "ok") return;
  const page = result.data;
  assert.equal(pluginPrivacyUrl(page, null), rolledBack);
  assert.equal(pluginPrivacyUrl(page, { packageSha256: "ABCD", version: "2" }), recent);
  assert.equal(pluginPrivacyUrl(page, { packageSha256: "other", version: "2" }), null);
  assert.equal(pluginPrivacyUrl(page, { version: "2" }), recent);
  assert.equal(pluginPrivacyUrl({ ...page, currentVersionId: null }, null), null);
  assert.deepEqual(page.versions.slice(2).map(v => v.privacyPolicyUrl), [null, null, null, null]);
  assert.equal(pluginPrivacyUrl({ ...page, versions: [...page.versions, page.versions[0]] }, { version: "2" }), null);
});

it("列表预取、按下和打开详情共用一次请求，版本变化或刷新重新获取", async () => {
  let calls = 0;
  const loader = createPluginDetailLoader(async id => { calls++; return detail(id); });
  loader.preload("a");
  loader.preload("a");
  assert.deepEqual(await loader.load("a"), detail("a"));
  assert.equal(calls, 1);
  loader.invalidate("a");
  await loader.load("a");
  await loader.load("a", true);
  assert.equal(calls, 3);
});

it("失败的预取不会阻止点击时重试，其他插件各自独立", async () => {
  let first = true;
  const loader = createPluginDetailLoader(async id => {
    if (first) { first = false; return { status: "offline", message: "离线" }; }
    return detail(id);
  });
  assert.equal((await loader.load("a")).status, "offline");
  assert.deepEqual(await loader.load("a"), detail("a"));
  assert.deepEqual(await loader.load("b"), detail("b"));
});

it("安装前重查插件，拒绝过时提示，不用展示版本或历史列表猜测当前版本", async () => {
  let current: string | null = "v2";
  let calls = 0;
  const loader = createPluginDetailLoader(id => fetchMarketPluginDetail(id, {
    fetchImpl: async (_url, init) => {
      calls++;
      assert.equal(init?.cache, "no-store");
      return Response.json({
        id, manifest_name: "Demo", display_name: "演示",
        current_version: current ? { id: current, version: "1.0.0" } : null,
        versions: [{ id: "v2", version: "1.0.0" }, { id: "v1", version: "1.0.0" }],
      });
    },
  }));
  const cached = await loader.load("a");
  assert.equal(cached.status === "ok" && cached.data.currentVersionId, "v2");
  current = "v1";
  assert.equal((await loader.confirmVersion("a", "v2")).ok, false);
  assert.equal(calls, 2);
  const rollback = await loader.confirmVersion("a", "v1");
  assert.equal(rollback.ok && rollback.versionId, "v1");
  current = null;
  assert.equal((await loader.confirmVersion("a", "v2")).ok, false);
  assert.equal(calls, 4);
});

it("确认版本失败或插件不匹配时，即使预取信息可用也不能继续安装", async () => {
  let online = true;
  const loader = createPluginDetailLoader(async id => online
    ? { status: "ok", data: { ...detail(id).data, currentVersionId: "v1" } }
    : { status: "offline", message: "离线" });
  await loader.load("a");
  online = false;
  assert.deepEqual(await loader.confirmVersion("a", "v1"), { ok: false, message: "离线" });
  const wrong = createPluginDetailLoader(async () => ({
    status: "ok", data: { ...detail("b").data, currentVersionId: "v1" },
  }));
  assert.equal((await wrong.confirmVersion("a", "v1")).ok, false);
});

it("弱网超时先用本机信息，迟到的完整介绍可在下次打开时使用", async () => {
  let resolve!: (value: ReturnType<typeof detail>) => void;
  const loader = createPluginDetailLoader(() => new Promise(done => { resolve = done; }));
  const request = loader.load("a");
  assert.equal(await withLocalFallback(request, 5), null);
  resolve(detail("a"));
  assert.deepEqual(await withLocalFallback(loader.load("a")), detail("a"));
});
