use super::*;
use corelib::device::xiaomi::UploadSession;
use md5::{Digest, Md5};
use pb::xiaomi::protocol::{self, songlist::request::Cmd};
use std::io::{Read, Seek, SeekFrom, Write};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};

const MAX_INDEX: u32 = 100_000;
const ID_SIZE: usize = 16;
const MAX_MP3: u64 = 64 * 1024 * 1024;

fn decode_id(id: &str) -> Result<[u8; ID_SIZE]> {
    let mut bytes = [0; ID_SIZE];
    hex::decode_to_slice(id, &mut bytes).map_err(|_| rejected("歌曲编号无效，请刷新后重试"))?;
    Ok(bytes)
}

// 设备协议用二进制编号，RPC 中为 Base64。只在主窗口边界转成十六进制。
fn song_json(song: protocol::Song) -> Result<Value> {
    if song.id.len() != ID_SIZE {
        return Err(invalid_response());
    }
    Ok(
        json!({"id":hex::encode(song.id),"name":song.name,"size":song.size,
        "duration":song.duration,"artist":song.artist,"album":song.album}),
    )
}

async fn summary(session: &DeviceToolSession) -> Result<protocol::SongSummary> {
    let v = session
        .call("media.song_summary", json!({"timeoutMs":12000}), 12)
        .await?;
    serde_json::from_value(v).map_err(|_| invalid_response())
}

#[tauri::command]
pub(crate) async fn device_music_summary(
    window: WebviewWindow,
    target: DeviceTarget,
) -> Result<Value> {
    require_main(&window)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    let s = summary(&session).await?;
    // 目前只开放 MP3，其他音频格式即使设备报告支持也不开放上传。
    Ok(
        json!({"songCount":s.song_count,"songlistLimit":s.songlist_limit,"playlists":s.list,"supportFormats":["mp3"]}),
    )
}

fn page_json(index: u32, page: protocol::song::GetResponse) -> Result<Value> {
    let next = (!page.list.is_empty() && page.next_index > index && page.next_index < MAX_INDEX)
        .then_some(page.next_index);
    let songs = page
        .list
        .into_iter()
        .map(song_json)
        .collect::<Result<Vec<_>>>()?;
    Ok(json!({"songs":songs,"nextIndex":next,"hasMore":next.is_some()}))
}

#[tauri::command]
pub(crate) async fn device_music_page(
    window: WebviewWindow,
    target: DeviceTarget,
    index: u32,
) -> Result<Value> {
    require_main(&window)?;
    if index >= MAX_INDEX {
        return Err(rejected("已达到歌曲读取上限"));
    }
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    let page = session
        .call("media.song_page", json!({"index":index}), 15)
        .await?;
    page_json(
        index,
        serde_json::from_value(page).map_err(|_| invalid_response())?,
    )
}

#[tauri::command]
pub(crate) async fn device_music_remove(
    window: WebviewWindow,
    target: DeviceTarget,
    song_id: String,
) -> Result<Value> {
    require_main(&window)?;
    let id = decode_id(&song_id)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    let v = session
        // 内层等回执 15 秒，外层也设上限，覆盖请求派发卡住的情况。
        .call("media.remove_song", json!({"songId":hex::encode(id)}), 16)
        .await?;
    Ok(json!({"removed":v["success"].as_bool().ok_or_else(invalid_response)?}))
}

fn playlist_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 64 || name.chars().any(char::is_control) {
        return Err(rejected("歌单名称需为 1 到 64 个字符"));
    }
    Ok(name)
}

fn check_playlist(v: Value) -> Result<Vec<String>> {
    use protocol::songlist::response::Code;
    let response: protocol::songlist::Response =
        serde_json::from_value(v).map_err(|_| invalid_response())?;
    match Code::try_from(response.code).map_err(|_| invalid_response())? {
        Code::NoError => (),
        Code::CmdNotSupport => return Err(unsupported()),
        Code::ExceedLimit => return Err(rejected("已达到手表的歌单或歌曲数量上限")),
        Code::IdExist => return Err(rejected("歌单已存在，请刷新后重试")),
        Code::IdNotFound => return Err(rejected("未找到歌单或歌曲，请刷新后重试")),
    }
    if response.song_ids.len() % ID_SIZE != 0 {
        return Err(invalid_response());
    }
    Ok(response
        .song_ids
        .chunks_exact(ID_SIZE)
        .map(hex::encode)
        .collect())
}

