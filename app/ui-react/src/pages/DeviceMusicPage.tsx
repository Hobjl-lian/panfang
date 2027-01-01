import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { CaretRight, MusicNotes, Playlist as PlaylistIcon } from "@phosphor-icons/react";
import { useAppCtx } from "../app/AppContext";
import { useTools } from "../app/DeviceToolsContext";
import { appendPage, deviceTools, toolError, type MusicSummary, type Song } from "../app/deviceTools";
import { PfButton, PfButtonGroup, PfListActions } from "../components/Button";
import { BottomSheet, ConfirmDialog, SheetHeader } from "../components/ModalSheet";
import { EmptyState, LoadError, LoadingState } from "../components/PageElements";
import { SelectionMarker } from "../components/SelectionMarker";
import { pickLocalFile } from "../plugin/frontbridge";
import { ToolPage, toolCard, toolList, toolName, toolRow, TransferProgress } from "./DeviceToolElements";

type Library = { summary: MusicSummary; songs: Song[]; next: number | null; ids: string[] };
type Action = { kind: "create" | "rename" | "delete" } | { kind: "remove"; song: Song };
const tabs = ["歌曲", "歌单"] as const;

export default function DeviceMusicPage() {
  return <ToolPage kind="music"><Music /></ToolPage>;
}

