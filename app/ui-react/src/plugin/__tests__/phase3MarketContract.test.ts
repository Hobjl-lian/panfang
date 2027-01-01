import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { encryptedDownload } from "./encryptedDownload.ts";
import {
  buildPluginCapabilityHeaders,
  checkMarketPluginUpdates,
  fetchMarketPluginDetail,
  fetchMarketPlugins,
  fetchMarketRuntimeAssets,
  fetchPluginKillSwitch,
  PANFANG_APP_VERSION_HEADER,
  parseSemverTriple,
  requestPluginDownloadManifest,
  resolvePluginAssetUrl,
  supportsPluginResourcesVersion,
} from "../pluginMarketApi.ts";
import {
  evaluateInstalledPluginsKillSwitch,
  isKillSwitchRuleActive,
  loadCachedKillSwitchSnapshot,
  matchKillSwitchRule,
  syncPluginUpdatesAndKillSwitch,
} from "../killSwitchSync.ts";
import type { InstalledPluginInfo, PluginKillSwitchRule } from "../types.ts";

function makeJsonResponse(
  body: unknown,
  init: { status?: number; headers?: Record<string, string> } = {},
): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

function makeInstalledPlugin(overrides: Partial<InstalledPluginInfo> = {}): InstalledPluginInfo {
  return {
    pluginId: "org.demo.clock",
    name: "ClockHelper",
    version: "1.2.0",
    apiLevel: 5,
    enabled: true,
    loaded: true,
    blocked: false,
    status: "running",
    manifest: {
      id: "org.demo.clock",
      name: "ClockHelper",
      icon: "icon.png",
      version: "1.2.0",
      description: "demo",
      author: "tester",
      website: "",
      entry: "index.wasm",
      wasi_version: 2,
      api_level: 5,
      permissions: [],
    },
    ...overrides,
  };
}

