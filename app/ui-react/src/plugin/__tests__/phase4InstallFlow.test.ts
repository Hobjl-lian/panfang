import { loadBundleCatalogue, pluginBundleStatus } from "../../app/bundleCatalogue.ts";
import { bundleKey } from "../bundleSpec.ts";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { pluginErrorText } from "../displayError.ts";
import {
  buildResourceInstallRequest,
  cancelCanopusQueueTask,
  clearStandalonePluginQueueState,
  clearTwoStageProgress,
  completeDirectTakeoverInstall,
  completeQueuedCanopusCompanionInstall,
  completeTwoStageCompanionInstall,
  dismissStandalonePluginQueueTask,
  getStandalonePluginQueueState,
  humanizePluginQueueError,
  subscribePluginQueueTaskEvents,
  decidePluginInstallOutcome,
  DEVICE_CODE_TO_DOWNLOAD_KEY,
  deviceCodeToDownloadKey,
  dispatchPluginResourceInstall,
  DOWNLOAD_KEY_TO_DEVICE_CODE,
  downloadKeyToDeviceCode,
  evaluatePurePluginCompatibility,
  getTwoStageInstallState,
  hasRealEntityPackage,
  isPlaceholderPluginVariantId,
  isPurePluginDeliveryProduct,
  mapResourceTypeForInstall,
  MAX_INSTALL_DATA_BYTES,
  normalizeResourcePluginExt,
  resolveCanopusExactFirmwares,
  resolveDownloadKey,
  serializeInstallData,
  startTwoStageProgress,
  waitForPluginQueueTask,
} from "../resourceInstallBridge.ts";
import {
  buildBundledResourcesPlan, bundleChoices, deriveBundleSelection, bundleStatusLabel,
  bundledDeviceInstallRollback,
  computeLockedDependencyIds,
  executeBundledInstallPlan,
  validateBundledPluginHealth,
  validateSelectedBundledDependencies,
} from "../bundledResources.ts";
import { Phase4InstallOverlayStore } from "../phase4OverlayStore.ts";
import { installPluginFromUrl } from "../pluginMarketApi.ts";
import { encryptedDownload } from "./encryptedDownload.ts";
import {
  confirmAndDispatchExternalFile,
  extractFileExtension,
  isReservedInstallExtension,
  isValidCustomInstallExtension,
  matchInstallExtensionPlugins,
  RESERVED_INSTALL_EXTENSIONS,
} from "../installExtensions.ts";
import {
  describeCanopusFirmwareStatus,
  isCanopusModule,
  selectFirmwareVariant,
} from "../../app/firmwareResources.ts";
import type {
  BundledResourceSpec,
  InstalledPluginInfo,
  ResourcePluginInstallConfig,
} from "../types.ts";

function mockQueueEvents() {
  type Subscribe = NonNullable<NonNullable<Parameters<typeof waitForPluginQueueTask>[2]>["subscribe"]>;
  type Listener = Parameters<Subscribe>[0];
  let setListener!: (listener: Listener) => void;
  const listener = new Promise<Listener>((resolve) => { setListener = resolve; });
  let onEvent: Listener | undefined;
  let unsubscribed = false;
  const subscribe: Subscribe = async (callback) => {
    onEvent = callback;
    setListener(callback);
    return () => {
      onEvent = undefined;
      unsubscribed = true;
    };
  };
  return {
    subscribe,
    listener,
    emit: (event: Parameters<Listener>[0]) => onEvent?.(event),
    isUnsubscribed: () => unsubscribed,
  };
}

function makePlugin(overrides: Partial<InstalledPluginInfo> = {}): InstalledPluginInfo {
  const baseManifest = {
    id: "com.demo.azki",
    name: "AzkiServer",
    icon: "icon.png",
    version: "1.0.0",
    description: "test",
    author: "tester",
    website: "",
    entry: "index.wasm",
    wasi_version: 2,
    api_level: 5,
    permissions: ["device"],
    install_extensions: [".azki", "DeckPack"],
    storage_dirs: true,
  };
  return {
    pluginId: "com.demo.azki",
    name: "AzkiServer",
    version: "1.0.0",
    apiLevel: 5,
    enabled: true,
    loaded: true,
    blocked: false,
    status: "running",
    ...overrides,
    manifest: {
      ...baseManifest,
      ...(overrides.manifest ?? {}),
    },
  };
}

describe("Phase 4：download_key 全量双向映射与 ResourceInstallRequest 转换器", () => {
  it("插件各版本机型下载键双向映射与地区后缀归一化", () => {
    const expectedPairs: Array<[string, string]> = [
      ["xmb9", "n66"],
      ["xmb9p", "n67"],
      ["xmb10", "o66"],
      ["xmb10nfc", "o66nfc"],
      ["xmb10p", "p67"],
      ["xmb11", "q66"],
      ["xmb11nfc", "q66nfc"],
      ["xmrw5", "o65"],
      ["xmrw5xring", "o65m"],
      ["xmrw6", "p65"],
      ["xmws3", "n62"],
      ["xmws4", "o62"],
      ["xmws4xring", "o62m"],
      ["xmws441", "o63"],
      ["xmws4sport", "n62s"],
      ["xmws5", "p62"],
      ["xmws541", "q63"],
      ["xmw5", "o61"],
    ];

    for (const [deviceCode, downloadKey] of expectedPairs) {
      assert.equal(DEVICE_CODE_TO_DOWNLOAD_KEY[deviceCode], downloadKey);
      assert.equal(DOWNLOAD_KEY_TO_DEVICE_CODE[downloadKey], deviceCode);
      assert.equal(deviceCodeToDownloadKey(deviceCode), downloadKey);
      assert.equal(downloadKeyToDeviceCode(downloadKey), deviceCode);
    }

    // 原始云端型号与地区/NFC/渠道后缀
    assert.equal(deviceCodeToDownloadKey("miwear.watch.p67tc"), "p67");
    assert.equal(deviceCodeToDownloadKey("miwear.watch.o66nfccn"), "o66nfc");
    assert.equal(deviceCodeToDownloadKey("miwear.watch.o66lj"), "o66");
    assert.equal(deviceCodeToDownloadKey("miwear.watch.o65mcn"), "o65m");
    assert.equal(deviceCodeToDownloadKey("mijia.watch.o62"), "o62");
    assert.equal(deviceCodeToDownloadKey("miwear.watch.p62lte"), "p62");
    assert.equal(deviceCodeToDownloadKey("小米手环 10 Pro"), "p67");

    // 显式 download_key 优先于当前设备代码
    assert.equal(
      resolveDownloadKey({
        explicitDownloadKey: "p67",
        deviceCode: "xmb10",
      }),
      "p67",
    );
    assert.equal(
      resolveDownloadKey({
        explicitDownloadKey: "xmb10p",
        deviceCode: "xmb9",
      }),
      "p67",
    );
    assert.equal(
      resolveDownloadKey({
        deviceCode: "xmb10p",
      }),
      "p67",
    );
  });

  it("具体设备型号优先于普通款名称，插件专用包不跨款", () => {
    for (const [model, code, key, other] of [
      ["miwear.watch.o63gl", "xmws441", "o63", "xmws4"],
      ["miwear.watch.q63", "xmws541", "q63", "xmws5"],
      ["miwear.watch.n62s", "xmws4sport", "n62s", "xmws3"],
      ["miwear.watch.o62m", "xmws4xring", "o62m", "xmws4"],
      ["miwear.watch.o61lte", "xmw5", "o61", "xmws5"],
      ["M2456B1", "xmb10nfc", "o66nfc", "xmb10"],
      ["M2617B1", "xmb11nfc", "q66nfc", "xmb11"],
    ]) {
      assert.equal(resolveDownloadKey({ deviceCode: other, deviceModel: model }), key);
      const env = {
        isDeviceConnected: true,
        vendor: "xiaomi" as const,
        xiaomiDeviceInfo: { model, productDevice: "", serialNumber: "", firmwareVersion: "1.0" },
      };
      assert.equal(evaluatePurePluginCompatibility({ supportedModels: [code] }, env).compatible, true);
      assert.equal(evaluatePurePluginCompatibility({ supportedModels: [other] }, env).compatible, false);
      assert.equal(evaluatePurePluginCompatibility({
        supportedModels: [other], exactFirmwares: ["1.0"],
      }, env).compatible, false);
    }
    assert.equal(resolveDownloadKey({ deviceCode: "xmws541", deviceModel: "Xiaomi Watch S5" }), "q63");
    assert.equal(resolveDownloadKey({ deviceCode: "xmb10nfc", deviceModel: "miwear.watch.o66" }), "o66nfc");
    assert.equal(resolveDownloadKey({ deviceCode: "xmb11nfc", deviceModel: "miwear.watch.q66cn" }), "q66nfc");
    assert.equal(deviceCodeToDownloadKey("Xiaomi Watch 5"), "o61");
    assert.equal(deviceCodeToDownloadKey("Xiaomi Watch S5 41mm"), "q63");
    assert.equal(deviceCodeToDownloadKey("xmws404"), null);
  });

  it("下载键尊重旧包兼容名单、同代手环和插件自定义键", () => {
    const request = {
      resourceId: "face", resourceName: "表盘", resourceKind: "watchface",
      deviceAddr: "11:22:33:44:55:66", deviceCode: "xmws441", explicitDownloadKey: "o62",
    };
    assert.throws(() => buildResourceInstallRequest(request), /不支持/);
    assert.equal(buildResourceInstallRequest({ ...request, compatibleDevices: ["xmws441"] }).downloadKey, "o62");
    assert.equal(buildResourceInstallRequest({
      ...request, deviceCode: "xmws541", resourceKind: "quickapp", explicitDownloadKey: "p62", compatibleDevices: ["xmws541"],
    }).downloadKey, "p62");
    for (const resourceKind of ["watchface", "quickapp", "native_bin"]) {
      assert.equal(buildResourceInstallRequest({
        ...request, deviceCode: "xmb11nfc", explicitDownloadKey: "q66", resourceKind,
      }).downloadKey, "q66");
    }
    assert.equal(buildResourceInstallRequest({ ...request, explicitDownloadKey: "custom" }).downloadKey, "custom");
    assert.throws(() => buildResourceInstallRequest({ ...request, resourceKind: "quickapp" }), /不支持/);
    assert.throws(() => buildResourceInstallRequest({ ...request, deviceCode: null }), /不支持/);
    assert.equal(buildResourceInstallRequest({
      ...request, deviceCode: "xmrw5xring", explicitDownloadKey: "o65", resourceKind: "quickapp",
    }).downloadKey, "o65");
    assert.throws(() => buildResourceInstallRequest({
      ...request, deviceCode: "xmws4", explicitDownloadKey: "o63",
    }), /不支持/);
    assert.throws(() => buildResourceInstallRequest({
      ...request, deviceCode: "xmws541", explicitDownloadKey: "p62",
    }), /不支持/);
  });

  it("ResourceInstallRequest 严格转换 quickapp→quick_app、阻断内部枚举泄漏、校验 JSON 与 16 KiB 上限", () => {
    assert.equal(mapResourceTypeForInstall("quickapp"), "quick_app");
    assert.equal(mapResourceTypeForInstall("quick_app"), "quick_app");
    assert.equal(mapResourceTypeForInstall("watchface"), "watchface");
    assert.equal(mapResourceTypeForInstall("firmware"), "firmware");
    assert.equal(mapResourceTypeForInstall("canopus_module"), "canopus");
    assert.equal(mapResourceTypeForInstall("res_pack"), "res_pack");
    // 绝不透传盘坊内部枚举
    assert.equal(mapResourceTypeForInstall("native_bin"), "other");
    assert.equal(mapResourceTypeForInstall("plugin_managed"), "other");

    const req = buildResourceInstallRequest({
      resourceId: "res_azki_1",
      resourceName: "AzkiDeck",
      resourceKind: "quickapp",
      deviceCode: "xmb10p",
      version: "2.0.0",
      versionCode: "20",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      isUpdate: true,
      data: { sku: "deck-pro", tier: 2 },
    });

    assert.ok(req.requestId.length > 0);
    assert.equal(req.provider, "PanfangMarket");
    assert.equal(req.resourceType, "quick_app");
    assert.equal(req.downloadKey, "p67");
    assert.equal(req.versionCode, 20);
    assert.equal(req.isUpdate, true);
    assert.equal(req.data, '{"sku":"deck-pro","tier":2}');

    // 默认 data 为 "null"
    assert.equal(serializeInstallData(undefined), "null");
    assert.equal(serializeInstallData(""), "null");

    // 非法 JSON 与超过 16 KiB 均抛出错误
    assert.throws(() => serializeInstallData("{bad-json"), /JSON/);
    assert.throws(
      () => serializeInstallData({ blob: "a".repeat(MAX_INSTALL_DATA_BYTES) }),
      /16 KiB/,
    );
  });
});