async fn playlist(
    session: &DeviceToolSession,
    cmd: Cmd,
    id: u32,
    name: &str,
    song_ids: Vec<u8>,
) -> Result<Vec<String>> {
    let media_id = match cmd {
        Cmd::Add => 4,
        Cmd::Remove => 5,
        Cmd::Rename => 6,
        Cmd::QuerySong => 7,
        Cmd::AddSong => 8,
        Cmd::RemoveSong => 9,
    };
    let request = protocol::songlist::Request {
        cmd: cmd as i32,
        id,
        name: name.into(),
        song_ids,
    };
    check_playlist(
        session
            .call(
                "media.songlist",
                json!({"mediaId":media_id,"request":request}),
                15,
            )
            .await?,
    )
}

#[tauri::command]
pub(crate) async fn device_playlist_members(
    window: WebviewWindow,
    target: DeviceTarget,
    playlist_id: u32,
) -> Result<Value> {
    require_main(&window)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    let ids = playlist(&session, Cmd::QuerySong, playlist_id, "", vec![]).await?;
    Ok(json!({"songIds":ids}))
}

#[tauri::command]
pub(crate) async fn device_playlist_create(
    window: WebviewWindow,
    target: DeviceTarget,
    name: String,
) -> Result<Value> {
    require_main(&window)?;
    let name = playlist_name(&name)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    // ADD 应答不含新编号，在同一把锁内取未使用的正整数编号。
    let s = summary(&session).await?;
    let used: std::collections::HashSet<_> = s.list.iter().map(|p| p.id).collect();
    if s.songlist_limit > 0 && used.len() >= s.songlist_limit as usize {
        return Err(rejected("已达到手表的歌单数量上限"));
    }
    let id = (1..=u32::MAX)
        .find(|i| !used.contains(i))
        .ok_or_else(invalid_response)?;
    playlist(&session, Cmd::Add, id, name, vec![]).await?;
    Ok(json!({"playlist":{"id":id,"name":name,"songCount":0}}))
}

#[tauri::command]
pub(crate) async fn device_playlist_rename(
    window: WebviewWindow,
    target: DeviceTarget,
    playlist_id: u32,
    name: String,
) -> Result<Value> {
    require_main(&window)?;
    let name = playlist_name(&name)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    let mut p = summary(&session)
        .await?
        .list
        .into_iter()
        .find(|p| p.id == playlist_id)
        .ok_or_else(|| rejected("歌单已不存在，请刷新列表"))?;
    playlist(&session, Cmd::Rename, playlist_id, name, vec![]).await?;
    p.name = name.into();
    Ok(json!({"playlist":p}))
}

#[tauri::command]
pub(crate) async fn device_playlist_delete(
    window: WebviewWindow,
    target: DeviceTarget,
    playlist_id: u32,
) -> Result<Value> {
    require_main(&window)?;
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    playlist(&session, Cmd::Remove, playlist_id, "", vec![]).await?;
    Ok(json!({"removed":true}))
}

#[tauri::command]
pub(crate) async fn device_playlist_change_songs(
    window: WebviewWindow,
    target: DeviceTarget,
    playlist_id: u32,
    action: String,
    song_ids: Vec<String>,
) -> Result<Value> {
    require_main(&window)?;
    let cmd = match action.as_str() {
        "add" => Cmd::AddSong,
        "remove" => Cmd::RemoveSong,
        _ => return Err(rejected("不支持该歌单操作")),
    };
    if song_ids.is_empty() || song_ids.len() > 1024 {
        return Err(rejected("请一次选择 1 到 1024 首歌曲"));
    }
    let mut bytes = Vec::with_capacity(song_ids.len() * ID_SIZE);
    for id in song_ids {
        bytes.extend_from_slice(&decode_id(&id)?);
    }
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    playlist(&session, cmd, playlist_id, "", bytes).await?;
    // 部分固件修改回包只有结果码，需要重新查询完整成员。
    let ids = playlist(&session, Cmd::QuerySong, playlist_id, "", vec![]).await?;
    Ok(json!({"songIds":ids}))
}

fn invalid_mp3() -> ToolError {
    error("invalidFile", "请选择非空且不超过 64 MB 的 MP3 文件")
}