describe("Phase 3 服务端接口契约对齐与能力头", () => {
  it("X-Panfang-App-Version 能力头与服务端 supports_plugin_resources 阈值 0.6.0 完全一致", () => {
    assert.deepEqual(parseSemverTriple("v0.6.0-beta.1"), [0, 6, 0]);
    assert.deepEqual(parseSemverTriple("0.6"), [0, 6, 0]);
    assert.equal(supportsPluginResourcesVersion("0.5.9"), false);
    assert.equal(supportsPluginResourcesVersion("0.6.0"), true);
    assert.equal(supportsPluginResourcesVersion("1.0.0"), true);
    assert.equal(supportsPluginResourcesVersion("invalid"), false);

    const headers = buildPluginCapabilityHeaders("0.6.2");
    assert.equal(headers[PANFANG_APP_VERSION_HEADER], "0.6.2");
  });

  it("GET /v1/plugins/list 正确解析嵌套 current_version、相对 icon_url、revision 与 ETag 304", async () => {
    let seenUrl = "";
    let seenVersionHeader = "";
    let seenIfNoneMatch = "";

    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      const h = new Headers(init?.headers);
      seenVersionHeader = h.get(PANFANG_APP_VERSION_HEADER) ?? "";
      seenIfNoneMatch = h.get("if-none-match") ?? "";

      if (seenIfNoneMatch === 'W/"plg-42-abcdef0123456789"') {
        return new Response(null, {
          status: 304,
          headers: { ETag: 'W/"plg-42-abcdef0123456789"' },
        });
      }

      return makeJsonResponse(
        {
          items: [
            {
              id: "plg_01",
              manifest_id: "com.creator.azki",
              manifest_name: "AzkiServer",
              display_name: "Azki 伴侣",
              summary: "伴侣下发插件",
              category: "companion",
              icon_url: "/v1/plugins/icon/plg_01",
              author: "Hobjl",
              website: "https://example.com",
              supported_models: ["xmb10p", "xmb10"],
              downloads: 128,
              updated_at: 1730000000,
              current_version: {
                id: "pv_01",
                release_seq: 3,
                version: "2.1.0",
                api_level: 5,
                runtime: "javascript",
                permissions: ["device", "transport"],
                high_risk_perms: ["install_extensions"],
                unknown_perms: ["future.cap"],
                install_extensions: ["azki"],
                resource_install_status: "verified",
                min_app_version: "0.6.0",
                package_size: 204800,
                sha256_plain: "a".repeat(64),
              },
            },
          ],
          total: 1,
          page: 1,
          page_size: 20,
          revision: 42,
        },
        { headers: { ETag: 'W/"plg-42-abcdef0123456789"' } },
      );
    };

    const res = await fetchMarketPlugins(
      { q: "azki", category: "companion", apiLevel: 5, page: 1, pageSize: 20, fetchImpl: mockFetch },
      "https://api.hobjl-shop.top",
    );
    assert.equal(res.status, "ok");
    assert.match(seenUrl, /\/v1\/plugins\/list\?/);
    assert.match(seenUrl, /api_level=5/);
    assert.equal(seenVersionHeader, "0.6.0");

    if (res.status === "ok") {
      assert.equal(res.data.revision, 42);
      assert.equal(res.data.etag, 'W/"plg-42-abcdef0123456789"');
      assert.equal(res.data.items.length, 1);
      const item = res.data.items[0];
      assert.equal(item.iconUrl, "https://api.hobjl-shop.top/v1/plugins/icon/plg_01");
      assert.equal(item.currentVersionId, "pv_01");
      assert.equal(item.version, "2.1.0");
      assert.equal(item.releaseSeq, 3);
      assert.equal(item.apiLevel, 5);
      assert.equal(item.runtime, "javascript");
      assert.equal(item.packageSize, 204800);
      assert.deepEqual(item.highRiskPermissions, ["install_extensions"]);
      assert.deepEqual(item.unknownPermissions, ["future.cap"]);
      assert.equal(item.resourceInstallStatus, "verified");
    }

    const res304 = await fetchMarketPlugins(
      { etag: 'W/"plg-42-abcdef0123456789"', fetchImpl: mockFetch },
      "https://api.hobjl-shop.top",
    );
    assert.equal(res304.status, "ok");
    if (res304.status === "ok") {
      assert.equal(res304.data.notModified, true);
    }
  });

  it("GET /v1/plugins/:id 正确解析截图对象、别名、versions.created_at 与 kill_switch 提示", async () => {
    const mockFetch: typeof fetch = async () =>
      makeJsonResponse({
        id: "plg_02",
        manifest_id: "com.demo.lyra",
        manifest_name: "LyraBridge",
        aliases: ["oldlyra"],
        display_name: "Lyra 桥接",
        summary: "摘要",
        description: "完整介绍",
        category: "watchface_tool",
        icon_url: "/v1/plugins/icon/plg_02",
        author: "作者甲",
        website: "https://example.org",
        source_repo_url: "https://github.com/demo/lyra",
        supported_models: ["xmb10p"],
        downloads: 50,
        created_at: 1720000000,
        updated_at: 1730000000,
        current_version: {
          id: "pv_02",
          release_seq: 2,
          version: "1.5.0",
          api_level: 4,
          runtime: "component",
          permissions: ["canopusconnect.send"],
          high_risk_perms: [],
          unknown_perms: [],
          install_extensions: [],
          resource_install_status: "declared",
          min_app_version: "0.6.0",
          package_size: 102400,
          sha256_plain: "b".repeat(64),
        },
        versions: [
          {
            id: "pv_02",
            plugin_id: "plg_02",
            release_seq: 2,
            version: "1.5.0",
            api_level: 4,
            runtime: "component",
            package_size: 102400,
            sha256_plain: "b".repeat(64),
            changelog: "修复连接",
            permissions: ["canopusconnect.send"],
            high_risk_perms: [],
            unknown_perms: [],
            install_extensions: [],
            created_at: 1730000000,
          },
        ],
        screenshots: [
          { id: "shot_1", url: "/v1/plugins/screenshot/shot_1", w: 400, h: 800, sort_order: 0 },
        ],
        kill_switch: { id: "ks_1", action: "disable", reason: "安全漏洞" },
      });

    const res = await fetchMarketPluginDetail("plg_02", {
      baseUrl: "https://api.hobjl-shop.top",
      fetchImpl: mockFetch,
    });
    assert.equal(res.status, "ok");
    if (res.status === "ok") {
      assert.deepEqual(res.data.aliases, ["oldlyra"]);
      assert.equal(res.data.screenshots.length, 1);
      assert.equal(
        res.data.screenshots[0].url,
        "https://api.hobjl-shop.top/v1/plugins/screenshot/shot_1",
      );
      assert.equal(res.data.versions[0].createdAt, 1730000000);
      assert.deepEqual(res.data.supportedModels, ["xmb10p"]);
      assert.equal(res.data.killSwitch?.reason, "安全漏洞");
    }
  });

  it("新版插件画廊保留混合尺寸和缩略图，明确清空后不回退到旧截图", async () => {
    const baseUrl = "https://example.invalid";
    const gallery = [
      { url: "/band", w: 212, h: 520, thumb_url: "/thumb" },
      { url: "/poster", w: 1080, h: 1080 },
      { url: "/wide", w: 1920, h: 1080 },
    ];
    for (const items of [gallery, []]) {
      const result = await fetchMarketPluginDetail("test", {
        baseUrl,
        fetchImpl: async () => makeJsonResponse({
          id: "test", gallery: items, screenshots: [{ url: "/old", w: 212, h: 520 }],
        }),
      });
      assert.equal(result.status, "ok");
      if (result.status === "ok") {
        assert.deepEqual(result.data.screenshots.map(item => item.url), items.map(item => baseUrl + item.url));
        if (items.length) assert.equal(result.data.screenshots[0].thumb_url, baseUrl + "/thumb");
      }
    }
  });

  it("POST /v1/plugins/:version_id/download 识别 403 plugin_kill_switched 及正常签名直链/回退链", async () => {
    const blockedFetch: typeof fetch = async () =>
      makeJsonResponse(
        { error: "plugin_kill_switched", message: "该插件已被平台停用：风险外链" },
        { status: 403 },
      );

    const blockedRes = await requestPluginDownloadManifest("pv_blocked", {
      fetchImpl: blockedFetch,
    });
    assert.equal(blockedRes.status, "kill_switched");
    if (blockedRes.status === "kill_switched") {
      assert.equal(blockedRes.code, "plugin_kill_switched");
      assert.equal(blockedRes.httpStatus, 403);
      assert.match(blockedRes.message, /风险外链/);
    }

    let sentBody = "";
    const okFetch: typeof fetch = async (_url, init) => {
      sentBody = String(init?.body ?? "");
      return makeJsonResponse({
        plugin_id: "plg_01",
        version_id: "pv_01",
        version: "2.1.0",
        release_seq: 3,
        api_level: 5,
        runtime: "javascript",
        sha256_plain: "c".repeat(64),
        size: 128809,
        alg: "AES-256-GCM",
        cipher_size: 128825,
        file_nonce: encryptedDownload.fileNonce,
        sha256_cipher: encryptedDownload.sha256Cipher,
        key_wrap: encryptedDownload.keyWrap,
        download_url: "https://api.hobjl-shop.top/v1/plugins/download/pv_01/file?sig=1",
        fallback_url: "https://api.hobjl-shop.top/v1/plugins/download/pv_01/file?exp=999&sig=abc&direct=1",
        expires_at: 1730000300,
      });
    };

    const okRes = await requestPluginDownloadManifest("pv_01", {
      deviceFp: "fp_abc",
      fetchImpl: okFetch,
    });
    assert.deepEqual(JSON.parse(sentBody), { device_fp: "fp_abc" });
    assert.equal(okRes.status, "ok");
    if (okRes.status === "ok") {
      assert.equal(okRes.data.sha256Plain, "c".repeat(64));
      assert.equal(okRes.data.alg, "AES-256-GCM");
      assert.equal(okRes.data.cipherSize, 128825);
      assert.equal(okRes.data.fileNonce, encryptedDownload.fileNonce);
      assert.equal(okRes.data.sha256Cipher, encryptedDownload.sha256Cipher);
      assert.deepEqual(okRes.data.keyWrap, encryptedDownload.keyWrap);
      assert.equal(okRes.data.downloadUrl, "https://api.hobjl-shop.top/v1/plugins/download/pv_01/file?sig=1");
      assert.equal(
        okRes.data.fallbackUrl,
        "https://api.hobjl-shop.top/v1/plugins/download/pv_01/file?exp=999&sig=abc&direct=1",
      );
      assert.equal(okRes.data.expiresAt, 1730000300);
    }
  });

  it("拒绝明文、残缺加密信息和伪造的包大小，识别升级提示", async () => {
    const manifest = { ...encryptedDownload, size: 64, sha256Plain: "a".repeat(64) };
    for (const invalid of [
      { size: 64, sha256Plain: manifest.sha256Plain },
      { ...manifest, sha256Cipher: "bad" }, { ...manifest, fileNonce: "" },
      { ...manifest, keyWrap: { ...manifest.keyWrap, salt: "" } },
      { ...manifest, keyWrap: { ...manifest.keyWrap, salt: btoa("s".repeat(32)) } },
      { ...manifest, cipherSize: "80" }, { ...manifest, cipherSize: 79 },
      { ...manifest, cipherSize: undefined, size: 128 * 1024 * 1024 + 1 },
    ]) {
      const res = await requestPluginDownloadManifest("v", { fetchImpl: async () => makeJsonResponse(invalid) });
      assert.equal(res.status, "error");
    }
    const upgrade = await requestPluginDownloadManifest("v", {
      fetchImpl: async () => makeJsonResponse({ error: "client_upgrade_required" }, { status: 426 }),
    });
    assert.equal(upgrade.status, "error");
    if (upgrade.status === "error") {
      assert.equal(upgrade.httpStatus, 426);
      assert.equal(upgrade.code, "client_upgrade_required");
      assert.equal(upgrade.message, "当前盘坊版本过旧，请先更新到最新版本后重试");
    }
  });

  it("集市请求仅接受当前版本，配套插件仍可指定已过审版本", async () => {
    const fetchImpl: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.require_current) {
        return makeJsonResponse({ error: "plugin_version_changed", message: "插件版本已变化" }, { status: 409 });
      }
      assert.deepEqual(body, {});
      return makeJsonResponse({ plugin_id: "demo", version_id: "v2", size: 64, ...encryptedDownload });
    };
    const stale = await requestPluginDownloadManifest("v2", { requireCurrent: true, fetchImpl });
    assert.equal(stale.status, "error");
    if (stale.status === "error") {
      assert.equal(stale.code, "plugin_version_changed");
      assert.equal(stale.httpStatus, 409);
    }
    const pinned = await requestPluginDownloadManifest("v2", { fetchImpl });
    assert.equal(pinned.status, "ok");
  });

  it("POST /v1/plugins/updates 与 GET /v1/plugins/runtime-assets / kill-switch 精确对齐服务端结构", async () => {
    let updatesReqBody = "";
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/plugins/updates")) {
        updatesReqBody = String(init?.body ?? "");
        return makeJsonResponse({
          updates: [
            {
              plugin_id: "plg_clock",
              manifest_id: "org.demo.clock",
              manifest_name: "ClockHelper",
              display_name: "时钟助手",
              version_id: "pv_new",
              release_seq: 4,
              version: "1.3.0",
              api_level: 5,
              runtime: "component",
              sha256_plain: "d".repeat(64),
              package_size: 40960,
              min_app_version: "0.6.0",
              changelog: "支持新机型",
            },
          ],
          kill_switch: {
            rule_version: 9,
            fetched_at: 1730001000,
            rules: [
              {
                id: "ks_09",
                rule_version: 9,
                match_type: "manifest_id",
                match_value: "org.bad.plugin",
                affected_versions: ["1.0.0"],
                action: "disable",
                reason: "发现异常行为",
                enabled: true,
                expires_at: null,
                created_at: 1730000000,
                updated_at: 1730000500,
              },
            ],
          },
        });
      }
      if (url.endsWith("/v1/plugins/kill-switch")) {
        return makeJsonResponse({
          rule_version: 10,
          fetched_at: 1730002000,
          rules: [],
        });
      }
      if (url.endsWith("/v1/plugins/runtime-assets")) {
        return makeJsonResponse({
          assets: [
            {
              id: "cpython-3.15.2-wasi",
              runtime: "python",
              version: "3.15.2",
              size: 15528008,
              sha256: "e".repeat(64),
              download_url: "https://api.hobjl-shop.top/app/models/cpython-3.15.2-wasi.wasm",
              fallback_url: "/app/models/cpython-3.15.2-wasi.wasm",
            },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    };

    const upRes = await checkMarketPluginUpdates(
      [{ manifestId: "org.demo.clock", manifestName: "ClockHelper", version: "1.2.0" }],
      { baseUrl: "https://api.hobjl-shop.top", fetchImpl: mockFetch },
    );
    assert.deepEqual(JSON.parse(updatesReqBody), {
      plugins: [
        {
          manifest_id: "org.demo.clock",
          manifest_name: "ClockHelper",
          version: "1.2.0",
        },
      ],
    });
    assert.equal(upRes.status, "ok");
    if (upRes.status === "ok") {
      assert.equal(upRes.data.ruleVersion, 9);
      assert.equal(upRes.data.updates.length, 1);
      assert.equal(upRes.data.updates[0].versionId, "pv_new");
      assert.equal(upRes.data.killSwitch.rules[0].matchType, "manifest_id");
    }

    const ksRes = await fetchPluginKillSwitch({
      baseUrl: "https://api.hobjl-shop.top",
      fetchImpl: mockFetch,
    });
    assert.equal(ksRes.status, "ok");
    if (ksRes.status === "ok") {
      assert.equal(ksRes.data.ruleVersion, 10);
    }

    const assetRes = await fetchMarketRuntimeAssets({
      baseUrl: "https://api.hobjl-shop.top",
      fetchImpl: mockFetch,
    });
    assert.equal(assetRes.status, "ok");
    if (assetRes.status === "ok") {
      assert.equal(assetRes.data.assets.length, 1);
      assert.equal(assetRes.data.cpython?.version, "3.15.2");
      assert.equal(assetRes.data.cpython?.sha256, "e".repeat(64));
      assert.equal(
        assetRes.data.cpython?.fallbackUrl,
        "https://api.hobjl-shop.top/app/models/cpython-3.15.2-wasi.wasm",
      );
    }
    assert.equal(
      resolvePluginAssetUrl("/v1/plugins/icon/plg_1", "https://api.hobjl-shop.top/"),
      "https://api.hobjl-shop.top/v1/plugins/icon/plg_1",
    );
  });
});