describe("Phase 4：ext.pluginInstall 5 种 outcome、fallbackMode 与交付模式分流", () => {
  const baseConfig: ResourcePluginInstallConfig = {
    deliveryMode: "plugin_authorized",
    pluginId: "com.demo.azki",
    pluginName: "AzkiServer",
    data: { sku: "1001" },
    fallbackMode: "block",
  };

  it("兼容服务端扁平 ext（fallbackMode=download）与 AstroBox 嵌套 ext.pluginInstall 结构", () => {
    const flat = normalizeResourcePluginExt({
      deliveryMode: "plugin_authorized",
      pluginId: "plg_azki",
      pluginName: "AzkiServer",
      installData: { sku: "a1" },
      fallbackMode: "download",
      bundledResources: [{ id: "dep_1", name: "底座", mode: "required" }],
    });
    assert.equal(flat.pluginInstall?.deliveryMode, "plugin_authorized");
    assert.equal(flat.pluginInstall?.fallbackMode, "fallback");
    assert.equal(flat.bundledResources.length, 1);

    const nested = normalizeResourcePluginExt({
      pluginInstall: {
        deliveryMode: "companion",
        pluginId: "plg_chaos",
        pluginName: "ChaosConnect",
        data: { channel: 2 },
        fallbackMode: "block",
        downloadKey: "p67",
      },
    });
    assert.equal(nested.pluginInstall?.deliveryMode, "companion");
    assert.equal(nested.pluginInstall?.fallbackMode, "block");
    assert.equal(nested.pluginInstall?.downloadKey, "p67");
  });

  it("完整覆盖 5 种 outcome（redeem / queued / pass / failed / unavailable）× fallbackMode 分流", () => {
    // 1. queued
    const dQueued = decidePluginInstallOutcome({ kind: "queued" }, baseConfig);
    assert.equal(dQueued.action, "queued");
    assert.equal(dQueued.shouldFallback, false);

    // 2. redeem
    const dRedeem = decidePluginInstallOutcome(
      { kind: "redeem", message: "请先输入兑换码激活" },
      baseConfig,
    );
    assert.equal(dRedeem.action, "redeem");
    assert.equal(dRedeem.needsRedeem, true);
    assert.equal(dRedeem.shouldFallback, false);
    assert.match(dRedeem.message, /兑换码/);

    // 3. pass: block vs fallback
    const dPassBlock = decidePluginInstallOutcome({ kind: "pass" }, baseConfig, {
      hasEntityPackage: true,
    });
    assert.equal(dPassBlock.action, "blocked");
    assert.equal(dPassBlock.shouldFallback, false);

    const dPassFallback = decidePluginInstallOutcome(
      { kind: "pass" },
      { ...baseConfig, fallbackMode: "fallback" },
      { hasEntityPackage: true },
    );
    assert.equal(dPassFallback.action, "fallback");
    assert.equal(dPassFallback.shouldFallback, true);

    // plugin_generated 无实体包时，即便 fallbackMode=fallback 也不得错误回退原生下载
    const dPassNoPkg = decidePluginInstallOutcome(
      { kind: "pass" },
      { ...baseConfig, deliveryMode: "plugin_generated", fallbackMode: "fallback" },
      { hasEntityPackage: false },
    );
    assert.equal(dPassNoPkg.action, "blocked");
    assert.equal(dPassNoPkg.shouldFallback, false);

    // 4. unavailable: block vs fallback
    const dUnavailBlock = decidePluginInstallOutcome(
      { kind: "unavailable", reason: "missing" },
      baseConfig,
      { hasEntityPackage: true },
    );
    assert.equal(dUnavailBlock.action, "blocked");
    assert.equal(dUnavailBlock.unavailableReason, "missing");

    const dUnavailFallback = decidePluginInstallOutcome(
      { kind: "unavailable", reason: "disabled" },
      { ...baseConfig, fallbackMode: "fallback" },
      { hasEntityPackage: true },
    );
    assert.equal(dUnavailFallback.action, "fallback");
    assert.equal(dUnavailFallback.shouldFallback, true);

    // 5. failed: 永不静默回退；fallback+有实体包时仅暴露 canOfferManualFallback
    const dFailedBlock = decidePluginInstallOutcome(
      { kind: "failed", message: "服务器鉴权超时" },
      baseConfig,
      { hasEntityPackage: true },
    );
    assert.equal(dFailedBlock.action, "failed");
    assert.equal(dFailedBlock.shouldFallback, false);
    assert.equal(dFailedBlock.canOfferManualFallback, false);

    const dFailedFallback = decidePluginInstallOutcome(
      { kind: "failed", message: "服务器鉴权超时" },
      { ...baseConfig, fallbackMode: "fallback" },
      { hasEntityPackage: true },
    );
    assert.equal(dFailedFallback.action, "failed");
    assert.equal(dFailedFallback.shouldFallback, false);
    assert.equal(dFailedFallback.canOfferManualFallback, true);
  });

  it("dispatchPluginResourceInstall 支持 Azki Server 式接管调用与未装/停用本地预检", async () => {
    const installed = [makePlugin()];
    let capturedDownloadKey = "";

    const { request, decision } = await dispatchPluginResourceInstall({
      config: baseConfig,
      resourceId: "res_azki",
      resourceName: "AzkiDeck",
      resourceKind: "quickapp",
      deviceAddr: "11:22:33:44:55:66",
      deviceCode: "xmb10p",
      installedPlugins: installed,
      invoker: async ({ request: req }) => {
        capturedDownloadKey = req.downloadKey;
        return { kind: "redeem", message: "请在 Azki 插件内完成绑定" };
      },
    });

    assert.equal(request.resourceType, "quick_app");
    assert.equal(capturedDownloadKey, "p67");
    assert.equal(decision.action, "redeem");

    // 停用插件命中 unavailable(disabled)
    const disabledRes = await dispatchPluginResourceInstall({
      config: baseConfig,
      resourceId: "res_azki",
      resourceName: "AzkiDeck",
      resourceKind: "quickapp",
      deviceAddr: "11:22:33:44:55:66",
      deviceCode: "xmb10p",
      installedPlugins: [makePlugin({ enabled: false })],
    });
    assert.equal(disabledRes.decision.action, "blocked");
    assert.equal(disabledRes.decision.unavailableReason, "disabled");
  });
});

