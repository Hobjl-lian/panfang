import { test } from "node:test";
import assert from "node:assert/strict";
import { photoFiles, collectPhotos, sortedPhotos, photoOrderRequest, installedPhotoId, photoLayers } from "./photoTemplates.ts";
import type { MarketFace } from "../tauri";
import type { PaidProduct } from "./types";
import type { ShowcaseManifest } from "../components/MarketShowcase";

type Source = Parameters<typeof collectPhotos>[0];
const face = (id: string, extra: Partial<MarketFace> = {}): MarketFace => ({
  id, variantId: id, name: "同名作品", tags: ["相册表盘"], watchfaceId: id,
  screen: [336,480], coverUrl: id + ".png", kind: "free", ...extra,
});
const order: PaidProduct = {
  product_id: "pro", name: "同名作品", tags: ["照片"], variants: [{
    variant_id: "v", name: "标准", device_models: [], latest_version: "1", screen: [336,480],
    packages: ["a","b"].map(id => ({ file_id: id, watchface_id: id })),
  }],
};
const formal = (fileId: string) => ({ channel: "formal", productId: "pro", variantId: "v", fileId });
const free = (id: string) => ({ channel: "free", productId: id, variantId: id, fileId: id });
const dial = (id: string, isCurrent = false) => ({ id, isCurrent, name: id, isPhotoDial: true });
function rows(faces: MarketFace[], extra: Partial<Source> = {}) {
  return collectPhotos({
    faces, products: [], installs: [], dials: [], screen: [336,480], connected: true,
    access: "ready", vivo: false, archived: () => true, excluded: () => false,
    preview: d => d.id, variant: p => p.variants[0], allowed: () => true, layers: () => false, ...extra,
  });
}

test("同名不同作者、自营免费、未公开已购与下架留档全部收齐，不用名字推定第三方授权", () => {
  const data = rows([face("own"), face("one", {creator_name:"甲", kind:"paid"}),
    face("two", {creatorName:"乙", tags:[], categories:{features:["album"]}})],
    { products:[order], dials:[dial("old")] });
  assert.deepEqual(data.map(i => i.state), ["free","locked","free","owned","editable"]);
  assert.equal(data[3].ownedVariant?.variant_id, "v");
});

test("同款多包合为一张，优先当前款，只有本次实际安装成功的包才可带入试做照片", () => {
  const data = rows(["a","b"].map(id => face(id, {paidProductId:"pro"})), {
    products:[order], sources:{a:formal("a"),b:formal("b")}, dials:[dial("a"),dial("b", true),dial("c")],
    installs:[{product_id:"pro",variant_id:"v",dials:["c"],version:"1",sha:"",at:0}],
  });
  assert.equal(data.length, 1);
  assert.deepEqual(data[0].dialIds, ["a","b","c"]);
  assert.equal(data[0].editable[0].id, "b");
  const files = order.variants[0].packages!;
  assert.equal(installedPhotoId(files, ["a","b"], "a", "b"), "a");
  assert.equal(installedPhotoId(files, ["b"], "a", "b"), "b");
  assert.equal(installedPhotoId(files, [], "a", null), null);
});

test("集市试用不算购买。已装无档且免费时重装，权益读取期间不先显示未解锁", () => {
  const paid = face("a",{paidProductId:"pro",hasTrial:true,installed:true});
  const installed = { dials:[dial("a")], archived: () => false };
  assert.equal(rows([paid], installed)[0].state, "locked");
  assert.equal(rows([paid], { ...installed, sources:{a:formal("a")}, products:[order] })[0].state, "reinstall");
  assert.equal(rows([face("a")], {...installed, sources:{a:free("a")}})[0].state, "reinstall");
  assert.equal(rows([paid], {access:"checking"})[0].state, "checking");
  assert.equal(rows([paid], {access:"retry"})[0].state, "retry");
  const withLayers = { ...paid, showcaseUrl:"demo" };
  assert.equal(rows([withLayers], { layers:() => undefined })[0].state, "checking");
  assert.equal(rows([withLayers], { layers:() => "retry" })[0].state, "retry");
  assert.equal(rows([withLayers], { layers:() => true })[0].state, "trial");
});

test("仅内置素材或有同屏换图层的展柜允许试做，单纯动画、同编号第三方均不冒用素材", () => {
  const f = face("123520567000",{kind:"paid", tags:[]});
  const manifest = {screen:[336,480], panes:[{kind:"gallery",styles:[{plate:"x"}]}]} as ShowcaseManifest;
  assert.equal(photoLayers(manifest, [336,480]).length, 1);
  assert.equal(photoLayers(manifest, [212,520]).length, 0);
  const data = rows([f,face("ext",{kind:"paid",source:"ext",watchfaceId:f.id,animationUrl:"x"}),
    face("layers",{kind:"paid",creatorName:"甲",showcaseUrl:"demo"})], {layers:() => true});
  assert.deepEqual(data.map(i => i.state), ["trial","locked","trial"]);
});

