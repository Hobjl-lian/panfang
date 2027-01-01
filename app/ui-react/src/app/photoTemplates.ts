import catalog from "./albumCatalog.json" with { type: "json" };
import { orderByIds } from "./marketOrder.ts";
import type { MarketFace, PhotoDetection } from "../tauri";
import type { InstalledDial, PaidInstallRecord, PaidProduct, PaidVariant, PaidFile } from "./types";
import { isFirmwareBound, isMarketQuickApp, isPaidMarketFace, isPaidQuickApp, resourceCreator } from "./firmwareResources.ts";
import type { ShowcaseManifest } from "../components/MarketShowcase";

const packs: Record<string, { group: string; screen: number[] }> = catalog;
const detection = (v?: PhotoDetection) => v?.supportsPhoto ?? v?.supports_photo;
const disabled = (v?: PhotoDetection) => v?.securityDisabled || v?.security_disabled;
export const ownAlbum = (face: MarketFace) =>
  (!face.source || face.source === "own") && !resourceCreator(face);
export const nativeAlbum = (face: MarketFace, id = face.watchfaceId) =>
  !!id && ownAlbum(face) && packs[id]?.screen.join() === face.screen.join();

export function isAlbumFace(face: MarketFace) {
  return detection(face) ?? (nativeAlbum(face) ||
    !!face.categories?.features?.some(tag => tag === "album" || tag === "相册定制") ||
    !!face.tags?.some(tag => /相册|照片/.test(tag)));
}

export function photoLayers(manifest: ShowcaseManifest | null, screen: number[]) {
  if (manifest?.screen.join() !== screen.join()) return [];
  for (const kind of ["photo", "gallery", "video"]) {
    const pane = manifest.panes.find(p => p.kind === kind);
    if (pane?.kind === "depth") continue;
    const styles = pane?.styles.filter(s => s.plate || s.timeUrl);
    if (styles?.length) return styles;
  }
  return [];
}

export type PhotoState = "editable" | "reinstall" | "owned" | "free" | "trial" | "locked" | "checking" | "retry";
export type PhotoItem = {
  id: string; name: string; screen: [number, number]; preview: string;
  face?: MarketFace; ownedPaid?: PaidProduct; ownedVariant?: PaidVariant;
  dialIds: string[]; preferred?: string; editable: InstalledDial[]; state: PhotoState;
};
export type PhotoOrigin = { channel: string; productId: string; variantId: string; fileId: string };
export type PhotoSources = Record<string, PhotoOrigin | null>;

// 同编号可被不同作者、外部文件和试用版覆盖。历史安装及目录的 installed 标记均不能证明当前归属。
export function belongsToPhoto(origin: PhotoOrigin | null | undefined, face: MarketFace,
  product?: PaidProduct, variant?: PaidVariant | null, id?: string) {
  if (!origin?.productId || !origin.variantId) return false;
  if (!isPaidMarketFace(face)) {
    return origin.channel === "free" && origin.productId === face.id && origin.variantId === face.variantId &&
      (!origin.fileId || origin.fileId === face.variantId);
  }
  if (!product || !variant || origin.channel !== "formal" || origin.productId !== product.product_id ||
      origin.variantId !== variant.variant_id || (face.paidProductId && face.paidProductId !== origin.productId)) return false;
  if (!variant.packages?.length) return true;
  return variant.packages.some(pkg => pkg.file_id === origin.fileId && !!origin.fileId &&
    (!pkg.watchface_id || pkg.watchface_id === id) && !disabled(pkg) && detection(pkg) !== false);
}

type Source = {
  sources?: PhotoSources;
  faces: MarketFace[]; products: PaidProduct[]; installs: PaidInstallRecord[];
  dials: InstalledDial[]; screen: [number, number]; vivo: boolean; connected: boolean;
  access: "checking" | "retry" | "ready";
  variant: (p: PaidProduct) => PaidVariant | null | undefined;
  allowed: (face: MarketFace) => boolean;
  archived: (id: string) => boolean; excluded: (id: string) => boolean;
  preview: (d: InstalledDial) => string | null | undefined;
  layers: (face: MarketFace) => boolean | undefined | "retry";
};