// 不能把 ID3 标签本身当作音频。跳过可变长标签，再检查首帧的 MPEG Layer III 标志。
fn validate_mp3(mut file: impl Read + Seek) -> Result<()> {
    let mut bytes = [0; 10];
    file.read_exact(&mut bytes).map_err(|_| invalid_mp3())?;
    if bytes.starts_with(b"ID3") {
        if !(2..=4).contains(&bytes[3]) || bytes[6..].iter().any(|b| *b >= 128) {
            return Err(invalid_mp3());
        }
        let size = bytes[6..]
            .iter()
            .fold(0u64, |n, b| (n << 7) + u64::from(*b));
        let footer = if bytes[3] == 4 && bytes[5] & 0x10 != 0 {
            10
        } else {
            0
        };
        file.seek(SeekFrom::Start(10 + size + footer))
            .map_err(|_| invalid_mp3())?;
        file.read_exact(&mut bytes).map_err(|_| invalid_mp3())?;
    }
    if bytes[0] != 0xff
        || bytes[1] & 0xe6 != 0xe2
        || bytes[1] & 0x18 == 0x08
        || matches!(bytes[2] >> 4, 0 | 15)
        || bytes[2] & 12 == 12
    {
        return Err(invalid_mp3());
    }
    Ok(())
}

fn stage_mp3(
    mut input: impl Read,
    mut output: impl Read + Write + Seek,
    check: impl Fn() -> Result<()>,
) -> Result<(u32, Vec<u8>)> {
    let mut hash = Md5::new();
    let mut size = 0u64;
    let mut buf = [0u8; 64 * 1024];
    loop {
        check()?;
        let n = input.read(&mut buf).map_err(|_| invalid_mp3())?;
        if n == 0 {
            break;
        }
        size += n as u64;
        if size > MAX_MP3 {
            return Err(invalid_mp3());
        }
        hash.update(&buf[..n]);
        output.write_all(&buf[..n]).map_err(|_| save_failed())?;
    }
    output.flush().map_err(|_| save_failed())?;
    output.rewind().map_err(|_| save_failed())?;
    validate_mp3(output)?;
    Ok((size as u32, hash.finalize().to_vec()))
}

fn prepare_upload(
    app: AppHandle,
    uri: String,
    name: String,
    bound: UploadSession,
) -> Result<(tempfile::NamedTempFile, protocol::Song)> {
    let path = std::path::Path::new(&name);
    if !path
        .extension()
        .is_some_and(|s| s.eq_ignore_ascii_case("mp3"))
        || name.contains(['/', '\\'])
        || name.chars().any(char::is_control)
    {
        return Err(invalid_mp3());
    }
    let title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(invalid_mp3)?;
    let source = match uri.parse::<FilePath>().map_err(|_| invalid_mp3())? {
        FilePath::Url(u) if u.scheme() == "content" && u.host_str().is_some() => FilePath::Url(u),
        FilePath::Url(u) if u.scheme() == "file" => {
            FilePath::Path(u.to_file_path().map_err(|_| invalid_mp3())?)
        }
        FilePath::Path(p) => FilePath::Path(p),
        _ => return Err(invalid_mp3()),
    };
    if let FilePath::Path(p) = &source {
        if !p.is_absolute()
            || !p.extension().is_some_and(|s| s.eq_ignore_ascii_case("mp3"))
            || !std::fs::symlink_metadata(p).is_ok_and(|m| m.is_file())
        {
            return Err(invalid_mp3());
        }
    }
    let mut options = OpenOptions::new();
    options.read(true);
    let input = app
        .fs()
        .open(source, options)
        .map_err(|_| error("invalidFile", "无法读取歌曲，请重新选择文件"))?;
    let len = input.metadata().ok().map(|m| m.len()).filter(|n| *n > 0);
    if len.is_some_and(|n| n > MAX_MP3) {
        return Err(invalid_mp3());
    }
    let root = cache_dir(&app)?;
    check_space(&root, len.unwrap_or(MAX_MP3))?;
    let mut tmp = tempfile::Builder::new()
        .suffix(".mp3")
        .tempfile_in(root)
        .map_err(|_| save_failed())?;
    let (size, id) = stage_mp3(input, &mut tmp, || bound.check().map_err(|_| changed()))?;
    if len.is_some_and(|n| n != u64::from(size)) {
        return Err(invalid_mp3());
    }
    Ok((
        tmp,
        protocol::Song {
            id,
            name: title.chars().take(128).collect(),
            size,
            ..Default::default()
        },
    ))
}