test("检测结果优先，屏蔽、停用、维护、非表盘和不适配项目不会从本地留档复活", () => {
  const faces = [face("no",{supportsPhoto:false}),face("yes",{supports_photo:true,tags:[]}),
    face("off",{security_disabled:true}),face("down",{maintenance:true}),face("lua"),
    face("app",{restype:"native_bin"}),face("device")];
  const src = {dials:faces.map(f=>dial(f.id)),excluded:(id:string)=>id==="lua",allowed:(f:MarketFace)=>f.id!=="device"};
  assert.deepEqual(rows(faces,src).map(i=>i.face?.id),["yes"]);
  assert.deepEqual(rows(faces,{...src,vivo:true}),[]);
  assert.deepEqual(rows([], {products:[order],variant:()=>null}),[]);
});

test("首页和选择页各按返回顺序展示，离线按可编辑、已购和目录原序展示", () => {
  const faces = [face("first"),face("second"),face("b",{paidProductId:"pro"})];
  const list = rows(faces,{products:[order],sources:{second:free("second")},dials:[dial("second"),dial("private")]});
  const ids = (home:boolean, keys?:string[]) => sortedPhotos(list,home,keys).map(i => i.id);
  assert.deepEqual(ids(true, ["local:private","paid:pro","market:second"]), ["paid:pro","market:second","market:first","local:private"]);
  assert.deepEqual(ids(false, ["market:second","missing","market:first"]), ["market:second","market:first","paid:pro","local:private"]);
  assert.deepEqual(ids(true), ["market:second","local:private","paid:pro","market:first"]);
  assert.deepEqual(ids(false), ids(true));
  assert.deepEqual(list.map(x=>x.id), ["market:first","market:second","paid:pro","local:private"]);
  assert.deepEqual(photoOrderRequest([...list,...list],faces),
    {scene:"photo", ownedKeys:["paid:pro"], editableKeys:["market:second"]});
  assert.deepEqual(photoOrderRequest(list,[]),{scene:"photo",ownedKeys:["paid:pro"],editableKeys:[]});
});

test("未上架已购相册参与排序，可编辑模板按返回顺序排在普通已购前，本地留档不上传", () => {
  const other = { ...order, product_id:"other", variants:[{...order.variants[0], packages:[
    {file_id:"c", watchface_id:"c"},
  ]}] };
  const list = rows([], {products:[other,order], sources:{a:formal("a")}, dials:[dial("a"),dial("private")]});
  assert.deepEqual(list.map(i => i.id), ["paid:other","paid:pro","local:private"]);
  assert.deepEqual(photoOrderRequest(list,[]), {
    scene:"photo", ownedKeys:["paid:other","paid:pro"], editableKeys:["paid:pro"],
  });
  const catalogKeys = ["paid:pro","paid:other"];
  assert.deepEqual(sortedPhotos(list,false,catalogKeys).map(i => i.id), [...catalogKeys,"local:private"]);
});

test("选款清单按文件编号补齐，过滤停用、不可换图和本机 Lua 款，部分完成只取实装款", () => {
  const variant = { ...order.variants[0], packages: [
    {file_id:"blocked",security_disabled:true}, {file_id:"static",supportsPhoto:false},
    {file_id:"one",watchface_id:"a"}, {file_id:"lua",watchface_id:"b"},
  ] };
  const files = photoFiles(["one","lua","blocked","static"].map(file_id => ({file_id})), variant, id => id === "b");
  assert.deepEqual(files, [{file_id:"one",watchface_id:"a"}]);
  assert.equal(installedPhotoId(files, ["one"], "a", "actual", ["actual"]), "actual");
});

test("集市甲未安装、本地同号乙已安装，只有真归属的乙能展示、预览和打开留档", () => {
  const a = face("A", { creatorName:"甲", watchfaceId:"same", installed:true, coverUrl:"" });
  const b = face("B", { creatorName:"乙", watchfaceId:"same" });
  const dials = [dial("same")];
  for (const origin of [undefined, free("B"), { ...free("A"), channel:"trial" }, { ...free("A"), variantId:"B" }]) {
    const [first, second] = rows([a,b], { dials, sources:{same:origin ?? null} });
    assert.equal(first.state, "free");
    assert.deepEqual(first.editable, []);
    assert.equal(first.preferred, undefined);
    assert.equal(first.preview, "");
    assert.equal(second.state, origin?.productId === "B" ? "editable" : "free");
  }
  const paid = face("paid", {paidProductId:"pro",watchfaceId:"a"});
  for (const source of [formal("b"), {...formal("a"),productId:"other"}, {...formal("a"),channel:"trial"}]) {
    const [row] = rows([paid], {products:[order],dials:[dial("a")],sources:{a:source},
      installs:[{product_id:"pro",variant_id:"v",dials:["a"],version:"1",sha:"",at:0}]});
    assert.equal(row.state,"owned");
    assert.deepEqual(row.editable,[]);
  }
});
