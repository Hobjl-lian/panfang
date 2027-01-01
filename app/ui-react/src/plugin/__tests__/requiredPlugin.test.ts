import { it } from "node:test";
import assert from "node:assert/strict";
import { encryptedDownload } from "./encryptedDownload.ts";
import { indexAppRequirements, matchingPlugin, validateDownload, linkKey } from "../requiredPlugin.ts";

const required = {pluginId: "market-a", versionId: "v2", pluginName: "星夜", version: "2", sha256Plain: "a".repeat(64)};
const plugin = {pluginId: "local-a", name: "星夜", enabled: true, blocked: false, packageSha256: "A".repeat(64)};
const manifest = {...required, ...encryptedDownload, downloadUrl: "https://api.hobjl-shop.top/v1/plugins/download/v2/file", size: 64};

it("按已购版本包名找回配套插件，机型审核声明优先且不串到其他版本", () => {
  const other = {...required, pluginId: "other"};
  const ext = {requiredPlugin: required};
  const index = indexAppRequirements([
    {name: "商品", ext, variants: [{watchface_id: "a", ext: {requiredPlugin: other}}, {package_name: "optional", ext: {requiredPlugin: null}}]},
    {name: "版本", variants: [{package_name: "b", ext}, {package_name: "c"}]},
  ], [{name: "市场", packageName: "a", ext: {requiredPlugin: other}}]);
  assert.deepEqual(index.get("a"), {plugin: other, appName: "商品"});
  assert.equal(index.has("optional"), false);
  assert.deepEqual(index.get("b"), {plugin: required, appName: "版本"});
  assert.equal(index.has("c"), false);
});

it("市场快应用按资源 ID 或包名匹配，缺少插件声明不展示入口", () => {
  const ext = {requiredPlugin: required};
  const index = indexAppRequirements([], [
    {name: "示例", watchfaceId: "a", packageName: "b", ext},
    {name: "旧版", appPackage: "c", ext},
    {name: "普通应用", packageName: "d"},
  ]);
  for (const id of ["a", "b", "c"]) assert.equal(index.get(id)?.plugin, required);
  assert.equal(index.has("d"), false);
});

it("只复用与配套发布包一致的本地插件，不信任同名和同版本", () => {
  assert.equal(matchingPlugin(required, [plugin], []), plugin);
  assert.equal(matchingPlugin(required, [{...plugin, packageSha256: "b".repeat(64)}], []), undefined);
  assert.throws(() => matchingPlugin({...required, sha256Plain:""}, [], []));
});
it("平台和本地停用均不能被自动安装绕过", () => {
  for (const id of ["market-a", "local-a"]) assert.throws(() => matchingPlugin(required, [plugin], [id]));
  assert.throws(() => matchingPlugin(required, [{...plugin, blocked:true}], []));
  assert.throws(() => matchingPlugin(required, [{...plugin, enabled:false}], []));
});
it("下载凭证的市场 ID、版本和哈希必须与作品一致", () => {
  validateDownload(required, manifest);
  for (const key of ["versionId", "pluginId", "sha256Plain"]) {
    assert.throws(() => validateDownload(required, {...manifest, [key]:"other"}));
  }
});
it("设备和安装类型隔离，表盘与快应用同名不串联", () => {
  assert.equal(linkKey("ABC", "dial", "1"), linkKey("abc", "dial", "1"));
  assert.notEqual(linkKey("ABC", "app", "1"), linkKey("abc", "dial", "1"));
  assert.notEqual(linkKey("AAA", "dial", "1"), linkKey("abc", "dial", "1"));
});