describe("Phase 4：ext.bundledResources DAG 拓扑排序、去重、环检测与失败回退", () => {
  it("按资源 ID 去重、recommend 遇 required 自动升级、按严格拓扑顺序排序", () => {
    const specs: BundledResourceSpec[] = [
      { id: "app_ui", name: "前端面板", mode: "required", dependencies: ["core_lib", "shared_icon"] },
      { id: "core_lib", name: "核心底座", mode: "recommend", dependencies: ["shared_icon"] },
      // 重复出现 core_lib 且为 required -> 去重并提升为 required
      { id: "core_lib", name: "核心底座", mode: "required" },
      { id: "shared_icon", name: "公共图标包", mode: "required" },
      { id: "extra_theme", name: "推荐主题", mode: "recommend" },
    ];

    const plan = buildBundledResourcesPlan("root_app", specs);
    assert.equal(plan.ok, true);
    assert.equal(plan.cyclePath, null);
    assert.ok(plan.dedupedCount >= 1);

    const ids = plan.ordered.map((n) => n.id);
    assert.equal(new Set(ids).size, ids.length); // 严格去重
    // 依赖项必须严格排在依赖者前面
    assert.ok(ids.indexOf("shared_icon") < ids.indexOf("core_lib"));
    assert.ok(ids.indexOf("core_lib") < ids.indexOf("app_ui"));
    assert.ok(ids.indexOf("shared_icon") < ids.indexOf("app_ui"));

    const coreNode = plan.ordered.find((n) => n.id === "core_lib");
    assert.equal(coreNode?.mode, "required");
    assert.equal(coreNode?.isRequired, true);
  });

  it("检测自环、主资源回环与多节点循环依赖，直接报错阻断不死循环", () => {
    // 1. 自环 A -> A
    const selfLoop = buildBundledResourcesPlan("root", [
      { id: "A", mode: "required", dependencies: ["A"] },
    ]);
    assert.equal(selfLoop.ok, false);
    assert.deepEqual(selfLoop.cyclePath, ["A", "A"]);

    // 2. 主资源回环 root -> A -> root
    const rootLoop = buildBundledResourcesPlan("root", [
      { id: "A", mode: "required", dependencies: ["root"] },
    ]);
    assert.equal(rootLoop.ok, false);
    assert.deepEqual(rootLoop.cyclePath, ["root", "A", "root"]);

    // 3. 多节点环 A -> B -> C -> A（通过 lookupNested 展开）
    const nestedMap: Record<string, BundledResourceSpec[]> = {
      A: [{ id: "B", mode: "required" }],
      B: [{ id: "C", mode: "required" }],
      C: [{ id: "A", mode: "required" }],
    };
    const multiLoop = buildBundledResourcesPlan(
      "root",
      [{ id: "A", mode: "required" }],
      (id) => nestedMap[id],
    );
    assert.equal(multiLoop.ok, false);
    assert.deepEqual(multiLoop.cyclePath, ["A", "B", "C", "A"]);
    assert.match(multiLoop.error ?? "", /循环依赖/);
  });

  it("P1-6：必选依赖只在同一任务成功后放行后续依赖和主资源", async () => {
    const plan = buildBundledResourcesPlan("root", [
      { id: "base", name: "底座", mode: "required" },
      { id: "next", name: "后续依赖", mode: "required", dependencies: ["base"] },
    ]);
    const queue = mockQueueEvents();
    const installed: string[] = [];
    const execution = executeBundledInstallPlan({
      plan,
      installNode: async (node) => {
        installed.push(node.id);
        if (node.id === "next") return { ok: true };
        const { terminal } = await waitForPluginQueueTask(
          async () => ({ taskId: "base-task" }),
          (result) => result.taskId,
          { subscribe: queue.subscribe },
        );
        assert.ok(terminal);
        return { ok: terminal.ok, error: terminal.message };
      },
    });
    const emit = await queue.listener;
    emit({ taskId: "base-task", status: "queued" });
    emit({ taskId: "unrelated-task", status: "completed" });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(installed, ["base"]);
    assert.equal(queue.isUnsubscribed(), false);
    emit({ taskId: "base-task", status: "succeeded" });
    assert.equal((await execution).ok, true);
    assert.deepEqual(installed, ["base", "next"]);
    assert.equal(queue.isUnsubscribed(), true);
  });

  it("慢速传输与断线等待保留原任务，等待设备回执后才可释放", async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const queue = mockQueueEvents();
    const active: (string | null)[] = [];
    const task = waitForPluginQueueTask(async () => "job", value => value, {
      subscribe: queue.subscribe, onTask: id => active.push(id),
    });
    const emit = await queue.listener;
    await new Promise<void>(resolve => setImmediate(resolve));
    emit({ taskId: "job", status: "installing", progress: 0.2 });
    t.mock.timers.tick(120_000);
    emit({ taskId: "job", status: "installing", progress: 0.4 });
    t.mock.timers.tick(120_000);
    emit({ taskId: "job", status: "waiting_device" });
    t.mock.timers.tick(120_000);
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.deepEqual(active, ["job"]);
    emit({ taskId: "job", status: "succeeded", moduleId: "clock", rebootRequired: true });
    const { terminal } = await task;
    assert.equal(terminal?.ok, true);
    assert.equal(terminal?.moduleId, "clock");
    assert.equal(terminal?.rebootRequired, true);
    assert.deepEqual(active, ["job", null]);
    assert.equal(queue.isUnsubscribed(), true);
  });

  it("不同依赖路径声明的最低版本取较高值", () => {
    const plan = buildBundledResourcesPlan("root", [
      { id: "helper", mode: "required", minVersion: "2.8", versionCode: 9 },
      { id: "app", mode: "required" },
    ], id => id === "app" ? [{ id: "helper", mode: "required", minVersion: "2.10", versionCode: 10 }] : []);
    assert.equal(plan.ok, true);
    assert.deepEqual(plan.ordered.map(node => node.id), ["helper", "app"]);
    assert.equal(plan.ordered[0].minVersion, "2.10");
    assert.equal(plan.ordered[0].versionCode, 10);
  });

  it("P1-6：保留原有安装，取消失败及无卸载能力的插件不计入回退", async () => {
    const plan = buildBundledResourcesPlan("root", [
      { id: "app", name: "既有快应用", mode: "required" },
      { id: "dial", name: "既有表盘", mode: "required" },
      { id: "queue", name: "Canopus 模块", mode: "required" },
      { id: "plugin", name: "插件接管资源", mode: "required" },
      { id: "failure", name: "安装失败项", mode: "required", dependencies: ["app", "dial", "queue", "plugin"] },
    ]);
    const installSnapshot = new Set(["com.demo.app", "12345"]);
    const uninstalled: string[] = [];
    const cancelCalls: string[] = [];
    const result = await executeBundledInstallPlan({
      plan,
      installNode: async (node) => {
        switch (node.id) {
          case "app":
          case "dial": {
            const id = node.id === "app" ? "com.demo.app" : "12345";
            const rollback = bundledDeviceInstallRollback(installSnapshot, id, async () => {
              uninstalled.push(id);
            });
            assert.equal(rollback, undefined);
            return { ok: true, rollback };
          }
          case "queue":
            return { ok: true, rollback: () => cancelCanopusQueueTask("q-1", async (command, args) => {
              assert.equal(command, "plugin_cancel_queue_task");
              cancelCalls.push(args.taskId);
              return false;
            }) };
          case "plugin":
            return { ok: true, rollback: async () => "插件资源已保留，请手动处理" };
          default:
            return { ok: false, error: "安装失败" };
        }
      },
    });
    assert.equal(result.ok, false);
    assert.deepEqual(cancelCalls, ["q-1"]);
    assert.deepEqual(uninstalled, []);
    assert.deepEqual(result.rolledBackIds, []);
    assert.equal(result.items.find((item) => item.id === "queue")?.status, "retained");
    assert.equal(result.items.find((item) => item.id === "plugin")?.status, "retained");
  });

  it("required 失败中止主资源并逆序回退已装项；recommend 失败不阻断主资源", async () => {
    const plan = buildBundledResourcesPlan("root_app", [
      { id: "step2", name: "第二项", mode: "required", dependencies: ["step1"] },
      { id: "step1", name: "第一项", mode: "required" },
      { id: "rec1", name: "推荐项", mode: "recommend" },
    ]);
    assert.equal(plan.ok, true);

    const rolledBack: string[] = [];
    const failReq = await executeBundledInstallPlan({
      plan,
      selectedRecommendIds: new Set(["rec1"]),
      installNode: async (node) => {
        if (node.id === "step2") return { ok: false, error: "蓝牙断开" };
        return { ok: true, rollback: async () => { rolledBack.push(node.id); } };
      },
    });
    assert.equal(failReq.ok, false);
    assert.equal(failReq.abortedBeforeRoot, true);
    assert.deepEqual(rolledBack, ["step1"]);
    assert.equal(failReq.items.find((i) => i.id === "step1")?.status, "rolled_back");
    assert.equal(failReq.items.find((i) => i.id === "step2")?.status, "failed");

    // recommend 失败不阻断主资源
    const failRec = await executeBundledInstallPlan({
      plan,
      selectedRecommendIds: new Set(["rec1"]),
      installNode: async (node) => {
        if (node.id === "rec1") return { ok: false, error: "推荐包超时" };
        return { ok: true };
      },
    });
    assert.equal(failRec.ok, true);
    assert.equal(failRec.abortedBeforeRoot, false);
    assert.equal(failRec.items.find((i) => i.id === "rec1")?.status, "failed");

    // 健康预检识别被 Kill Switch 封禁和版本过低的插件
    const pluginPlan = buildBundledResourcesPlan("root_app", [
      {
        id: "p_dep",
        name: "伴侣插件",
        kind: "plugin",
        mode: "required",
        pluginId: "com.demo.azki",
        minVersion: "2.0.0",
      },
    ]);
    const issues = validateBundledPluginHealth(pluginPlan.ordered, [makePlugin({ version: "1.0.0" })]);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].severity, "blocking");
    assert.match(issues[0].reason, /低于要求/);
  });
});

describe("Phase 4：install_extensions 自定义后缀匹配与保留后缀过滤", () => {
  it("准确拦截全部平台保留后缀，防止被第三方插件抢占", () => {
    for (const reserved of [
      "abp",
      ".abp",
      ".BIN",
      "rpk",
      "mwz",
      "canopus",
      "crpack",
      "face",
      "zip",
      "pkg",
      "abtheme",
    ]) {
      assert.equal(isReservedInstallExtension(reserved), true);
      assert.equal(isValidCustomInstallExtension(reserved), false);
    }
    assert.equal(RESERVED_INSTALL_EXTENSIONS.size, 10);
    assert.equal(isValidCustomInstallExtension(".my_pack-2"), true);
    assert.equal(isValidCustomInstallExtension("..bad"), false);
    assert.equal(extractFileExtension("/sdcard/Download/demo.DeckPack"), "deckpack");
  });

  it("支持多插件匹配、大小写/前导点兼容，并过滤停用/封禁/低 API/禁用 storage_dirs 插件", () => {
    const plugins: InstalledPluginInfo[] = [
      makePlugin({
        pluginId: "p1",
        name: "插件一",
        manifest: { ...makePlugin().manifest, install_extensions: [".azki", ".bin"] },
      }),
      makePlugin({
        pluginId: "p2",
        name: "插件二",
        manifest: { ...makePlugin().manifest, install_extensions: ["AZKI"] },
      }),
      makePlugin({
        pluginId: "p3_disabled",
        name: "停用插件",
        enabled: false,
        manifest: { ...makePlugin().manifest, install_extensions: ["azki"] },
      }),
      makePlugin({
        pluginId: "p4_api3",
        name: "老版本插件",
        apiLevel: 3,
        manifest: { ...makePlugin().manifest, api_level: 3, install_extensions: ["azki"] },
      }),
      makePlugin({
        pluginId: "p5_nostorage",
        name: "无存储插件",
        manifest: { ...makePlugin().manifest, storage_dirs: false, install_extensions: ["azki"] },
      }),
    ];

    const hits = matchInstallExtensionPlugins("my_theme.AZKI", plugins);
    assert.deepEqual(
      hits.map((h) => h.plugin.pluginId),
      ["p1", "p2"],
    );

    // Kill Switch 封禁 p2 后仅剩 p1
    const filtered = matchInstallExtensionPlugins("my_theme.azki", plugins, new Set(["p2"]));
    assert.deepEqual(
      filtered.map((h) => h.plugin.pluginId),
      ["p1"],
    );

    // 即使 p1 强行声明了 .bin，保留后缀仍绝不匹配
    const reservedHits = matchInstallExtensionPlugins("watchface.bin", plugins);
    assert.equal(reservedHits.length, 0);
  });
});

describe("Phase 4：canopus_module 识别与精确固件匹配", () => {
  it("支持 canopus_module 精确固件匹配并在固件不符时明确阻断", () => {
    const band10Pro = {
      model: "miwear.watch.p67cn",
      productDevice: "小米手环 10 Pro",
      firmwareVersion: "2.3.10",
      serialNumber: "",
    };
    const res = { resource_kind: "canopus_module" as const };
    assert.equal(isCanopusModule(res), true);

    const variants = [
      {
        id: "c_hit",
        resource_kind: "canopus_module" as const,
        device_code: "xmb10p",
        firmware_version: "2.3.10",
      },
    ];

    const matched = selectFirmwareVariant(res, variants, band10Pro, true, "xiaomi");
    assert.equal(matched.variant?.id, "c_hit");
    assert.equal(matched.reason, null);

    const matchedSummary = describeCanopusFirmwareStatus(res, variants, band10Pro, true, "xiaomi");
    assert.equal(matchedSummary.isCanopus, true);
    assert.equal(matchedSummary.status, "matched");

    const mismatch = describeCanopusFirmwareStatus(
      res,
      variants,
      { ...band10Pro, firmwareVersion: "2.3.99" },
      true,
      "xiaomi",
    );
    assert.equal(mismatch.status, "mismatch");
    assert.match(mismatch.detail ?? "", /2\.3\.99/);
  });
});