function Music() {
  const { currentStep, pushRoute, goBackOr, showToast } = useAppCtx();
  const { target, current, caps, playlist, setPlaylist, run, busy, transfer, progress } = useTools();
  const detail = currentStep === "device_playlist";
  const selected = detail ? playlist : undefined;
  const [tab, setTab] = useState<typeof tabs[number]>(playlist ? "歌单" : "歌曲");
  const [adding, setAdding] = useState(false);
  const [action, setAction] = useState<Action>();
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [library, setLibrary] = useState<Library>();
  const [failed, setFailed] = useState("");
  const lists = !!caps?.music.playlists;
  const showLists = !detail && lists && tab === "歌单";
  const loadingUpload = progress?.kind === "musicUpload";
  const canUpload = caps?.music.upload && caps.music.extensions.includes("mp3");

  useEffect(() => {
    if (!target || (detail && !selected)) return;
    let stale = false;
    const valid = () => !stale && current(target);
    setFailed("");
    setLibrary(undefined);
    void (async () => {
      const summary = await deviceTools.summary(target);
      if (!valid()) return;
      const ids = selected ? (await deviceTools.members(target, selected.id)).songIds : [];
      if (!valid()) return;
      const first = summary.songCount && !showLists ? appendPage([], await deviceTools.page(target, 0), 0)
        : { songs: [], next: null };
      if (valid()) setLibrary({ summary, ids, ...first });
    })().catch(e => { if (valid()) setFailed(toolError(e)); });
    return () => { stale = true; };
  }, [target, revision, selected?.id, showLists, detail]);

  if (detail && !selected) return <EmptyState title="请重新选择歌单" />;
  function edit(kind: "create" | "rename") {
    setName(kind === "rename" ? selected!.name : "");
    setError("");
    setAction({ kind });
  }
  function saveName() {
    if (!name.trim()) return;
    void run("music", t => selected ? deviceTools.rename(t, selected.id, name.trim()) : deviceTools.create(t, name.trim()),
      ({ playlist: item }) => {
        if (selected) setPlaylist(item);
        else refresh(n => n + 1);
        setAction(undefined);
      }, setError);
  }
  function confirm() {
    if (!action) return;
    setAction(undefined);
    if (action.kind === "remove") {
      void run("music", t => deviceTools.remove(t, action.song.id), ({ removed }) => {
        if (removed) refresh(n => n + 1);
        else setError("歌曲未删除，请重试");
      }, setError);
    } else if (selected) {
      void run("music", t => deviceTools.delete(t, selected.id), ({ removed }) => {
        if (!mounted.current) return;
        if (removed) goBackOr("device/music");
        else setError("歌单未删除，请重试");
      }, setError);
    }
  }
  function upload() {
    setError("");
    void run("music", async t => {
      const [uri] = await pickLocalFile({ title: "导入音乐", multiple: false, filters: [{ name: "MP3", extensions: ["mp3"] }] });
      if (!uri) return;
      // 系统文件选择器可能只提供文档编号。文件内容和大小由原生端再次校验。
      const last = decodeURIComponent(uri.split(/[?#]/)[0]).split(/[/\\]/).pop();
      if (last?.includes(".") && !/\.mp3$/i.test(last)) throw { code: "invalidFile" };
      const fileName = last && /\.mp3$/i.test(last) ? last : "音乐.mp3";
      return transfer(t, "musicUpload", taskId => deviceTools.upload(t, uri, fileName, taskId));
    }, result => {
      if (!result) return;
      showToast(result.duplicated ? "手表中已有这首歌" : "已导入手表", result.duplicated ? "info" : "success");
      refresh(n => n + 1);
    }, setError);
  }
  function more() {
    if (!library || library.next == null) return;
    const index = library.next;
    setError("");
    void run("music", async t => appendPage(library.songs, await deviceTools.page(t, index), index),
      page => setLibrary({ ...library, ...page }), setError);
  }
  function change(song: Song) {
    if (!library || !selected) return;
    setError("");
    void run("music", async t => {
      await deviceTools.change(t, selected.id, adding ? "add" : "remove", [song.id]);
      if (!current(t)) throw { code: "deviceChanged" };
      return deviceTools.members(t, selected.id);
    }, ({ songIds }) => setLibrary({ ...library, ids: songIds }), setError);
  }
  const summary = library?.summary;
  const limit = summary?.songlistLimit ?? 0;
  const full = !!summary && limit > 0 && summary.playlists.length >= limit;
  const members = new Set(library?.ids);
  const songs = library?.songs.filter(song => !selected || members.has(song.id) !== adding) ?? [];
  const hasMore = library?.next != null && (!selected || adding || songs.length < members.size);
  const naming = action?.kind === "create" || action?.kind === "rename";
  const close = () => { setAction(undefined); setError(""); };
  return <>
    {selected ? <>
      <h2 className={toolName + " pf-heading"}>{selected.name}</h2>
      <PfButtonGroup size="sm" columns={2}>
        <PfButton variant="secondary" disabled={!library || !!busy} onClick={() => edit("rename")}>重命名</PfButton>
        <PfButton variant="danger-soft" disabled={!library || !!busy} onClick={() => setAction({ kind: "delete" })}>删除歌单</PfButton>
      </PfButtonGroup>
    </> : lists && <div role="group" aria-label="音乐分类"
      className="pf-segments grid grid-cols-2 gap-1 rounded-full bg-[var(--pf-seg-bg)] p-1">
      <SelectionMarker selected={tab} options={tabs} />
      {tabs.map(label => <button type="button" className="min-h-11 rounded-full pf-fs-14 text-[var(--pf-muted)]"
        key={label} aria-pressed={label === tab} disabled={!!busy} onClick={() => { setTab(label); setError(""); }}>{label}</button>)}
    </div>}
    {loadingUpload && <div className={toolCard}><TransferProgress /></div>}
    {!naming && error && <p className="pf-note text-center text-balance" role="alert">{error}</p>}
    {failed ? <LoadError message={failed} onRetry={() => refresh(n => n + 1)} /> :
      !summary ? <LoadingState label={detail || showLists ? "正在读取歌单" : "正在读取歌曲"} /> :
      showLists ? <>
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <p className="pf-note tabular-nums">歌单 {summary.playlists.length}{limit > 0 && " / " + limit}</p>
          <PfButton size="sm" disabled={full || !!busy} onClick={() => edit("create")}>新建歌单</PfButton>
        </div>
        {full && <p className="pf-note">已达歌单上限</p>}
        {!summary.playlists.length ? <EmptyState icon={<PlaylistIcon />} title="暂无歌单" /> :
          <section className={toolList + " py-2"}>
            {summary.playlists.map(item => <button type="button" disabled={!!busy} className="flex w-full min-h-[44px] items-center gap-3 py-3 text-left pf-press" key={item.id}
              onClick={() => { setPlaylist(item); pushRoute("device/music/playlist"); }}>
              <PlaylistIcon size={22} className="shrink-0" weight="duotone" />
              <span className={toolName + " flex-1 pf-fs-16"}>{item.name}</span>
              <CaretRight size={16} className="shrink-0 text-[var(--pf-muted)]" />
            </button>)}
          </section>}
      </> : <>
        <div className="flex flex-wrap gap-3 items-center justify-between">
          <p className="pf-note tabular-nums">{selected ? adding ? "选择要添加的歌曲" : "歌单中有 " + members.size + " 首" : "已存 " + summary.songCount + " 首"}</p>
          {selected ? <PfButton size="sm" disabled={!!busy} onClick={() => setAdding(!adding)}>{adding ? "完成" : "添加歌曲"}</PfButton>
            : canUpload && <PfButton size="sm" onClick={upload} disabled={!!busy}>导入音乐</PfButton>}
        </div>
        {songs.length ? <section className={toolList}>
          {songs.map(song => <div key={song.id} className={toolRow}>
            <div className="min-w-0 flex-1">
              <div className={toolName + " pf-fs-16 font-medium"}>{song.name}</div>
              {song.artist && <div className="pf-scroll-name mt-1 pf-note">{song.artist}</div>}
            </div>
            <PfListActions name={song.name} label={!selected ? "删除" : adding ? "添加" : "移除"}
              variant={adding ? "primary-soft" : "danger-soft"} disabled={!!busy}
              onAction={() => selected ? change(song) : setAction({ kind: "remove", song })} />
          </div>)}
        </section> : <EmptyState icon={<MusicNotes />} title={hasMore ? "本页暂无匹配歌曲"
          : adding ? "暂无可添加的歌曲" : selected ? "歌单内暂无歌曲" : "暂无歌曲"} />}
        {hasMore && <div className="text-center">
          <PfButton size="sm" variant="secondary" disabled={!!busy} onClick={more}>加载更多</PfButton>
        </div>}
      </>}
    <BottomSheet plainMask open={naming} onClose={close} locked={!!busy}>
      <div className="p-5 pt-2 space-y-4 text-center">
        <SheetHeader onClose={close} disabled={!!busy}>{selected ? "重命名歌单" : "新建歌单"}</SheetHeader>
        <input className="block min-w-0 w-full text-center rounded-xl p-3 bg-[var(--pf-bg-5)] pf-fs-16 placeholder:text-[var(--pf-muted)] placeholder:opacity-100"
          value={name} aria-label="歌单名称" placeholder="歌单名称" maxLength={64} disabled={!!busy}
          onChange={e => { setName(e.target.value); setError(""); }} />
        {error && <p role="alert" className="pf-note">{error}</p>}
        <PfButtonGroup columns={2}>
          <PfButton variant="secondary" disabled={!!busy} onClick={close}>取消</PfButton>
          <PfButton disabled={!!busy || !name.trim()} onClick={saveName}>{selected ? "保存" : "新建"}</PfButton>
        </PfButtonGroup>
      </div>
    </BottomSheet>
    <ConfirmDialog open={action?.kind === "remove" || action?.kind === "delete"} danger
      title={selected ? "删除歌单？" : "删除歌曲？"} confirmLabel="删除" onConfirm={confirm} onCancel={close}
      itemName={action?.kind === "remove" ? action.song.name : selected?.name}
      description={selected ? "手表中的歌曲会保留。" : "将从手表和所有歌单中删除。"} />
  </>;
}