describe("Kill Switch 规则解析、匹配与在线同步桥接", () => {
  const rules: PluginKillSwitchRule[] = [
    {
      id: "r1",
      ruleVersion: 1,
      matchType: "manifest_id",
      matchValue: "ORG.BAD.APP",
      affectedVersions: ["1.0.0", "1.0.1"],
      action: "disable",
      reason: "特定版本存在风险",
      enabled: true,
      expiresAt: 2000,
    },
    {
      id: "r2",
      ruleVersion: 2,
      matchType: "manifest_name",
      matchValue: "legacyname",
      affectedVersions: null,
      action: "disable",
      reason: "旧名别名命中",
      enabled: true,
      expiresAt: null,
    },
    {
      id: "r3",
      ruleVersion: 3,
      matchType: "sha256",
      matchValue: "ABCDEF0123456789",
      affectedVersions: [],
      action: "block_install",
      reason: "哈希黑名单",
      enabled: true,
      expiresAt: null,
    },
    {
      id: "r4",
      ruleVersion: 4,
      matchType: "manifest_name",
      matchValue: "DisabledRuleTarget",
      affectedVersions: null,
      action: "disable",
      reason: "已关闭规则",
      enabled: false,
      expiresAt: null,
    },
  ];

  it("支持 manifest_id / manifest_name(含别名) / sha256 / affected_versions / expires_at 精确判定", () => {
    assert.equal(isKillSwitchRuleActive(rules[0], 1999), true);
    assert.equal(isKillSwitchRuleActive(rules[0], 2000), false);
    assert.equal(isKillSwitchRuleActive(rules[3], 1000), false);

    // manifest_id + affected_versions 命中
    const hit1 = matchKillSwitchRule(
      rules,
      { manifestId: "org.bad.app", manifestName: "SafeName", version: "1.0.1" },
      1500,
    );
    assert.equal(hit1?.id, "r1");

    // 非受影响版本不命中
    const missVer = matchKillSwitchRule(
      rules,
      { manifestId: "org.bad.app", manifestName: "SafeName", version: "1.0.2" },
      1500,
    );
    assert.equal(missVer, null);

    // 规则已过期不命中
    const missExpired = matchKillSwitchRule(
      rules,
      { manifestId: "org.bad.app", manifestName: "SafeName", version: "1.0.0" },
      2500,
    );
    assert.equal(missExpired, null);

    // aliases 命中
    const hitAlias = matchKillSwitchRule(
      rules,
      { manifestName: "NewName", aliases: ["LegacyName"], version: "2.0.0" },
      1500,
    );
    assert.equal(hitAlias?.id, "r2");

    // sha256 大小写不敏感命中
    const hitSha = matchKillSwitchRule(
      rules,
      { manifestName: "Any", sha256Plain: "abcdef0123456789", version: "9.9.9" },
      1500,
    );
    assert.equal(hitSha?.id, "r3");

    // 已关闭规则不命中
    const missDisabled = matchKillSwitchRule(
      rules,
      { manifestName: "DisabledRuleTarget", version: "1.0.0" },
      1500,
    );
    assert.equal(missDisabled, null);
  });

  it("SHA-256 disable 命中已安装插件的包摘要", () => {
    const sha = "aB".repeat(32);
    const plugin = makeInstalledPlugin({ packageSha256: sha, version: "2.0.0" });
    const rule = {
      ...rules[2],
      action: "disable" as const,
      matchValue: sha.toLowerCase(),
      affectedVersions: ["2.0.0"],
    };
    assert.deepEqual(evaluateInstalledPluginsKillSwitch([plugin], [rule], 1500).blockedPluginIds, [plugin.pluginId]);
    assert.deepEqual(evaluateInstalledPluginsKillSwitch([{ ...plugin, packageSha256: null }], [rule], 1500).blockedPluginIds, []);
    assert.deepEqual(evaluateInstalledPluginsKillSwitch([{ ...plugin, version: "2.0.1" }], [rule], 1500).blockedPluginIds, []);
    assert.deepEqual(evaluateInstalledPluginsKillSwitch([plugin], [{ ...rule, action: "block_install" }], 1500).blockedPluginIds, []);
  });

  it("evaluateInstalledPluginsKillSwitch 与 syncPluginUpdatesAndKillSwitch 优雅降级输出命中列表", async () => {
    const installed = [
      makeInstalledPlugin({ pluginId: "org.bad.app", name: "BadApp", version: "1.0.0", manifest: { ...makeInstalledPlugin().manifest, id: "org.bad.app", name: "BadApp" } }),
      makeInstalledPlugin({ pluginId: "org.good.app", name: "GoodApp", version: "2.0.0", manifest: { ...makeInstalledPlugin().manifest, id: "org.good.app", name: "GoodApp" } }),
    ];

    const evalRes = evaluateInstalledPluginsKillSwitch(installed, rules, 1500);
    assert.deepEqual(evalRes.blockedPluginIds, ["org.bad.app"]);
    assert.equal(evalRes.hits.length, 1);

    const state = await syncPluginUpdatesAndKillSwitch({
      installed,
      baseUrl: "https://api.hobjl-shop.top",
      fetchImpl: async () =>
        makeJsonResponse({
          updates: [],
          kill_switch: {
            rule_version: 12,
            fetched_at: 1500,
            rules: [
              {
                id: "ks_live",
                rule_version: 12,
                match_type: "manifest_id",
                match_value: "org.bad.app",
                affected_versions: null,
                action: "disable",
                reason: "远程封禁",
                enabled: true,
                expires_at: null,
              },
            ],
          },
        }),
    });

    assert.equal(state.source, "online");
    assert.equal(state.killSwitch.ruleVersion, 12);
    assert.equal(state.hits.length, 1);
    assert.equal(state.hits[0].pluginId, "org.bad.app");
  });

  it("旧请求晚到不会覆盖更新列表和离线停用规则，同版本按时间选取", async () => {
    const installed = [makeInstalledPlugin()];
    const response = (version: number, time: number) => makeJsonResponse({
      updates: [{ plugin_id: "demo", version_id: "v" + version, version: version + ".0.0" }],
      kill_switch: { rule_version: version, fetched_at: time, rules: [] },
    });
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    let saved: string | null = null;
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
      getItem: () => saved, setItem: (_key: string, value: string) => { saved = value; },
    } });
    try {
      let finish!: (res: Response) => void;
      const pending = new Promise<Response>(resolve => { finish = resolve; });
      const first = syncPluginUpdatesAndKillSwitch({ installed, fetchImpl: () => pending });
      await syncPluginUpdatesAndKillSwitch({ installed, fetchImpl: async () => response(30, 400) });
      finish(response(29, 500));
      const state = await first;
      assert.equal(state.updates[0].versionId, "v30");
      assert.equal(state.killSwitch.ruleVersion, 30);
      assert.equal(loadCachedKillSwitchSnapshot().ruleVersion, 30);
      const delayed = await syncPluginUpdatesAndKillSwitch({ installed, fetchImpl: async () => response(30, 300) });
      assert.equal(delayed.killSwitch.fetchedAt, 400);
      assert.equal(loadCachedKillSwitchSnapshot().fetchedAt, 400);
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else Reflect.deleteProperty(globalThis, "localStorage");
    }
  });

  it("201 个插件分批检查，后续批次失败保留上次完整结果和最新规则", async () => {
    const installed = Array.from({ length: 201 }, (_, i) => makeInstalledPlugin({
      manifest: { ...makeInstalledPlugin().manifest, id: "p" + i },
    }));
    const batches: number[] = [];
    let interrupt = false;
    const fetchImpl: typeof fetch = async (_url, init) => {
      if (!init?.body) throw new Error("offline");
      const items = JSON.parse(String(init.body)).plugins;
      batches.push(items.length);
      const last = items[0].manifest_id === "p200";
      if (interrupt && last) throw new Error("offline");
      return makeJsonResponse({
        updates: last ? [{ plugin_id: "p200", version_id: "v2", version: "2.0.0" }] : [],
        kill_switch: { rule_version: interrupt ? 33 : last ? 31 : 32, fetched_at: 500, rules: [] },
      });
    };
    const complete = await syncPluginUpdatesAndKillSwitch({ installed, fetchImpl });
    assert.deepEqual(batches, [200, 1]);
    assert.equal(complete.killSwitch.ruleVersion, 32);
    assert.deepEqual(complete.updates.map(u => u.pluginId), ["p200"]);
    interrupt = true;
    const partial = await syncPluginUpdatesAndKillSwitch({ installed, fetchImpl });
    assert.ok(partial.lastError);
    assert.equal(partial.killSwitch.ruleVersion, 33);
    assert.deepEqual(partial.updates, complete.updates);
  });
});