function privateFace(p: PaidProduct, v: PaidVariant, fallback: Source["screen"]): MarketFace {
  const [w,h] = v.screen;
  return {
    ...p, ...v, id: "paid:" + p.product_id, variantId: v.variant_id,
    name: p.name, kind: "paid", paidProductId: p.product_id, tags: p.tags ?? [],
    creatorName: resourceCreator(v) || resourceCreator(p), screen: w && h ? [w,h] : fallback,
    watchfaceId: v.watchface_id || v.packages?.find(pkg => pkg.watchface_id)?.watchface_id || undefined,
    coverUrl: v.coverUrl || v.cover_url || p.coverUrl || p.cover_url || "",
  };
}

export function collectPhotos(s: Source): PhotoItem[] {
  if (s.vivo) return [];
  const indexed = new Map(s.products.map(p => [p.product_id, p]));
  const named = new Map<string, number>();
  for (const f of s.faces) {
    if (isPaidMarketFace(f) && ownAlbum(f)) named.set(f.name.trim(), (named.get(f.name.trim()) ?? 0) + 1);
  }
  const groups = new Map<string, { faces: MarketFace[]; product?: PaidProduct }>();
  for (const f of s.faces) {
    const paid = isPaidMarketFace(f);
    // 旧数据仅在双方都为自营、唯一同名且没有商品编号时关联。
    const legacy = paid && !f.paidProductId && ownAlbum(f) && named.get(f.name.trim()) === 1
      ? s.products.filter(p => !resourceCreator(p) && !p.variants.some(resourceCreator) && p.name.trim() === f.name.trim()) : [];
    const product = f.paidProductId ? indexed.get(f.paidProductId) : legacy.length === 1 ? legacy[0] : undefined;
    const key = f.paidProductId || product?.product_id;
    const id = key ? "paid:" + key : "market:" + f.id;
    const group = groups.get(id) ?? { faces: [] as MarketFace[], product };
    group.faces.push(f);
    groups.set(id, group);
  }
  for (const product of s.products) {
    const id = "paid:" + product.product_id;
    if (!groups.has(id)) groups.set(id, { faces: [], product });
  }
  const dialMap = new Map(s.dials.map(d => [d.id, d]));
  const taken = new Set<string>();
  const result: PhotoItem[] = [];
  for (const [id, { faces, product }] of groups) {
    // 大目录中，普通表盘既无相册标记也没有本机留档，无需再做设备和授权匹配。
    if (!product && !faces.some(f => isAlbumFace(f) || (f.watchfaceId && dialMap.has(f.watchfaceId)))) continue;
    const v = product ? s.variant(product) ?? undefined : undefined;
    const files = v?.packages ?? [];
    const records = product && v ? s.installs.filter(r => r.product_id === product.product_id &&
      r.variant_id === v.variant_id).flatMap(r => r.dials) : [];
    const ids = [...new Set([...faces.map(f => f.watchfaceId), v?.watchface_id,
      ...files.map(p => p.watchface_id), ...records].filter((x): x is string => !!x))];
    ids.forEach(x => taken.add(x)); // 被屏蔽或停用的项目不能再从本地兜底出现。
    if (product && ((s.connected && !v) || isPaidQuickApp(product, v) || isFirmwareBound(product) ||
        (v && isFirmwareBound(v)))) continue;
    const privateRow = product && v ? privateFace(product, v, s.screen) : undefined;
    if (disabled(product) || disabled(v) || v?.maintenance || (privateRow && !s.allowed(privateRow))) continue;
    if (files.length && files.every(pkg => disabled(pkg) || detection(pkg) === false)) continue;
    const valid = (faces.length ? faces : privateRow ? [privateRow] : []).filter(f =>
      !disabled(f) && !f.maintenance && detection(f) !== false && !isFirmwareBound(f) && !isMarketQuickApp(f) && s.allowed(f));
    const first = valid.find(f => f.showcaseUrl) ?? valid.find(f => f.animationUrl) ?? valid[0];
    if (!first) continue;
    const face = { ...first, creatorName: resourceCreator(first) || privateRow?.creatorName };
    const denied = new Set([...files.filter(p => disabled(p) || detection(p) === false).map(p => p.watchface_id),
      ...faces.filter(f => !valid.includes(f) || detection(f) === false).map(f => f.watchfaceId)]);
    const dialIds = ids.filter(x => !denied.has(x) && !s.excluded(x));
    if (ids.length && !dialIds.length) continue;
    const builtIn = dialIds.find(x => nativeAlbum(face, x));
    if (builtIn || !face.watchfaceId || !dialIds.includes(face.watchfaceId)) face.watchfaceId = builtIn ?? dialIds[0];
    const installed = dialIds.filter(id => s.connected && belongsToPhoto(s.sources?.[id], face, product, v, id))
      .map(id => dialMap.get(id)).filter((d): d is InstalledDial => !!d)
      .sort((a,b) => +b.isCurrent - +a.isCurrent);
    const editable = installed.filter(d => s.archived(d.id));
    const detected = detection(v) ?? detection(first) ?? detection(product);
    if (!(detected ?? (builtIn || valid.some(isAlbumFace) || files.some(p => detection(p) && !disabled(p)) ||
        product?.tags?.some(t => /相册|照片/.test(t)) || editable.some(d => d.isPhotoDial)))) continue;
    const paid = isPaidMarketFace(face);
    const trial = builtIn ? true : paid && !product && face.showcaseUrl ? s.layers(face) : false;
    const state: PhotoState = paid && s.access !== "ready" ? s.access
      : paid && !product ? trial === undefined ? "checking" : trial === "retry" ? "retry" : trial ? "trial" : "locked"
      : editable.length ? "editable" : installed.length ? "reinstall" : paid ? "owned" : "free";
    result.push({ id, face, name: face.name, screen: face.screen, preview: face.coverUrl || privateRow?.coverUrl ||
      (editable[0] && s.preview(editable[0])) || "", ownedPaid: product, ownedVariant: v, dialIds, preferred: installed[0]?.id, editable, state });
  }
  for (const d of s.dials) {
    if (taken.has(d.id) || s.sources?.[d.id]?.channel === "trial" || !d.isPhotoDial || !s.archived(d.id) || s.excluded(d.id)) continue;
    result.push({ id: "local:" + d.id, name: d.name, screen: s.screen, preview: s.preview(d) || "",
      editable: [d], dialIds: [d.id], state: "editable" });
  }
  return result;
}

