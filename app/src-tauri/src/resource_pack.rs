// Corona v1 的只读校验。服务端预检、审核和手机安装共用，不把压缩包解到磁盘。
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    io::{Cursor, Read},
};
use zip::{CompressionMethod, ZipArchive};

pub const MAX_ARCHIVE: usize = 35 * 1024 * 1024;
const MAX_EXPANDED: u64 = 64 * 1024 * 1024;
const MAX_MANIFEST: u64 = 64 * 1024;
const MAX_ENTRIES: usize = 16384;
const MAX_RULES: usize = 256;
const MANIFESTS: [&str; 2] = ["corona.json", "canora.json"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackMeta {
    pub theme_id: String,
    pub name: String,
    pub version: String,
    pub version_code: Option<u64>,
    pub author: String,
    pub targets: Vec<String>,
    pub rules: usize,
    pub expanded_bytes: u64,
    pub materials_sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: String,
    format_version: u32,
    theme_id: String,
    name: String,
    #[serde(default)]
    version: String,
    version_code: Option<u64>,
    #[serde(default)]
    author: String,
    #[serde(default)]
    targets: Vec<String>,
    mappings: Vec<Mapping>,
    #[serde(default)]
    quickapp_icons: Vec<Icon>,
    calendar: Option<serde_json::Value>,
    backgrounds: Option<serde_json::Value>,
    launcher_background: Option<serde_json::Value>,
}

#[derive(Deserialize)]
struct Mapping {
    source: String,
    destination: String,
}

#[derive(Deserialize)]
struct Icon {
    package: String,
    destination: String,
}

fn relative(path: &str) -> bool {
    !path.contains(['\\', ':'])
        && !path.chars().any(char::is_control)
        && path.split('/').all(|part| !matches!(part, "" | "." | ".."))
}

fn validate_visuals(m: &Manifest, files: &BTreeMap<String, [u8; 32]>) -> Result<(), String> {
    use serde_json::Value;
    let check_background = |value: &Value| -> Result<(), String> {
        let path = match value {
            Value::String(s) if matches!(s.as_str(), "system" | "blur") => return Ok(()),
            Value::String(s) => s.as_str(),
            Value::Object(fields) => match value["mode"].as_str() {
                Some("system" | "blur") if fields.len() == 1 => return Ok(()),
                Some("image") if fields.len() == 2 => {
                    value["image"].as_str().ok_or("背景缺少图片路径")?
                }
                _ => return Err("资源包背景模式或配置无效".into()),
            },
            _ => return Err("资源包背景配置无效".into()),
        };
        if !relative(path) {
            return Err("资源包背景路径非法或越界".into());
        }
        if !files.contains_key(path) {
            return Err("资源包缺少背景图片素材".into());
        }
        Ok(())
    };
    if let Some(value) = &m.backgrounds {
        for (key, config) in value.as_object().ok_or("资源包背景配置无效")? {
            if !matches!(
                key.as_str(),
                "launcher" | "controlCenter" | "notifications" | "widgets"
            ) {
                return Err("资源包包含未知的背景区域".into());
            }
            check_background(config)?;
        }
    }
    if let Some(value) = &m.launcher_background {
        check_background(value)?;
    }
    if let Some(value) = &m.calendar {
        for (key, item) in value.as_object().ok_or("日历配置无效")? {
            let count = match key.as_str() {
                "day" => 31,
                "month" => 12,
                "weekday" => 7,
                _ => return Err("日历配置项无效".into()),
            };
            let image = match item["type"].as_str() {
                Some("image") => true,
                Some("text") => false,
                Some("none") if item.as_object().is_some_and(|v| v.len() == 1) => continue,
                _ => return Err("日历样式无效".into()),
            };
            let list = match item.get("context") {
                Some(v) => v.as_array().ok_or("日历素材列表无效")?.as_slice(),
                None => &[],
            };
            if (image || !list.is_empty()) && list.len() != count {
                return Err("日历素材数量与日期项不匹配".into());
            }
            for entry in list {
                let s = entry.as_str().ok_or("日历内容无效")?;
                if image && !relative(s) {
                    return Err("资源包日历素材路径非法或越界".into());
                }
                if s.len() > 255
                    || s.chars().any(char::is_control)
                    || (image && !s.ends_with(".bin"))
                {
                    return Err("日历内容或素材格式无效".into());
                }
                if image && !files.contains_key(s) {
                    return Err("资源包日历素材缺失".into());
                }
            }
        }
    }
    Ok(())
}

fn validate_manifest(m: &Manifest, files: &BTreeMap<String, [u8; 32]>) -> Result<usize, String> {
    if m.format != "canopus-resource-pack" || m.format_version != 1 {
        return Err("不支持此资源包格式，请使用 Corona 版本 1 清单".into());
    }
    // 本地按手环协议读取历史编号。新上架作品另按发布规范限制长度。
    if !(1..=64).contains(&m.theme_id.len())
        || !m
            .theme_id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_')
    {
        return Err("资源包主题编号无效".into());
    }
    if m.name.trim().is_empty()
        || m.name.len() > 128
        || m.version.len() > 64
        || m.author.len() > 128
        || m.version_code.is_some_and(|n| n > 9_007_199_254_740_991)
        || [&m.name, &m.version, &m.author]
            .iter()
            .any(|s| s.chars().any(char::is_control))
        || m.targets.len() > 16
        || m.targets
            .iter()
            .any(|s| s.trim().is_empty() || s.len() > 128 || s.chars().any(char::is_control))
    {
        return Err("请检查资源包名称、作者、版本和适配信息".into());
    }
    let rules = m.mappings.len() + m.quickapp_icons.len();
    if rules > MAX_RULES {
        return Err("资源包的替换规则和快应用图标合计不能超过 256 条".into());
    }
    validate_visuals(m, files)?;
    if rules == 0
        && m.launcher_background.is_none()
        && ![m.calendar.as_ref(), m.backgrounds.as_ref()]
            .iter()
            .any(|v| v.is_some_and(|v| v.as_object().is_some_and(|obj| !obj.is_empty())))
    {
        return Err("资源包没有可用的替换规则或主题配置".into());
    }
    let max_path =
        255 - "/data/canopus/m.corona/themes/".len() - m.theme_id.len() - "/4294967295/".len();
    if files.keys().any(|path| path.len() > max_path) {
        return Err("资源包内的素材路径太长，手环无法保存".into());
    }
    let mut sources = BTreeSet::new();
    for (source, dest) in m
        .mappings
        .iter()
        .map(|r| (r.source.clone(), r.destination.as_str()))
        .chain(m.quickapp_icons.iter().map(|r| {
            (
                format!("@quickapp-icon/{}", r.package),
                r.destination.as_str(),
            )
        }))
    {
        let src = if source.starts_with("S:/system/image/") {
            &source[2..]
        } else {
            &source
        };
        let dest_dir = dest.ends_with('/');
        let dest_path = dest.strip_suffix('/').unwrap_or(dest);
        let valid_source = if let Some(package) = src.strip_prefix("@quickapp-icon/") {
            !package.is_empty()
                && package
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
                && dest.ends_with(".bin")
        } else {
            src.starts_with('/')
                && (src == "/" || relative(src[1..].strip_suffix('/').unwrap_or(&src[1..])))
                && src.ends_with('/') == dest_dir
        };
        if !valid_source || src.len() > 255 || !relative(dest_path) {
            return Err("资源包替换路径非法或越界，请检查来源和目标".into());
        }
        if !sources.insert(src.to_owned()) {
            return Err("资源包替换来源路径重复".into());
        }
        let exists = if dest_dir {
            files
                .range(dest.to_owned()..)
                .next()
                .is_some_and(|(p, _)| p.starts_with(dest))
        } else {
            files.contains_key(dest)
        };
        if !exists {
            return Err("资源包替换规则引用了缺失的素材".into());
        }
    }
    Ok(rules)
}

pub fn inspect(bytes: &[u8]) -> Result<PackMeta, String> {
    if bytes.is_empty() {
        return Err("资源包文件为空".into());
    }
    if bytes.len() > MAX_ARCHIVE {
        return Err("资源包文件不能超过 35 MiB".into());
    }
    if !bytes.starts_with(b"PK\x03\x04") {
        return Err("资源包压缩文件损坏或格式错误".into());
    }
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| "资源包损坏，无法读取")?;
    if zip.len() > MAX_ENTRIES {
        return Err("资源包文件数量过多".into());
    }
    let mut manifest = None;
    let mut files = BTreeMap::new();
    let mut paths = BTreeSet::new();
    let mut directories = BTreeSet::new();
    let mut total = 0u64;
    for i in 0..zip.len() {
        let mut item = zip
            .by_index(i)
            .map_err(|_| "资源包内存在加密或无法读取的文件")?;
        let path = std::str::from_utf8(item.name_raw()).map_err(|_| "素材路径须使用 UTF-8")?;
        let is_dir = item.is_dir();
        let path = path.strip_suffix('/').unwrap_or(path).to_owned();
        if !relative(&path) || item.name().as_bytes() != item.name_raw() {
            return Err("资源包素材路径非法或越界".into());
        }
        if path.len() > 255 {
            return Err("资源包素材路径过长".into());
        }
        if !paths.insert(path.clone()) || (!is_dir && directories.contains(&path)) {
            return Err("资源包路径重复或文件与目录同名".into());
        }
        let root = path.split('/').next().unwrap_or("");
        if root == "mappings.tsv" || (MANIFESTS.contains(&root) && (is_dir || path.contains('/'))) {
            return Err("资源包路径与保留文件或目录冲突".into());
        }
        if item.unix_mode().is_some_and(|m| {
            let kind = m & 0o170000;
            kind != 0 && kind != if is_dir { 0o040000 } else { 0o100000 }
        }) || !matches!(
            item.compression(),
            CompressionMethod::Stored | CompressionMethod::Deflated
        ) {
            return Err("资源包包含不支持的压缩方式、链接或特殊文件".into());
        }
        for (index, _) in path.match_indices('/') {
            let parent = &path[..index];
            if files.contains_key(parent) {
                return Err("资源包文件与目录同名".into());
            }
            directories.insert(parent.to_owned());
        }
        if is_dir {
            if item.size() != 0 {
                return Err("资源包目录不能包含文件数据".into());
            }
            continue;
        }
        let size = item.size();
        if size > MAX_EXPANDED - total {
            return Err("资源包解压后的总大小不能超过 64 MiB".into());
        }
        total += size;
        let mut bounded = (&mut item).take(size + 1);
        if MANIFESTS.contains(&path.as_str()) {
            if manifest.is_some() {
                return Err("资源包清单重复，根目录只能保留一份清单".into());
            }
            if size == 0 {
                return Err("资源包清单为空".into());
            }
            if size > MAX_MANIFEST {
                return Err("资源包清单不能超过 64 KiB".into());
            }
            let mut buf = Vec::new();
            bounded
                .read_to_end(&mut buf)
                .map_err(|_| "无法读取资源包清单")?;
            if buf.len() as u64 != size {
                return Err("清单大小与实际内容不一致".into());
            }
            manifest = Some(
                serde_json::from_slice::<Manifest>(&buf)
                    .map_err(|_| "资源包清单格式错误，请核对主题编号、名称和替换规则")?,
            );
        } else {
            let mut digest = Sha256::new();
            let n =
                std::io::copy(&mut bounded, &mut digest).map_err(|_| "资源包素材损坏或校验失败")?;
            if n != size {
                return Err("资源包素材损坏，大小与实际内容不一致".into());
            }
            if n == 0 {
                return Err("资源包素材文件为空".into());
            }
            files.insert(path, digest.finalize().into());
        }
    }
    let manifest = manifest.ok_or("资源包根目录缺少 corona.json 清单")?;
    let rules = validate_manifest(&manifest, &files)?;
    // 忽略清单、文件名、压缩方式、重复副本和 ZIP 排序，试用与正式不能只换编号。
    let mut hash = Sha256::new();
    for digest in files.values().collect::<BTreeSet<_>>() {
        hash.update(digest);
    }
    if files.is_empty() {
        hash.update(
            serde_json::json!([
                manifest.calendar,
                manifest.backgrounds,
                manifest.launcher_background
            ])
            .to_string(),
        );
    }
    Ok(PackMeta {
        theme_id: manifest.theme_id,
        name: manifest.name,
        version: manifest.version,
        version_code: manifest.version_code,
        author: manifest.author,
        targets: manifest.targets,
        rules,
        expanded_bytes: total,
        materials_sha256: format!("{:x}", hash.finalize()),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{Value, json};
    use std::io::Write;

    fn manifest() -> Value {
        json!({"format":"canopus-resource-pack", "formatVersion":1, "themeId":"a_1",
            "name":"图标", "version":"1.2", "versionCode":12, "author":"A",
            "targets":["xiaomi-band-11-4.100.177"],
            "mappings":[{"source":"/resource/ui/","destination":"icons/"}]})
    }

    fn archive(m: &Value, manifest_name: &str, extras: &[(&str, &[u8])]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let options = zip::write::FileOptions::default();
        zip.start_file(manifest_name, options).unwrap();
        zip.write_all(m.to_string().as_bytes()).unwrap();
        for (name, bytes) in extras {
            zip.start_file(*name, options).unwrap();
            zip.write_all(bytes).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    fn sample(m: &Value) -> Vec<u8> {
        archive(m, "corona.json", &[("icons/a.bin", b"abc")])
    }

    #[test]
    fn reads_live_and_legacy_metadata_without_changing_theme_id() {
        let a = inspect(&sample(&manifest())).unwrap();
        assert_eq!(a.theme_id, "a_1");
        assert_eq!(a.name, "图标");
        assert_eq!(a.version_code, Some(12));
        assert_eq!(a.targets, vec!["xiaomi-band-11-4.100.177"]);
        let mut m = manifest();
        m["themeId"] = json!("legacy-theme-id");
        let b = inspect(&archive(&m, "canora.json", &[("icons/b.bin", b"abc")])).unwrap();
        assert_eq!(b.theme_id, "legacy-theme-id");
        assert_eq!(a.materials_sha256, b.materials_sha256);
        assert_ne!(
            a.materials_sha256,
            inspect(&archive(&m, "corona.json", &[("icons/b.bin", b"xyz")]))
                .unwrap()
                .materials_sha256
        );
    }

    #[test]
    fn local_errors_distinguish_damage_unsafe_paths_conflicts_and_missing_materials() {
        for (path, reason) in [
            ("../x", "越界"),
            ("icons/a.bin", "重复"),
            ("mappings.tsv", "保留"),
            ("corona.json/x", "保留"),
        ] {
            let bytes = archive(
                &manifest(),
                "corona.json",
                &[("icons/a.bin", b"x"), (path, b"x")],
            );
            let error = inspect(&bytes).unwrap_err();
            assert!(error.contains(reason) && !error.contains(path), "{error}");
        }
        assert!(inspect(b"").unwrap_err().contains("为空"));
        assert!(inspect(b"broken").unwrap_err().contains("损坏"));
        assert!(
            inspect(&archive(&manifest(), "other", &[]))
                .unwrap_err()
                .contains("缺少")
        );
        assert!(
            inspect(&sample(&json!({})))
                .unwrap_err()
                .contains("格式错误")
        );
        assert!(
            inspect(&archive(&manifest(), "corona.json", &[]))
                .unwrap_err()
                .contains("缺失")
        );
    }

    #[test]
    fn rejects_duplicate_manifests_unsafe_paths_and_unreadable_materials() {
        for path in [
            "canora.json",
            "corona.json",
            "../a.bin",
            "icons/./bad",
            "icons\\file",
            "/root",
            "icons/a.bin",
            "icons",
            "mappings.tsv",
        ] {
            assert!(
                inspect(&archive(
                    &manifest(),
                    "corona.json",
                    &[("icons/a.bin", b"abc"), (path, b"x")]
                ))
                .is_err(),
                "{path}"
            );
        }
        assert!(
            inspect(&archive(
                &manifest(),
                "corona.json",
                &[("icons/a.bin", b"")]
            ))
            .is_err()
        );
        assert!(
            inspect(&archive(
                &manifest(),
                "folder/corona.json",
                &[("icons/a.bin", b"x")]
            ))
            .is_err()
        );
        assert!(inspect(&archive(&manifest(), "corona.json", &[("app/a.bin", b"x")])).is_err());
        let mut bad = sample(&manifest());
        bad.truncate(bad.len() - 32);
        assert!(inspect(&bad).is_err());
    }

    #[test]
    fn rule_limit_counts_quickapp_icons_and_checks_destinations() {
        let mut m = manifest();
        m["mappings"] = Value::Array(
            (0..255)
                .map(|i| json!({"source":format!("/app/{i}"),"destination":"icons/a.bin"}))
                .collect(),
        );
        m["quickappIcons"] = json!([{"package":"com.test","destination":"icons/a.bin"}]);
        assert_eq!(inspect(&sample(&m)).unwrap().rules, 256);
        m["quickappIcons"]
            .as_array_mut()
            .unwrap()
            .push(json!({"package":"com.second","destination":"icons/a.bin"}));
        assert!(inspect(&sample(&m)).unwrap_err().contains("256"));
        for dest in ["../a.bin", "icons/absent.bin", "icons/", "corona.json"] {
            m["quickappIcons"] = json!([{"package":"com.test","destination":dest}]);
            assert!(inspect(&sample(&m)).is_err(), "{dest}");
        }
    }

    #[test]
    fn verifies_background_and_calendar_references_including_legacy_settings() {
        let mut m = manifest();
        m["mappings"] = json!([]);
        m["launcherBackground"] = json!("icons/a.bin");
        assert!(inspect(&sample(&m)).is_ok());
        m["backgrounds"] = json!({"widgets":{"mode":"image","image":"outside.bin"}});
        assert!(inspect(&sample(&m)).is_err());
        m["backgrounds"] = json!({"widgets":"blur"});
        m["calendar"] = json!({"weekday":{"type":"image","context":["icons/a.bin"]}});
        assert!(inspect(&sample(&m)).is_err());
        m["calendar"]["weekday"]["context"] = json!(vec!["icons/a.bin"; 7]);
        assert!(inspect(&sample(&m)).is_ok());
        m["calendar"]["weekday"]["context"][0] = json!("../bad.bin");
        assert!(inspect(&sample(&m)).is_err());
    }

    #[test]
    fn rejects_invalid_manifest_and_declared_size_overflow() {
        for (field, value) in [
            ("name", json!("")),
            ("formatVersion", json!(2)),
            ("themeId", json!("../bad")),
            ("targets", json!([""])),
        ] {
            let mut m = manifest();
            m[field] = value;
            assert!(inspect(&sample(&m)).is_err(), "{field}");
        }
        let mut bytes = sample(&manifest());
        let offset = bytes
            .windows(4)
            .rposition(|sig| sig == b"PK\x01\x02")
            .unwrap();
        bytes[offset + 24..offset + 28].copy_from_slice(&(MAX_EXPANDED as u32).to_le_bytes());
        assert!(inspect(&bytes).unwrap_err().contains("64 MiB"));
    }
}