async fn upload(
    app: AppHandle,
    target: DeviceTarget,
    uri: String,
    name: String,
    task: &Task,
) -> Result<Value> {
    // Subscribe before validating the physical link so a reconnect between
    // validation and the first file read cannot be missed.
    let loss = crate::conn::get().ok_or_else(disconnected)?.watch_link_loss();
    let (brand, link) = current(&target.addr, Some(target.connection_generation))?;
    if brand != DevBrand::Xiaomi {
        return Err(unsupported());
    }
    let bound = UploadSession::bind(&link.addr, Some(loss)).map_err(|_| changed())?;
    tokio::select! {
        biased;
        _ = bound.changed() => Err(changed()),
        result = upload_bound(app, target, uri, name, task, bound.clone()) => result,
    }
}

async fn upload_bound(
    app: AppHandle,
    target: DeviceTarget,
    uri: String,
    name: String,
    task: &Task,
    bound: UploadSession,
) -> Result<Value> {
    let staging = bound.clone();
    let (file, song) = tokio::task::spawn_blocking(move || prepare_upload(app, uri, name, staging))
        .await
        .map_err(|_| invalid_mp3())??;
    task.phase("waitingDevice", Some(song.size.into()));
    let session = DeviceToolSession::start(&target, Tool::Music).await?;
    // 旧固件可能不支持容量查询，最终仍由设备的上传准备应答判断。
    match session
        .call("info.storage", json!({"timeoutMs":5000}), 6)
        .await
    {
        Ok(v) => {
            let space: protocol::StorageInfo =
                serde_json::from_value(v).map_err(|_| invalid_response())?;
            if space.total > 0 && space.total.saturating_sub(space.used) < u64::from(song.size) {
                return Err(error("lowStorage", "手表空间不足，请清理后再上传"));
            }
        }
        Err(e) if matches!(e.code.as_str(), "unsupported" | "timeout") => (),
        Err(e) => return Err(e),
    }
    let _pause = pluginsystem::begin_resource_transfer();
    let progress = task.clone();
    session.check()?;
    let result = timeout(
        Duration::from_secs(900),
        corelib::rpc::upload_song_checked(
            json!({"addr":session.target.addr,"path":file.path(),"song":song}),
            Some(Arc::new(move |v| progress.transfer(&v))),
            bound,
        ),
    )
    .await;
    session.check().map_err(|_| changed())?;
    let result = result
        .map_err(|_| timed_out())?
        .map_err(|e| rpc_error(&format!("{e:#}")))?;
    task.phase("verifying", None);
    let uploaded: protocol::Song =
        serde_json::from_value(result["song"].clone()).map_err(|_| invalid_response())?;
    if uploaded.id != song.id || uploaded.size != song.size {
        return Err(invalid_response());
    }
    Ok(
        json!({"song":song_json(uploaded)?,"duplicated":result["duplicated"].as_bool().ok_or_else(invalid_response)?}),
    )
}