export function photoOrderRequest(items: PhotoItem[], faces: MarketFace[]) {
  const listed = new Set(faces.map(f => f.paidProductId ? "paid:" + f.paidProductId : "market:" + f.id));
  const owned = new Set<string>();
  const editable = new Set<string>();
  for (const item of items) {
    if (!listed.has(item.id) && !item.id.startsWith("paid:")) continue;
    if (item.ownedPaid) owned.add(item.id);
    if (item.state === "editable") editable.add(item.id);
  }
  return { scene: "photo" as const, ownedKeys: [...owned].sort(), editableKeys: [...editable].sort() };
}

export function sortedPhotos(items: PhotoItem[], _home: boolean, serverKeys?: string[]) {
  if (Array.isArray(serverKeys)) {
    const local = (x: PhotoItem) => x.id.startsWith("local:");
    return [...orderByIds(items.filter(x => !local(x)), serverKeys), ...items.filter(local)];
  }
  const rank = (x: PhotoItem) => x.state === "editable" ? 0 : x.state === "owned" ? 1 : 2;
  return items.slice().sort((a, b) => rank(a) - rank(b));
}

// 文件清单以本次授权返回为准，按文件编号补全表盘编号。禁止按数组下标对应款式。
export function photoFiles(files: PaidFile[], variant: PaidVariant, excluded: (id: string) => boolean) {
  const packages = new Map(variant.packages?.map(pkg => [pkg.file_id, pkg]));
  return files.flatMap(file => {
    const pkg = packages.get(file.file_id);
    const id = file.watchface_id || pkg?.watchface_id;
    if (disabled(pkg) || detection(pkg) === false || (id && excluded(id))) return [];
    return [{ ...file, watchface_id: id }];
  });
}

export function installedPhotoId(files: PaidFile[], done: string[], preferred: string | undefined, last?: string | null, installed?: string[]) {
  const ids = files.filter(f => done.includes(f.file_id)).map(f => f.watchface_id).filter(Boolean);
  const actual = installed?.length ? installed : ids;
  return (preferred && actual.includes(preferred) ? preferred : last || actual[actual.length - 1]) || null;
}