describe("Phase 4 终审阻塞项回归测试（P1-4 / P1-5 / P1-6 / P1-8 / 暂存清理）", () => {
  it("P1-4：付费两段式安装完整保留 companionTakeover 并推进两阶段状态至完成/运行态", async () => {
    clearTwoStageProgress();
    const ext = normalizeResourcePluginExt({
      pluginInstall: {
        deliveryMode: "companion",
        pluginId: "com.demo.azki",
        pluginName: "AzkiServer",
        data: { paidProductId: "prod_paid_99" },
        fallbackMode: "block",
      },
    });
    assert.ok(ext.pluginInstall);
    assert.equal(ext.pluginInstall.deliveryMode, "companion");

    startTwoStageProgress({
      resourceId: "prod_paid_99",
      resourceName: "付费原生伴侣包",
      deliveryMode: "companion",
      pluginName: ext.pluginInstall.pluginName,
      phase: "stage1_installing",
      detail: "正在执行第一阶段底座安装…",
    });
    assert.equal(getTwoStageInstallState()?.phase, "stage1_installing");

    // 底座完成后触发第二阶段伴侣插件下发
    let stage2Called = false;
    const stage2Res = await completeTwoStageCompanionInstall({
      config: ext.pluginInstall,
      resourceId: "prod_paid_99",
      resourceName: "付费原生伴侣包",
      resourceKind: "native_bin",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      installedPlugins: [makePlugin()],
      invoker: async ({ request }) => {
        stage2Called = true;
        assert.equal(request.resourceId, "prod_paid_99");
        assert.equal(request.downloadKey, "p67");
        return { kind: "queued", taskId: "paid-stage2-task" };
      },
    });
    assert.equal(stage2Called, true);
    assert.equal(stage2Res.decision.action, "queued");
    assert.equal(getTwoStageInstallState()?.phase, "stage2_running");
    assert.equal(getTwoStageInstallState()?.taskId, "paid-stage2-task");

    // redeem 保留待确认 并触发 redeem 回调
    let redeemCaptured = "";
    await completeTwoStageCompanionInstall({
      config: ext.pluginInstall,
      resourceId: "prod_paid_99",
      resourceName: "付费原生伴侣包",
      resourceKind: "native_bin",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      installedPlugins: [makePlugin()],
      invoker: async () => ({ kind: "redeem", message: "请在伴侣插件中激活" }),
      onRedeem: (d) => {
        redeemCaptured = d.message;
      },
    });
    assert.equal(getTwoStageInstallState()?.phase, "stage2_handed_off");
    const fallback = await completeTwoStageCompanionInstall({
      config: { ...ext.pluginInstall, fallbackMode: "fallback" },
      resourceId: "prod_paid_99", resourceName: "付费原生伴侣包", resourceKind: "native_bin",
      deviceAddr: "AA:BB:CC:DD:EE:FF", deviceCode: "xmb10p", installedPlugins: [makePlugin()],
      invoker: async () => ({ kind: "pass" }),
    });
    assert.equal(fallback.decision.action, "fallback");
    assert.equal(fallback.state?.phase, "stage2_handed_off");
    assert.match(redeemCaptured, /激活/);
    clearTwoStageProgress();
  });

  describe("P1-4：伴侣插件省略第二阶段任务 ID", () => {
    const config = {
      deliveryMode: "companion",
      pluginId: "com.demo.azki",
      pluginName: "AzkiServer",
      data: null,
      fallbackMode: "block",
    } as const;
    const resource = { resourceId: "paid-canopus", resourceName: "付费 Canopus" };
    const options = {
      ...resource,
      config,
      resourceKind: "canopus_module",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      installedPlugins: [makePlugin()],
    };

    it("付费直装缺少唯一任务或插件要求兑换、回退时均保留待确认", async () => {
      for (const outcome of [{ kind: "queued" }, { kind: "redeem", message: "继续激活" }, { kind: "pass" }] as const) {
        const queue = mockQueueEvents();
        try {
          const result = await completeDirectTakeoverInstall({
            ...options, moduleDeliveryId: "delivery", hasEntityPackage: false,
            config: { ...config, deliveryMode: "plugin_generated" },
            subscribe: queue.subscribe, invoker: async () => outcome,
          });
          assert.equal(result.state?.phase, "stage2_handed_off");
          assert.match(result.state?.detail ?? "", /待确认/);
        } finally { clearTwoStageProgress(); }
      }
    });

    it("返回 taskId 时提前回放早到失败终态，且不受同插件旧任务干扰", async () => {
      const queue = mockQueueEvents();
      startTwoStageProgress({ ...resource, ...config });
      try {
        const result = await completeTwoStageCompanionInstall({
          ...options,
          subscribe: queue.subscribe,
          invoker: async () => {
            // 同插件、同资源的旧任务成功先到，当前任务失败随后在返回前到达
            queue.emit({ taskId: "old-task", plugin: config.pluginId, status: "succeeded" });
            queue.emit({ taskId: "curr-task", plugin: config.pluginId, status: "failed", error: "伴侣模块下发失败" });
            return { kind: "queued", taskId: "curr-task" };
          },
        });
        assert.equal(result.decision.action, "queued");
        assert.equal(result.state?.phase, "failed");
        assert.equal(getTwoStageInstallState()?.taskId, "curr-task");
        assert.equal(getTwoStageInstallState()?.error, "伴侣模块下发失败");
        assert.equal(queue.isUnsubscribed(), true);
      } finally {
        clearTwoStageProgress();
      }
    });

    it("返回 taskId 后仅接受精确匹配该 taskId 的终态，忽略同插件其他任务", async () => {
      const queue = mockQueueEvents();
      startTwoStageProgress({ ...resource, ...config });
      try {
        await completeTwoStageCompanionInstall({
          ...options,
          subscribe: queue.subscribe,
          invoker: async () => ({ kind: "queued", taskId: "curr-task" }),
        });
        assert.equal(getTwoStageInstallState()?.phase, "stage2_running");
        assert.equal(getTwoStageInstallState()?.taskId, "curr-task");
        queue.emit({ taskId: "other-task", plugin: config.pluginId, status: "succeeded" });
        queue.emit({ taskId: "unmarked-task", status: "succeeded" });
        queue.emit({ plugin: config.pluginName, status: "succeeded" });
        assert.equal(getTwoStageInstallState()?.phase, "stage2_running");
        assert.equal(queue.isUnsubscribed(), false);

        queue.emit({ taskId: "curr-task", plugin: config.pluginName, status: "succeeded" });
        assert.equal(getTwoStageInstallState()?.phase, "completed");
        assert.equal(queue.isUnsubscribed(), true);
      } finally {
        clearTwoStageProgress();
      }
    });

    it("省略 taskId 时进入可关闭的 stage2_handed_off 并立即注销监听，绝不因旧任务误报完成", async () => {
      const queue = mockQueueEvents();
      startTwoStageProgress({ ...resource, ...config });
      try {
        const result = await completeTwoStageCompanionInstall({
          ...options,
          subscribe: queue.subscribe,
          invoker: async () => {
            queue.emit({ taskId: "old-retry-task", plugin: config.pluginId, status: "succeeded" });
            return { kind: "queued" };
          },
        });
        assert.equal(result.decision.action, "queued");
        assert.equal(result.state?.phase, "stage2_handed_off");
        assert.equal(getTwoStageInstallState()?.taskId, null);
        assert.equal(queue.isUnsubscribed(), true);

        // 后续任何同插件旧任务或无关任务事件都不会把卡片误改为 completed
        queue.emit({ taskId: "old-retry-task-2", plugin: config.pluginId, status: "succeeded" });
        assert.equal(getTwoStageInstallState()?.phase, "stage2_handed_off");
      } finally {
        clearTwoStageProgress();
      }
    });

    it("直接接管省略 taskId 时自动进入可关闭 stage2_handed_off，不卡在不可关闭加载态", () => {
      try {
        const directWithoutId = startTwoStageProgress({
          resourceId: "direct-res-1",
          resourceName: "直接接管资源",
          deliveryMode: "plugin_generated",
          pluginId: config.pluginId,
          pluginName: config.pluginName,
          phase: "stage2_running",
          taskId: null,
        });
        assert.equal(directWithoutId.phase, "stage2_handed_off");
        assert.equal(directWithoutId.taskId, null);

        const directWithId = startTwoStageProgress({
          resourceId: "direct-res-2",
          resourceName: "直接接管资源 2",
          deliveryMode: "plugin_generated",
          pluginId: config.pluginId,
          pluginName: config.pluginName,
          phase: "stage2_running",
          taskId: "direct-task-2",
        });
        assert.equal(directWithId.phase, "stage2_running");
        assert.equal(directWithId.taskId, "direct-task-2");
      } finally {
        clearTwoStageProgress();
      }
    });

    it("直接接管在派发返回前收到早到 failed 事件时立刻回放失败并注销监听", async () => {
      const queue = mockQueueEvents();
      try {
        const res = await completeDirectTakeoverInstall({
          config: { ...config, deliveryMode: "plugin_generated" },
          resourceId: "direct-early-res",
          resourceName: "直接接管早到失败",
          resourceKind: "watchface",
          deviceAddr: "AA:BB:CC:DD:EE:FF",
          deviceCode: "xmb10p",
          hasEntityPackage: false,
          installedPlugins: [makePlugin()],
          subscribe: queue.subscribe,
          invoker: async () => {
            queue.emit({ taskId: "direct-early-task", plugin: config.pluginId, status: "failed", error: "同步失败" });
            return { kind: "queued", taskId: "direct-early-task" };
          },
        });
        assert.equal(res.decision.action, "queued");
        assert.equal(res.state?.phase, "failed");
        assert.equal(getTwoStageInstallState()?.error, "同步失败");
        assert.equal(queue.isUnsubscribed(), true);
      } finally {
        clearTwoStageProgress();
      }
    });

    it("直接接管与伴侣插件在 stage2_running 超时后自动进入可关闭 failed 状态", async () => {
      const queue = mockQueueEvents();
      try {
        const res = await completeDirectTakeoverInstall({
          config: { ...config, deliveryMode: "plugin_generated" },
          resourceId: "direct-timeout-res",
          resourceName: "直接接管超时",
          resourceKind: "watchface",
          deviceAddr: "AA:BB:CC:DD:EE:FF",
          deviceCode: "xmb10p",
          hasEntityPackage: false,
          installedPlugins: [makePlugin()],
          subscribe: queue.subscribe,
          timeoutMs: 15,
          invoker: async () => ({ kind: "queued", taskId: "direct-timeout-task" }),
        });
        assert.equal(res.state?.phase, "stage2_running");
        await new Promise((r) => setTimeout(r, 35));
        assert.equal(getTwoStageInstallState()?.phase, "failed");
        assert.match(getTwoStageInstallState()?.error ?? "", /超时/);
        assert.equal(queue.isUnsubscribed(), true);
      } finally {
        clearTwoStageProgress();
      }
    });

    it("全局监听先收到直接接管 succeeded 时立即清理计时器，超时后不得把 completed 覆写为 failed", async () => {
      const listeners: Array<(event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => void> = [];
      let dedicatedUnsubscribed = false;
      const dualSubscribe = async (
        cb: (event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => void,
      ) => {
        listeners.push(cb);
        const isDedicated = listeners.length > 1;
        return () => {
          const idx = listeners.indexOf(cb);
          if (idx >= 0) listeners.splice(idx, 1);
          if (isDedicated) dedicatedUnsubscribed = true;
        };
      };
      const emitBoth = (event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => {
        for (const cb of [...listeners]) cb(event);
      };

      const unsubGlobal = await subscribePluginQueueTaskEvents(undefined, dualSubscribe);
      try {
        const res = await completeDirectTakeoverInstall({
          config: { ...config, deliveryMode: "plugin_generated" },
          resourceId: "direct-dual-res",
          resourceName: "直接接管双监听",
          resourceKind: "watchface",
          deviceAddr: "AA:BB:CC:DD:EE:FF",
          deviceCode: "xmb10p",
          hasEntityPackage: false,
          installedPlugins: [makePlugin()],
          subscribe: dualSubscribe,
          timeoutMs: 20,
          invoker: async () => ({ kind: "queued", taskId: "direct-dual-task" }),
        });
        assert.equal(res.state?.phase, "stage2_running");

        // 全局监听排在第一位先收到 succeeded，将状态置为 completed 并立即清理专属监听与计时器
        emitBoth({ taskId: "direct-dual-task", plugin: config.pluginId, status: "succeeded" });
        assert.equal(getTwoStageInstallState()?.phase, "completed");
        assert.equal(dedicatedUnsubscribed, true);

        // 等待超过 timeoutMs 后仍必须保持 completed，不得被覆写为 failed
        await new Promise((r) => setTimeout(r, 45));
        assert.equal(getTwoStageInstallState()?.phase, "completed");
        assert.equal(getTwoStageInstallState()?.error, null);
      } finally {
        unsubGlobal();
        clearTwoStageProgress();
      }
    });

    it("任务 A 终态晚于任务 B 开始派发时，全局监听不得误注销任务 B 的专属监听", async () => {
      const listeners: Array<(event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => void> = [];
      const dualSubscribe = async (
        cb: (event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => void,
      ) => {
        listeners.push(cb);
        return () => {
          const idx = listeners.indexOf(cb);
          if (idx >= 0) listeners.splice(idx, 1);
        };
      };
      const emitBoth = (event: { taskId?: string; plugin?: string; status?: string; detail?: string; error?: string }) => {
        for (const cb of [...listeners]) cb(event);
      };

      const unsubGlobal = await subscribePluginQueueTaskEvents(undefined, dualSubscribe);
      try {
        // 任务 A 已在 stage2_running
        await completeDirectTakeoverInstall({
          config: { ...config, deliveryMode: "plugin_generated" },
          resourceId: "res-a",
          resourceName: "任务 A",
          resourceKind: "watchface",
          deviceAddr: "AA:BB:CC:DD:EE:FF",
          deviceCode: "xmb10p",
          hasEntityPackage: false,
          installedPlugins: [makePlugin()],
          subscribe: dualSubscribe,
          invoker: async () => ({ kind: "queued", taskId: "task-a" }),
        });
        assert.equal(getTwoStageInstallState()?.taskId, "task-a");
        assert.equal(getTwoStageInstallState()?.phase, "stage2_running");

        // 任务 B 开始派发并等待插件返回 taskId；期间任务 A 的 succeeded 抵达全局监听
        let finishB!: (outcome: { kind: "queued"; taskId: string }) => void;
        const bPending = new Promise<{ kind: "queued"; taskId: string }>((resolve) => {
          finishB = resolve;
        });
        const bPromise = completeDirectTakeoverInstall({
          config: { ...config, deliveryMode: "plugin_generated" },
          resourceId: "res-b",
          resourceName: "任务 B",
          resourceKind: "watchface",
          deviceAddr: "AA:BB:CC:DD:EE:FF",
          deviceCode: "xmb10p",
          hasEntityPackage: false,
          installedPlugins: [makePlugin()],
          subscribe: dualSubscribe,
          invoker: () => bPending,
        });
        // 等待 B 订阅完成
        await new Promise((r) => setTimeout(r, 5));
        emitBoth({ taskId: "task-a", plugin: config.pluginId, status: "succeeded" });
        assert.equal(getTwoStageInstallState()?.phase, "completed");

        // 随后 B 返回 task-b，必须正常进入 stage2_running 并收到 B 的 failed
        finishB({ kind: "queued", taskId: "task-b" });
        const bRes = await bPromise;
        assert.equal(bRes.state?.phase, "stage2_running");
        assert.equal(bRes.state?.taskId, "task-b");

        emitBoth({ taskId: "task-b", plugin: config.pluginId, status: "failed", error: "任务 B 失败" });
        assert.equal(getTwoStageInstallState()?.phase, "failed");
        assert.equal(getTwoStageInstallState()?.taskId, "task-b");
        assert.equal(getTwoStageInstallState()?.error, "任务 B 失败");
      } finally {
        unsubGlobal();
        clearTwoStageProgress();
      }
    });
  });

  for (const status of ["succeeded", "failed", "canceled", "timeout"] as const) {
    it(`P1-4：付费 Canopus 底座 ${status} 后正确推进两段式进度`, async () => {
      const resourceId = "paid-canopus";
      const config = {
        deliveryMode: "companion",
        pluginId: "com.demo.azki",
        pluginName: "AzkiServer",
        data: null,
        fallbackMode: "block",
      } as const;
      startTwoStageProgress({ resourceId, resourceName: "付费 Canopus", ...config });
      const queue = mockQueueEvents();
      const enqueueResult = { ok: true, supported: true, taskId: "base-task", message: "底座已入队" };
      let finishEnqueue!: (result: typeof enqueueResult) => void;
      const enqueued = new Promise<typeof enqueueResult>((resolve) => { finishEnqueue = resolve; });
      let stage2Calls = 0;
      try {
        const completion = completeQueuedCanopusCompanionInstall(
          () => enqueued,
          () => completeTwoStageCompanionInstall({
            config,
            resourceId,
            resourceName: "付费 Canopus",
            resourceKind: "canopus_module",
            deviceAddr: "AA:BB:CC:DD:EE:FF",
            deviceCode: "xmb10p",
            installedPlugins: [makePlugin()],
            invoker: async ({ request }) => {
              stage2Calls++;
              assert.equal(request.resourceId, resourceId);
              return { kind: "queued", taskId: "companion-task" };
            },
          }),
          { subscribe: queue.subscribe, timeoutMs: 5 },
        );
        const emit = await queue.listener;
        emit({ taskId: "base-task", status: "queued" });
        assert.equal(getTwoStageInstallState()?.phase, "stage1_installing");
        assert.equal(stage2Calls, 0);
        // 也覆盖终态早于入队命令返回任务 ID 的事件顺序。
        if (status !== "timeout") emit({ taskId: "base-task", status });
        finishEnqueue(enqueueResult);
        assert.equal((await completion).ok, status === "succeeded");
        assert.equal(queue.isUnsubscribed(), true);
        if (status === "succeeded") {
          assert.equal(stage2Calls, 1);
          assert.equal(getTwoStageInstallState()?.phase, "stage2_running");
          assert.equal(getTwoStageInstallState()?.taskId, "companion-task");
        } else if (status === "canceled") {
          assert.equal(stage2Calls, 0);
          assert.equal(getTwoStageInstallState(), null);
        } else {
          assert.equal(stage2Calls, 0);
          assert.equal(getTwoStageInstallState()?.phase, "failed");
          assert.equal(getTwoStageInstallState()?.detail, null);
        }
      } finally {
        clearTwoStageProgress();
      }
    });
  }

  it("P1-5：Kill Switch 命中插件在直接接管时被拦截不调用；failed+fallback 产出可执行手动回退动作", async () => {
    // 即使本地安装记录 blocked 尚未刷新为 true，只要命中 Kill Switch blockedPluginIds，绝不调用 invoker
    let invokerCalled = false;
    const ksRes = await dispatchPluginResourceInstall({
      config: {
        deliveryMode: "plugin_authorized",
        pluginId: "com.demo.azki",
        pluginName: "AzkiServer",
        data: null,
        fallbackMode: "block",
      },
      resourceId: "res_1",
      resourceName: "测试资源",
      resourceKind: "quickapp",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      installedPlugins: [makePlugin({ blocked: false, enabled: true })],
      blockedPluginIds: new Set(["com.demo.azki"]),
      invoker: async () => {
        invokerCalled = true;
        return { kind: "queued" };
      },
    });
    assert.equal(invokerCalled, false);
    assert.equal(ksRes.decision.action, "blocked");
    assert.equal(ksRes.decision.unavailableReason, "disabled");
    assert.match(ksRes.decision.message, /为保护设备，已停用/);
    assert.doesNotMatch(ksRes.decision.message, /Kill Switch/);

    // failed + fallbackMode=fallback（兼容服务端 download）产出可执行的手动回退动作
    const normalizedDownload = normalizeResourcePluginExt({
      deliveryMode: "plugin_authorized",
      pluginId: "com.demo.azki",
      pluginName: "AzkiServer",
      fallbackMode: "download",
    });
    assert.equal(normalizedDownload.pluginInstall?.fallbackMode, "fallback");

    const failRes = await dispatchPluginResourceInstall({
      config: normalizedDownload.pluginInstall!,
      resourceId: "res_2",
      resourceName: "可回退资源",
      resourceKind: "watchface",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      hasEntityPackage: true,
      installedPlugins: [makePlugin()],
      invoker: async () => ({ kind: "failed", message: "伴侣服务暂时不可用" }),
    });
    assert.equal(failRes.decision.action, "failed");
    assert.equal(failRes.decision.canOfferManualFallback, true);

    const store = new Phase4InstallOverlayStore();
    const fallbackPromise = store.requestManualFallback({
      resourceName: "可回退资源",
      pluginName: failRes.decision.pluginName,
      message: failRes.decision.message,
      canFallback: true,
    });
    assert.ok(store.getSnapshot().manualFallback);
    store.resolveManualFallback(true);
    assert.equal(await fallbackPromise, true);
    assert.equal(store.getSnapshot().manualFallback, null);
  });

  it("P1-6：被必选项/已勾选项依赖的前置项锁定不可跳过，且确认后保留弹层实时更新各条目进度", async () => {
    // 场景 A：先声明 recommend 的 dep_base，再声明 required 的 app_main 依赖 dep_base -> dep_base 必须提升为 required
    const planA = buildBundledResourcesPlan("root_app", [
      { id: "dep_base", name: "基础依赖", mode: "recommend" },
      { id: "app_main", name: "核心组件", mode: "required", dependencies: ["dep_base"] },
    ]);
    assert.equal(planA.ok, true);
    const baseNode = planA.ordered.find((n) => n.id === "dep_base");
    assert.equal(baseNode?.isRequired, true);
    assert.equal(baseNode?.mode, "required");

    // 场景 B：recommend 项 rec_top 依赖 recommend 项 rec_dep
    const planB = buildBundledResourcesPlan("root_app", [
      { id: "rec_dep", name: "前置推荐库", mode: "recommend" },
      { id: "rec_top", name: "扩展插件", mode: "recommend", dependencies: ["rec_dep"] },
    ]);
    assert.equal(planB.ok, true);

    // 勾选 rec_top 时，rec_dep 被锁定不可取消
    const locked = computeLockedDependencyIds(planB, new Set(["rec_top"]));
    assert.equal(locked.has("resource:market:rec_dep"), true);

    // 用户只勾上层，执行器独立计算并先装它的前置项。
    const validation = validateSelectedBundledDependencies(planB, new Set(["rec_top"]));
    assert.equal(validation.ok, true);
    const calledNodes: string[] = [];
    const result = await executeBundledInstallPlan({
      plan: planB, selectedRecommendIds: new Set(["rec_top"]),
      installNode: async n => { calledNodes.push(n.id); return { ok: true }; },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(calledNodes, ["rec_dep", "rec_top"]);

    // 场景 C：Phase4InstallOverlayStore 确认后不得清空弹层，进度更新正确作用到各条目
    const store = new Phase4InstallOverlayStore();
    const confirmPromise = store.requestBundledConfirm({
      resourceName: "主作品",
      plan: planA,
      healthIssues: [],
    });
    store.resolveBundledConfirm(true, []);
    const confirmRes = await confirmPromise;
    assert.equal(confirmRes.confirmed, true);

    // 确认后弹层仍存在，处于 executing=true 且初始化为 pending
    const snapAfterConfirm = store.getSnapshot().bundled;
    assert.ok(snapAfterConfirm);
    assert.equal(snapAfterConfirm.executing, true);
    assert.equal(snapAfterConfirm.executionItems.length, 2);
    assert.equal(snapAfterConfirm.executionItems[0].status, "pending");

    // 执行过程逐项更新状态：installing -> succeeded
    store.updateBundledProgress(
      [
        { id: "dep_base", name: "基础依赖", mode: "required", status: "installing" },
        { id: "app_main", name: "核心组件", mode: "required", status: "pending" },
      ],
      true,
    );
    assert.equal(store.getSnapshot().bundled?.executionItems[0].status, "installing");

    store.updateBundledProgress(
      [
        { id: "dep_base", name: "基础依赖", mode: "required", status: "succeeded" },
        { id: "app_main", name: "核心组件", mode: "required", status: "succeeded" },
      ],
      false,
      null,
    );
    assert.equal(store.getSnapshot().bundled?.executing, false);
    assert.equal(store.getSnapshot().bundled?.executionItems[1].status, "succeeded");
    const proceed = store.waitForPartialDecision();
    store.closeBundledSheet(true);
    assert.equal(await proceed, true);
    assert.equal(await store.waitForPartialDecision(), false);
    assert.equal(store.getSnapshot().bundled, null);
  });

  it("P1-8：installPluginFromUrl 优先调用 plugin_install_from_url，支持兼容回退与降级提示", async () => {
    const validSha = "a".repeat(64);
    const baseReq = {
      pluginId: "plg_demo",
      versionId: "ver_1",
      ...encryptedDownload,
      downloadUrl: "https://api.hobjl-shop.top/v1/plugins/download/ver_1/file",
      fallbackUrl: "https://api.hobjl-shop.top/v1/plugins/download/ver_1/file?direct=1",
      sha256Plain: validSha,
      fileName: "demo-1.0.0.abp",
    };

    // 1. 命中主命令 plugin_install_from_url
    let capturedCmd = "";
    let capturedArgs: Record<string, unknown> | undefined;
    const okRes = await installPluginFromUrl(baseReq, {
      invokeImpl: async (cmd, args) => {
        capturedCmd = cmd;
        capturedArgs = args;
        return makePlugin({ pluginId: "plg_demo", name: "DemoPlugin", version: "1.0.0" });
      },
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.commandUsed, "plugin_install_from_url");
    assert.equal(capturedCmd, "plugin_install_from_url");
    assert.deepEqual(capturedArgs, baseReq);

    // 2. 主命令不存在时兼容回退 plugin_install_from_market
    const triedCmds: string[] = [];
    const compatRes = await installPluginFromUrl(baseReq, {
      invokeImpl: async (cmd, args) => {
        triedCmds.push(cmd);
        assert.deepEqual(args, baseReq);
        if (cmd === "plugin_install_from_url") {
          throw new Error("Command plugin_install_from_url not found");
        }
        return makePlugin({ pluginId: "plg_demo", name: "DemoPlugin", version: "1.0.0" });
      },
    });
    assert.equal(compatRes.ok, true);
    assert.equal(compatRes.commandUsed, "plugin_install_from_market");
    assert.deepEqual(triedCmds, ["plugin_install_from_url", "plugin_install_from_market"]);

    // 3. 两个命令均尚未注册时优雅降级提示
    const pendingRes = await installPluginFromUrl(baseReq, {
      invokeImpl: async (cmd) => {
        throw new Error(`Command ${cmd} not found`);
      },
    });
    assert.equal(pendingRes.ok, false);
    assert.equal(pendingRes.supported, false);
    assert.match(pendingRes.message, /plugin_install_from_url/);

    // 4. 非法 SHA-256 直接拒绝
    const badShaRes = await installPluginFromUrl({ ...baseReq, sha256Plain: "not-a-sha" });
    assert.equal(badShaRes.ok, false);
    assert.match(badShaRes.message, /SHA-256/);
    for (const invalid of [
      { sha256Cipher: "" }, { fileNonce: "invalid" }, { cipherSize: 16 },
      { cipherSize: 128 * 1024 * 1024 + 17 }, { cipherSize: 80.5 },
      { keyWrap: { ...baseReq.keyWrap, cipher: "" } },
    ]) {
      const result = await installPluginFromUrl({ ...baseReq, ...invalid });
      assert.equal(result.ok, false);
      assert.match(result.message, /加密信息/);
    }
  });

  it("收尾项：confirmAndDispatchExternalFile 在失败或未入队时务必清理新建暂存副本", async () => {
    const cleanedPaths: string[] = [];
    const req = {
      id: "ext-1",
      fileName: "demo.azki",
      extension: "azki",
      uriOrPath: "content://provider/demo.azki",
      size: 1024,
      temporary: false,
      source: "external_intent" as const,
    };

    // 1. 分发返回 failed（未入队）-> 必须清理新建的 staged 副本
    const failedDecision = await confirmAndDispatchExternalFile({
      request: req,
      plugin: makePlugin(),
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      stageImpl: async () => ({
        path: "/data/cache/staged_1.azki",
        fileName: "demo.azki",
        size: 1024,
        temporary: true,
      }),
      cleanupImpl: async (path) => {
        cleanedPaths.push(path);
        return true;
      },
      invoker: async () => ({ kind: "failed", message: "插件解析失败" }),
    });
    assert.equal(failedDecision.action, "failed");
    assert.deepEqual(cleanedPaths, ["/data/cache/staged_1.azki"]);

    // 2. 分发成功入队（queued）-> 保留 staged 副本供 Rust 队列消费，不提前误删
    cleanedPaths.length = 0;
    const queuedDecision = await confirmAndDispatchExternalFile({
      request: req,
      plugin: makePlugin(),
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      stageImpl: async () => ({
        path: "/data/cache/staged_2.azki",
        fileName: "demo.azki",
        size: 1024,
        temporary: true,
      }),
      cleanupImpl: async (path) => {
        cleanedPaths.push(path);
        return true;
      },
      invoker: async () => ({ kind: "queued" }),
    });
    assert.equal(queuedDecision.action, "queued");
    assert.deepEqual(cleanedPaths, []);
  });

  it("P1-02 / P1-03 / P1-01 / P2-5：redeem 返回本机插件 ID、占位变体禁止回退、纯插件已购识别与队列进度更新", async () => {
    // 1. P1-02: 服务端下发数据库 pluginId（plg_server123），本机安装的是 org.demo.app，redeem 决策必须带本机 ID
    const serverConfig = {
      deliveryMode: "plugin_authorized" as const,
      pluginId: "plg_server123",
      pluginName: "演示插件",
      fallbackMode: "block" as const,
      data: "null",
      provider: "PanfangMarket",
    };
    const localPlugin = makePlugin({
      pluginId: "org.demo.app",
      name: "演示插件",
      manifest: {
        ...makePlugin().manifest,
        id: "org.demo.app",
        name: "演示插件",
      },
    });
    const { decision } = await dispatchPluginResourceInstall({
      config: serverConfig,
      resourceId: "res-redeem",
      resourceName: "演示资源",
      resourceKind: "watchface",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      hasEntityPackage: false,
      installedPlugins: [localPlugin],
      invoker: async ({ pluginId }) => {
        assert.equal(pluginId, "org.demo.app");
        return { kind: "redeem", message: "请先完成激活" };
      },
    });
    assert.equal(decision.action, "redeem");
    assert.equal(decision.pluginId, "org.demo.app");

    // 2. P1-03: plugin-delivery: 占位变体不是实体安装包，fallbackMode=fallback 也不得回退原生下载
    assert.equal(isPlaceholderPluginVariantId("plugin-delivery:work_1"), true);
    assert.equal(hasRealEntityPackage("plugin-delivery:work_1"), false);
    assert.equal(hasRealEntityPackage("var_real_123"), true);
    const placeholderDecision = decidePluginInstallOutcome(
      { kind: "pass" },
      { ...serverConfig, fallbackMode: "fallback" },
      { hasEntityPackage: hasRealEntityPackage("plugin-delivery:work_1") },
    );
    assert.equal(placeholderDecision.action, "blocked");
    assert.equal(placeholderDecision.shouldFallback, false);

    // 3. P1-01: 零机型包且带 pluginInstall 的已购作品被识别为纯插件交付作品
    assert.equal(
      isPurePluginDeliveryProduct({
        variants: [],
        ext: {
          deliveryMode: "plugin_authorized",
          pluginId: "plg_1",
          pluginName: "演示插件",
          fallbackMode: "block",
        },
      }),
      true,
    );
    assert.equal(isPurePluginDeliveryProduct({ variants: [{ variant_id: "v1" }], ext: {} }), false);

    // 4. P2-5: 队列 running 事件的 progress 字段实时透传到两段式进度状态
    const listeners: Array<(ev: { taskId?: string; plugin?: string; status?: string; progress?: number; detail?: string }) => void> = [];
    const sub = async (cb: (ev: { taskId?: string; plugin?: string; status?: string; progress?: number; detail?: string }) => void) => {
      listeners.push(cb);
      return () => {
        const idx = listeners.indexOf(cb);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    };
    const unsubGlobal = await subscribePluginQueueTaskEvents(undefined, sub);
    try {
      await completeDirectTakeoverInstall({
        config: { ...serverConfig, pluginId: "org.demo.app" },
        resourceId: "res-prog",
        resourceName: "进度测试",
        resourceKind: "watchface",
        deviceAddr: "AA:BB:CC:DD:EE:FF",
        deviceCode: "xmb10p",
        hasEntityPackage: false,
        installedPlugins: [localPlugin],
        subscribe: sub,
        invoker: async () => ({ kind: "queued", taskId: "task-prog" }),
      });
      for (const cb of [...listeners]) {
        cb({ taskId: "task-prog", plugin: "org.demo.app", status: "running", progress: 0.42, detail: "传输中" });
      }
      assert.equal(getTwoStageInstallState()?.progress, 0.42);
      for (const cb of [...listeners]) {
        cb({ taskId: "task-prog", plugin: "org.demo.app", status: "succeeded" });
      }
      assert.equal(getTwoStageInstallState()?.progress, 1);
      assert.equal(getTwoStageInstallState()?.phase, "completed");
    } finally {
      unsubGlobal();
      clearTwoStageProgress();
    }
  });

  it("P1-A / P1-C / KillSwitch ID：Canopus 变体提取精确固件、纯插件双向适配判定与封禁分支透传本机 ID", async () => {
    // 1. P1-A: 未绑定插件的普通 Canopus 实体变体从 firmware_version 提取 exactFirmwares
    assert.deepEqual(
      resolveCanopusExactFirmwares(
        { firmware_version: "2.3.10" },
        null,
      ),
      ["2.3.10"],
    );
    // 实体变体带有 firmware_version=2.3.10 且同时挂了商品级并集 exactFirmwares=["2.3.9","2.3.10"] 时，绝不得放宽到 2.3.9
    assert.deepEqual(
      resolveCanopusExactFirmwares(
        { firmware_version: "2.3.10", ext: { exactFirmwares: ["2.3.9", "2.3.10"] } },
        { exactFirmwares: ["2.3.9", "2.3.10"] },
      ),
      ["2.3.10"],
    );
    // 若 exactFirmwares 显式排除了变体自身的 firmware_version，交集为空拒绝放行
    assert.deepEqual(
      resolveCanopusExactFirmwares(
        { firmware_version: "2.3.10", ext: { exactFirmwares: ["2.3.9"] } },
        null,
      ),
      [],
    );
    // 变体无 firmware_version 但自带 exactFirmwares 时优先，不被商品级并集放宽
    assert.deepEqual(
      resolveCanopusExactFirmwares(
        { ext: { exactFirmwares: ["2.3.10"] } },
        { exactFirmwares: ["2.3.10", "2.4.0"] },
      ),
      ["2.3.10"],
    );
    // 变体无自身约束时回退到商品级 exactFirmwares
    assert.deepEqual(
      resolveCanopusExactFirmwares(
        {},
        { exactFirmwares: ["3.0.1"] },
      ),
      ["3.0.1"],
    );

    // 2. P1-C: 零变体纯插件作品的双向适配判定（声明 xmb10p + 2.3.10）
    const ext = {
      deliveryMode: "plugin_authorized" as const,
      pluginId: "plg_1",
      pluginName: "演示插件",
      supportedModels: ["xmb10p"],
      exactFirmwares: ["2.3.10"],
    };
    // 匹配 xmb10p + 2.3.10 -> 放行（不再被实体固件匹配误拦）
    const okMatch = evaluatePurePluginCompatibility(ext, {
      isDeviceConnected: true,
      vendor: "xiaomi",
      xiaomiDeviceInfo: { model: "miwear.watch.p67cn", productDevice: "p67", serialNumber: "", firmwareVersion: "2.3.10" },
    });
    assert.equal(okMatch.compatible, true);
    assert.equal(okMatch.reason, null);

    // 连接 xmb11（q66cn）-> 拦截（不再错误放行）
    const wrongModel = evaluatePurePluginCompatibility(ext, {
      isDeviceConnected: true,
      vendor: "xiaomi",
      xiaomiDeviceInfo: { model: "miwear.watch.q66cn", productDevice: "q66", serialNumber: "", firmwareVersion: "2.3.10" },
    });
    assert.equal(wrongModel.compatible, false);
    assert.match(wrongModel.reason || "", /不支持/);

    // 机型匹配但固件不匹配 -> 拦截
    const wrongFw = evaluatePurePluginCompatibility(ext, {
      isDeviceConnected: true,
      vendor: "xiaomi",
      xiaomiDeviceInfo: { model: "miwear.watch.p67cn", productDevice: "p67", serialNumber: "", firmwareVersion: "2.3.9" },
    });
    assert.equal(wrongFw.compatible, false);
    assert.match(wrongFw.reason || "", /2\.3\.9/);

    // 3. Kill Switch 提前返回分支同样透传解析后的本机 pluginId
    const localPlugin = makePlugin({
      pluginId: "org.demo.app",
      name: "演示插件",
      manifest: {
        ...makePlugin().manifest,
        id: "org.demo.app",
        name: "演示插件",
      },
    });
    const ksRes = await dispatchPluginResourceInstall({
      config: {
        deliveryMode: "plugin_authorized",
        pluginId: "plg_server123",
        pluginName: "演示插件",
        fallbackMode: "block",
        data: "null",
        provider: "PanfangMarket",
      },
      resourceId: "res-ks",
      resourceName: "KS测试",
      deviceAddr: "AA:BB:CC:DD:EE:FF",
      deviceCode: "xmb10p",
      hasEntityPackage: false,
      installedPlugins: [localPlugin],
      blockedPluginIds: new Set(["org.demo.app"]),
    });
    assert.equal(ksRes.decision.action, "blocked");
    assert.equal(ksRes.decision.pluginId, "org.demo.app");
  });

  it("独立插件安装队列：实时展示进度、人性化翻译 ExceedQuantityLimit 且不与两段式卡片重复", async () => {
    clearTwoStageProgress();
    clearStandalonePluginQueueState();
    const listeners: Array<(ev: {
      taskId?: string;
      plugin?: string;
      status?: string;
      progress?: number;
      detail?: string;
      error?: string;
    }) => void> = [];
    const emitTask = (ev: {
      taskId?: string;
      plugin?: string;
      status?: string;
      progress?: number;
      detail?: string;
      error?: string;
    }) => {
      for (const cb of listeners) cb(ev);
    };
    const unsub = await subscribePluginQueueTaskEvents(undefined, async (cb) => {
      listeners.push(cb);
      return () => {
        const idx = listeners.indexOf(cb);
        if (idx >= 0) listeners.splice(idx, 1);
      };
    });
    try {
      // 1. 独立插件入队 -> 传输中 -> 触发手表表盘上限失败
      emitTask({
        taskId: "wf-task-1",
        plugin: "盘坊工具箱",
        status: "pending",
        detail: "盘坊视频表盘",
      });
      assert.equal(getStandalonePluginQueueState().length, 1);
      assert.equal(getStandalonePluginQueueState()[0].status, "pending");
      assert.equal(getStandalonePluginQueueState()[0].name, "盘坊视频表盘");

      emitTask({
        taskId: "wf-task-1",
        plugin: "盘坊工具箱",
        status: "installing",
        detail: "盘坊视频表盘",
        progress: 0.42,
      });
      assert.equal(getStandalonePluginQueueState()[0].status, "installing");
      assert.equal(getStandalonePluginQueueState()[0].progress, 0.42);

      emitTask({
        taskId: "wf-task-1",
        plugin: "盘坊工具箱",
        status: "failed",
        detail: "盘坊视频表盘",
        error: "install prepare failed with status: ExceedQuantityLimit",
      });
      const failed = getStandalonePluginQueueState()[0];
      assert.equal(failed.status, "failed");
      assert.match(failed.error ?? "", /数量上限/);
      assert.equal(failed.needsManageCleanup, true);

      dismissStandalonePluginQueueTask("wf-task-1");
      assert.equal(getStandalonePluginQueueState().length, 0);

      // 2. 独立插件安装成功
      emitTask({
        taskId: "wf-task-2",
        plugin: "盘坊工具箱",
        status: "succeeded",
        detail: "盘坊景深表盘",
      });
      assert.equal(getStandalonePluginQueueState().length, 1);
      assert.equal(getStandalonePluginQueueState()[0].status, "succeeded");
      assert.equal(getStandalonePluginQueueState()[0].progress, 1);
      assert.equal(getStandalonePluginQueueState()[0].needsManageCleanup, false);

      // 先到的队列事件在返回任务 ID 后并入同一浮窗。
      clearStandalonePluginQueueState();
      emitTask({ taskId: "ts-task-9", plugin: "org.demo.takeover", status: "pending" });
      assert.equal(getStandalonePluginQueueState().length, 1);
      startTwoStageProgress({
        resourceId: "res-2stage",
        resourceName: "两段式作品",
        deliveryMode: "plugin_generated",
        pluginId: "org.demo.takeover",
        pluginName: "接管插件",
        phase: "stage2_running",
        taskId: "ts-task-9",
      });
      emitTask({
        taskId: "ts-task-9",
        plugin: "org.demo.takeover",
        status: "installing",
        progress: 0.6,
        detail: "两段式作品",
      });
      assert.equal(getStandalonePluginQueueState().length, 0);
      assert.equal(getTwoStageInstallState()?.progress, 0.6);

      // 4. 常见错误码人性化映射
      assert.match(humanizePluginQueueError("install prepare failed with status: LowStorage"), /存储空间不足/);
      assert.match(humanizePluginQueueError("install prepare failed with status: LowBattery"), /电量过低/);
      assert.match(humanizePluginQueueError("install prepare failed with status: Downgrade"), /已有同款或更高版本/);
      assert.match(humanizePluginQueueError("旧表盘已卸载，新表盘安装未完成，请重新安装。\ndisconnected"), /旧表盘已卸载.*重新安装$/);
      assert.equal(humanizePluginQueueError("当前连接设备暂不支持插件队列写入"), "当前连接设备暂不支持插件队列写入");
    } finally {
      unsub();
      clearTwoStageProgress();
      clearStandalonePluginQueueState();
    }
  });
});

describe("插件安装面向用户的错误提示", () => {
  it("保留设备操作建议，隐藏底层异常和内部字段", () => {
    assert.equal(pluginErrorText("手环里已安装此表盘"), "手环里已安装此表盘");
    assert.equal(pluginErrorText("安装失败：invalid_request", "请重试"), "请重试");
    assert.equal(pluginErrorText(new Error("下载失败：SHA-256 不一致")), "文件校验未通过，请重新下载");
    assert.match(pluginErrorText("等待手环响应超时"), /蓝牙/);
    assert.match(pluginErrorText("旧表盘已卸载，新表盘安装未完成，请重新安装"), /旧表盘已卸载/);
  });
});

describe("安装队列状态找回", () => {
  it("漏掉通知时，从排队转入写入，再按真实回执结束", async () => {
    const queue = mockQueueEvents();
    const phases: (string | null)[] = [];
    const statuses = ["queued", "running", "succeeded"] as const;
    let index = 0;
    const { terminal } = await waitForPluginQueueTask(async () => "job", value => value, {
      subscribe: queue.subscribe, pollMs: 1, timeoutMs: 500,
      onStatus: state => phases.push(state),
      query: async taskId => ({ taskId, status: statuses[index++], moduleId: "corona", rebootRequired: true }),
    });
    assert.deepEqual(phases, ["queued", "running", null]);
    assert.equal(terminal?.ok, true);
    assert.equal(terminal?.moduleId, "corona");
    assert.equal(terminal?.rebootRequired, true);
    assert.equal(queue.isUnsubscribed(), true);
  });

  it("查询期间来了新进度，不能用迟到的排队快照重新显示取消按钮", async () => {
    const queue = mockQueueEvents();
    let count = 0;
    const phases: (string | null)[] = [];
    const { terminal } = await waitForPluginQueueTask(async () => "job", value => value, {
      subscribe: queue.subscribe, pollMs: 1, timeoutMs: 500,
      onStatus: state => phases.push(state),
      query: async taskId => {
        if (!count++) {
          queue.emit({ taskId, status: "installing", progress: 0.5 });
          return { taskId, status: "queued" };
        }
        return { taskId, status: "succeeded", themeId: "blue" };
      },
    });
    assert.deepEqual(phases, ["running", null]);
    assert.equal(terminal?.themeId, "blue");
  });

  it("查不到任务时提示核对，失败和取消保留具体原因", async () => {
    for (const status of ["unknown", "failed", "canceled"] as const) {
      const { terminal } = await waitForPluginQueueTask(async () => "job", value => value, {
        subscribe: mockQueueEvents().subscribe, timeoutMs: 500,
        query: async taskId => ({ taskId, status, error: "请先在手环安装 Corona 主题引擎" }),
      });
      assert.equal(terminal?.ok, false);
      assert.match(terminal!.message, status === "unknown" ? /设备页查看/ : status === "failed" ? /Corona/ : /取消/);
    }
  });

  it("配套模块要求重启时保留主程序，不触发素材传送", async () => {
    startTwoStageProgress({ resourceId: "test", resourceName: "test", deliveryMode: "companion", pluginName: "test" });
    try {
      let dispatched = false;
      const result = await completeQueuedCanopusCompanionInstall(
        async () => ({ ok: true, supported: true, taskId: "job", message: "已排队" }),
        async () => { dispatched = true; throw new Error("不能传送"); },
        { subscribe: mockQueueEvents().subscribe, query: async taskId => ({ taskId, status: "succeeded", rebootRequired: true }) },
      );
      assert.equal(dispatched, false);
      assert.match(result.message, /重启手环并重新激活/);
      assert.equal(getTwoStageInstallState()?.phase, "stage2_handed_off");
    } finally { clearTwoStageProgress(); }
  });

  it("依赖安装暂停时不清理已经装好的项目，也不再安装下一项", async () => {
    const plan = buildBundledResourcesPlan("root", [
      { id: "base", name: "主程序", mode: "required" },
      { id: "mod", name: "模块", mode: "required", dependencies: ["base"] },
      { id: "next", name: "素材", mode: "required", dependencies: ["mod"] },
    ]);
    const calls: string[] = [];
    const res = await executeBundledInstallPlan({ plan, installNode: async node => {
      calls.push(node.id);
      if (node.id === "mod") return { ok: true, pause: "请先重启" };
      return { ok: true, rollback: async () => { calls.push("rollback"); } };
    } });
    assert.deepEqual(calls, ["base", "mod"]);
    assert.equal(res.abortedBeforeRoot, true);
    assert.equal(res.error, "请先重启");
  });
});

describe("捆绑资源联装", () => {
  const rec = (id: string, ...children: BundledResourceSpec[]): BundledResourceSpec =>
    ({ id, mode: "recommend", bundledResources: children });
  const req = (id: string, ...children: BundledResourceSpec[]): BundledResourceSpec =>
    ({ id, mode: "required", bundledResources: children });
  const plugin = (id: string) => ({ pluginId: id, pluginName: "插件" + id, versionId: "v1", version: "2.0", sha256Plain: "a".repeat(64) });

  it("混合依赖保留插件安装信息、版本与子依赖，同时合并显式子捆绑", () => {
    const b: BundledResourceSpec = {
      id: "B", mode: "required", bundledResources: [req("D")],
      dependencies: ["base", {
        id: "C", name: "组件 C", type: "plugin", collection: "plugins", mode: "required",
        pluginInstallSpec: plugin("C"), minVersion: "1.2.0", versionCode: 12,
        dependencies: [{ id: "E" }],
      }, { id: "extra", mode: "recommend" }],
    };
    const normalized = normalizeResourcePluginExt({ bundledResources: [b] }).bundledResources;
    assert.deepEqual(normalized[0].dependencies, ["base"]);
    assert.deepEqual(normalized[0].bundledResources?.map(n => n.id).sort(), ["C", "D", "extra"]);
    for (const input of [normalized, [b]]) {
      const plan = buildBundledResourcesPlan("A", input);
      assert.equal(plan.ok, true);
      const required = plan.ordered.filter(n => n.isRequired).map(n => n.id);
      assert.deepEqual([...required].sort(), ["B", "C", "D", "E", "base"]);
      assert.ok(required.indexOf("E") < required.indexOf("C"));
      assert.equal(required.at(-1), "B");
      const c = plan.ordered.find(n => n.key === "plugin:plugins:C")!;
      assert.equal(c.name, "组件 C");
      assert.equal(c.minVersion, "1.2.0");
      assert.equal(c.versionCode, 12);
      assert.deepEqual(c.pluginInstallSpec, plugin("C"));
      assert.equal(plan.ordered.find(n => n.id === "extra")?.mode, "recommend");
    }
  });

  it("带版本的对象依赖回到主作品时阻止安装", () => {
    const { bundledResources } = normalizeResourcePluginExt({ bundledResources: [
      { id: "B", mode: "required", dependencies: [{ id: "C", minVersion: "1.2.0", dependencies: [{ id: "A" }] }] },
    ] });
    const plan = buildBundledResourcesPlan("A", bundledResources);
    assert.equal(plan.ok, false);
    assert.deepEqual(plan.cyclePath, ["A", "B", "C", "A"]);
  });

  it("双向推荐、必装后推荐主作品均放行，推荐不随上级变为必装", () => {
    for (const initial of [rec, req]) {
      const plan = buildBundledResourcesPlan("A", [initial("B", rec("A"), rec("C"))]);
      assert.equal(plan.ok, true);
      assert.equal(plan.ordered.some(n => n.id === "A"), false);
      assert.equal(plan.ordered.find(n => n.id === "C")?.isRequired, false);
    }
    assert.equal(buildBundledResourcesPlan("A", [req("B", req("A"))]).ok, false);
    assert.equal(buildBundledResourcesPlan("A", [rec("B", req("C", req("B")))]).ok, false);
  });

  it("推荐项直接或间接必装主作品时，等主作品确认后才按依赖顺序执行", async () => {
    for (const nested of [false, true]) {
      const plan = buildBundledResourcesPlan("A", [rec("B", nested ? req("C", req("A")) : req("A")), req("P")]);
      assert.equal(plan.ok, true);
      const selected = new Set(["B"]);
      const { preRootOrder, postRootOrder, locked } = deriveBundleSelection(plan, selected);
      assert.deepEqual(preRootOrder.map(n => n.id), ["P"]);
      assert.deepEqual(postRootOrder.map(n => n.id), nested ? ["C", "B"] : ["B"]);
      assert.deepEqual(postRootOrder[0].dependencies, [plan.rootKey]);
      assert.equal(locked.has(plan.rootKey), false);
      assert.equal(bundleChoices(plan, () => ({ state: "ready" })).get(bundleKey(rec("B")))?.state, "ready");
      const seen: string[] = [];
      const pre = await executeBundledInstallPlan({ plan, selectedRecommendIds: selected,
        installNode: async node => { seen.push(node.id); return { ok: true }; } });
      assert.deepEqual(seen, ["P"]);
      assert.ok(pre.resumeAfterRoot);
      seen.push("A");
      await Promise.all([pre.resumeAfterRoot(), pre.resumeAfterRoot()]);
      assert.deepEqual(seen, nested ? ["P", "A", "C", "B"] : ["P", "A", "B"]);
    }
    const cycle = buildBundledResourcesPlan("A", [req("B", req("A"))]);
    assert.equal(cycle.ok, false);
    assert.deepEqual(cycle.cyclePath, ["A", "B", "A"]);
  });

  it("仅随推荐项勾选的组件等主作品装好，取消释放，与主作品共享时只前置安装一次", async () => {
    const b = rec("B", req("A"), req("D"));
    const plan = buildBundledResourcesPlan("A", [b]);
    const selected = new Set(["B"]);
    const d = bundleKey(req("D"));
    assert.equal(deriveBundleSelection(plan, selected).locked.has(d), true);
    const empty = deriveBundleSelection(plan, new Set());
    assert.equal(empty.active.has(d), false);
    assert.equal(empty.locked.has(d), false);
    assert.deepEqual(empty.postRootOrder, []);
    for (const shared of [false, true]) {
      const seen: string[] = [];
      const pre = await executeBundledInstallPlan({ plan: shared ? buildBundledResourcesPlan("A", [b, req("D")]) : plan,
        selectedRecommendIds: selected, installNode: async node => { seen.push(node.id); return { ok: true }; } });
      assert.deepEqual(seen, shared ? ["D"] : []);
      seen.push("A");
      await pre.resumeAfterRoot?.();
      assert.deepEqual(seen, shared ? ["D", "A", "B"] : ["A", "D", "B"]);
    }
  });

  it("主作品成功后断连或后置组件失败，均不再安装依赖它的推荐项", async () => {
    for (const stop of ["before", "during", "failure"]) {
      let connected = true;
      const seen: string[] = [];
      const pre = await executeBundledInstallPlan({
        plan: buildBundledResourcesPlan("A", [rec("B", req("C", req("A")))]),
        selectedRecommendIds: new Set(["B"]), isCurrent: () => connected,
        installNode: async node => { seen.push(node.id); connected = stop !== "during"; return { ok: stop !== "failure" }; },
      });
      connected = stop !== "before";
      const post = await pre.resumeAfterRoot?.();
      assert.equal(post?.abortedBeforeRoot, false);
      assert.deepEqual(seen, stop === "before" ? [] : ["C"]);
    }
  });

  it("共享组件按当前勾选锁定，取消高版本推荐后恢复低版本，取消全部释放", () => {
    const plan = buildBundledResourcesPlan("A", [
      rec("B", { ...req("C"), minVersion: "1.0" }), rec("D", { ...req("C"), minVersion: "3.0" }),
    ]);
    const c = bundleKey(req("C"));
    const selected = new Set(["B", "D"]);
    const state = () => deriveBundleSelection(plan, selected);
    assert.equal(state().ordered.find(n => n.key === c)?.minVersion, "3.0");
    selected.delete("D");
    assert.equal(state().locked.has(c), true);
    assert.equal(state().ordered.find(n => n.key === c)?.minVersion, "1.0");
    selected.delete("B");
    assert.equal(state().active.has(c), false);
    assert.equal(plan.ordered.find(n => n.key === c)?.recommended, false);
    const choices = bundleChoices(plan, n => n.minVersion === "3.0" ? { state: "unavailable", reason: "固件不适配" } : { state: "ready" });
    assert.equal(choices.get(bundleKey(rec("B")))?.state, "ready");
    assert.match(choices.get(bundleKey(rec("D")))?.reason ?? "", /固件不适配/);
  });

  it("同编号的手表作品、付费推荐与插件彼此隔离，多插件完整保留安装信息", () => {
    const { bundledResources } = normalizeResourcePluginExt({ bundledResources: [
      { id: "a", type: "resource", mode: "recommended" },
      { id: "a", type: "plugin", mode: "required" },
      { id: "a", type: "plugin", mode: "required", pluginInstallSpec: plugin("a"), iconUrl: "/a" },
      { id: "b", kind: "plugin", mode: "required", pluginInstallSpec: plugin("b") },
      { id: "a", paid: true, collection: "products", mode: "recommend", feature: "联动", priceText: "¥2" },
    ] });
    assert.equal(bundledResources[0].mode, "recommend");
    const plan = buildBundledResourcesPlan("root", bundledResources);
    assert.equal(plan.ordered.length, 4);
    const plugins = plan.ordered.filter(n => n.type === "plugin");
    assert.deepEqual(plugins.map(n => n.pluginInstallSpec), [plugin("a"), plugin("b")]);
    assert.equal(plugins[0].iconUrl, "/a");
    assert.deepEqual(plugins.map(n => n.pluginId), ["a", "b"]);
    assert.equal(pluginBundleStatus(plugins[0], [], new Set(), []).state, "ready");
    assert.equal(pluginBundleStatus(plugins[0], null, new Set(), []).state, "unavailable");
    const invalid = normalizeResourcePluginExt({ bundledResources: [{ id: "z", mode: "unknown" }] });
    assert.equal(buildBundledResourcesPlan("root", invalid.bundledResources).ok, false);
  });

  it("未购推荐禁选且不阻断，已购可选并等待终态，付费资源永不自动撤销", async () => {
    const plan = buildBundledResourcesPlan("a", [{ ...rec("p"), collection: "products", priceText: "¥2" }, rec("q")]);
    const paid = plan.ordered[0];
    const choices = bundleChoices(plan, n => ({ state: n.key === paid.key ? "purchase_required" : "ready" }));
    assert.equal(bundleStatusLabel(paid, choices.get(paid.key)!), "需另购 ¥2");
    const skipped = await executeBundledInstallPlan({ plan, selectedRecommendIds: new Set(["q"]),
      installNode: async node => ({ ok: node.id === "q" }) });
    assert.equal(skipped.ok, true);
    assert.equal(skipped.items[0].status, "skipped");
    const sequence: string[] = [];
    const result = await executeBundledInstallPlan({ plan, selectedRecommendIds: new Set([paid.key, "q"]),
      installNode: async node => {
        sequence.push(node.id);
        if (node.id === "p") { await Promise.resolve(); sequence.push("已确认"); }
        return { ok: true };
      } });
    assert.equal(result.ok, true);
    assert.deepEqual(sequence, ["p", "已确认", "q"]);
    let removed = false;
    const failure = await executeBundledInstallPlan({ plan: buildBundledResourcesPlan("root", [
      { ...req("p"), collection: "products" }, req("x"),
    ]), installNode: async node => ({ ok: node.id !== "x", rollback: async () => { removed = true; } }) });
    assert.equal(failure.ok, false);
    assert.equal(removed, false);
  });

  it("主资源与后续任务在主动取消或断连后停止", async () => {
    for (const cancel of [true, false]) {
      let current = true;
      const seen: string[] = [];
      const result = await executeBundledInstallPlan({ plan: buildBundledResourcesPlan("root", [rec("p"), rec("q")]),
        selectedRecommendIds: new Set(["p", "q"]), isCurrent: () => current,
        installNode: async node => { seen.push(node.id); current = cancel; return { ok: !cancel, error: "已取消" }; } });
      assert.equal(result.abortedBeforeRoot, true);
      assert.deepEqual(seen, ["p"]);
    }
  });

  it("限制 8 层、64 项和 256 条关系，按 32 项分批查询", async () => {
    const chain = (n: number): BundledResourceSpec => n === 1 ? req("1") : req(String(n), chain(n - 1));
    assert.equal(buildBundledResourcesPlan("root", [chain(8)]).ok, true);
    assert.equal(buildBundledResourcesPlan("root", [chain(9)]).ok, false);
    const many = Array.from({ length: 65 }, (_, i) => rec(String(i)));
    assert.equal(buildBundledResourcesPlan("root", many).ok, false);
    assert.equal(buildBundledResourcesPlan("root", Array(257).fill(rec("one"))).ok, false);
    const batches: number[] = [];
    const loaded = await loadBundleCatalogue("root", false, many.slice(0, 64), [], async items => {
      batches.push(items.length);
      return { items: [] };
    });
    assert.deepEqual(batches, [32, 32]);
    assert.equal(loaded.plan.ordered.every(n => n.available === false), true);
  });
});