#[tauri::command]
pub(crate) async fn device_music_upload(
    window: WebviewWindow,
    app: AppHandle,
    target: DeviceTarget,
    source_uri: String,
    file_name: String,
    task_id: String,
) -> Result<Value> {
    require_main(&window)?;
    let task = Task::begin(window, &target, task_id, "musicUpload")?;
    task.finish(
        upload(app, target, source_uri, file_name, &task).await,
        "completed",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::{Engine, engine::general_purpose::STANDARD};

    #[test]
    fn unresolved_music_writes_explain_how_to_retry_without_exposing_internal_details() {
        for op in ["删歌操作", "传歌操作"] {
            let err = rpc_error(&format!("internal: 上一笔{op}仍在等待手表回执，请稍候或重连手表后再试"));
            assert_eq!(err.code, "busy");
            assert!(err.retryable);
            assert_eq!(err.message, "上一笔操作尚未收到手表回执，请稍候或重连手表后再试");
        }
        assert_eq!(rpc_error("Song remove timed out").code, "timeout");
        assert_eq!(rpc_error("timed out waiting for music upload result").code, "timeout");
    }

    #[test]
    fn staging_stops_reading_on_link_loss() {
        let data = vec![0; 128 * 1024];
        let mut copied = Vec::new();
        let reads = std::cell::Cell::new(0);
        let err = stage_mp3(data.as_slice(), std::io::Cursor::new(&mut copied), || {
            if reads.replace(1) == 0 { Ok(()) } else { Err(changed()) }
        }).unwrap_err();
        assert_eq!(err.code, "deviceChanged");
        assert_eq!(copied.len(), 64 * 1024);
        assert_eq!(rpc_error("device connection changed").code, err.code);
    }

    #[test]
    fn song_ids_round_trip_through_the_real_rpc_codec() {
        let id = "00112233445566778899aabbccddeeff";
        let bytes = decode_id(&id.to_uppercase()).unwrap();
        let song: protocol::Song = serde_json::from_value(json!({
            "id":STANDARD.encode(bytes),"name":"测试","size":12,"artist":"","album":""
        }))
        .unwrap();
        assert_eq!(song_json(song).unwrap()["id"], id);
        for bad in ["", "zz", "aa", "0000111122223333444455556666777x"] {
            assert!(decode_id(bad).is_err());
        }
        let packed = [bytes, [0xff; 16]].concat();
        let ids =
            check_playlist(json!({"code":"NO_ERROR","songIds":STANDARD.encode(packed)})).unwrap();
        assert_eq!(ids, vec![id.to_string(), "ff".repeat(16)]);
    }

    #[test]
    fn playlist_requires_explicit_success_and_complete_ids() {
        for (code, expected) in [
            ("CMD_NOT_SUPPORT", "unsupported"),
            ("EXCEED_LIMIT", "rejected"),
            ("ID_EXIST", "rejected"),
            ("ID_NOT_FOUND", "rejected"),
            ("UNRECOGNIZED", "unknown"),
        ] {
            assert_eq!(
                check_playlist(json!({"code":code,"songIds":""}))
                    .unwrap_err()
                    .code,
                expected
            );
        }
        assert!(
            check_playlist(json!({"code":"NO_ERROR","songIds":""}))
                .unwrap()
                .is_empty()
        );
        for bad in [
            json!({}),
            json!({"songIds":""}),
            json!({"code":"NO_ERROR","songIds":"AA=="}),
            json!({"code":"NO_ERROR","songIds":"!!!"}),
        ] {
            assert!(check_playlist(bad).is_err());
        }
        assert_eq!(playlist_name("  喜欢  ").unwrap(), "喜欢");
        assert!(playlist_name(" ").is_err());
        assert!(playlist_name(&"新".repeat(64)).is_ok());
        assert!(playlist_name(&"新".repeat(65)).is_err());
    }

    #[test]
    fn paging_stops_on_empty_repeated_backwards_or_unbounded_cursors() {
        for (next, empty, more) in [
            (9, false, true),
            (9, true, false),
            (8, false, false),
            (0, false, false),
            (MAX_INDEX, false, false),
            (u32::MAX, false, false),
        ] {
            let list = if empty {
                vec![]
            } else {
                vec![protocol::Song {
                    id: vec![1; 16],
                    ..Default::default()
                }]
            };
            let v = page_json(
                8,
                protocol::song::GetResponse {
                    list,
                    next_index: next,
                },
            )
            .unwrap();
            assert_eq!(v["hasMore"], more);
            assert_eq!(v["nextIndex"].is_null(), !more);
        }
    }

    #[test]
    fn mp3_staging_checks_header_and_hashes_exact_bytes() {
        for bad in [
            &b""[..],
            b"ID3",
            b"not music",
            b"RIFFxxxx",
            b"\xff\xff\xff\xffxxx",
        ] {
            assert!(stage_mp3(bad, std::io::Cursor::new(Vec::new()), || Ok(())).is_err());
        }
        let mut tagged = b"ID3\x04\0\0\0\0\0\x02ab".to_vec();
        assert!(validate_mp3(std::io::Cursor::new(&tagged)).is_err());
        tagged.extend_from_slice(&[0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0, 0, 0]);
        assert!(validate_mp3(std::io::Cursor::new(&tagged)).is_ok());
        let mut data = vec![0xff, 0xfb, 0x90, 0x64];
        data.resize(150_000, 7);
        let mut copied = Vec::new();
        let (size, id) = stage_mp3(data.as_slice(), std::io::Cursor::new(&mut copied), || Ok(())).unwrap();
        assert_eq!(copied, data);
        assert_eq!(size as usize, data.len());
        assert_eq!(id, Md5::digest(&data).to_vec());
    }
}
