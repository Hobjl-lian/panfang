use super::*;
use crate::bridge::FirmwareTarget;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrialFile {
    pub id: String,
    pub sha: String,
    pub package_kind: String,
    pub device_firmware: Option<String>,
    pub vendor: String,
    pub w: Option<u32>,
    pub h: Option<u32>,
    pub updated_at: i64,
    pub version: String,
    #[serde(default)]
    pub latest_sha: String,
    #[serde(default)]
    pub module_id: String,
    #[serde(default)]
    watchface_id: String,
    #[serde(default)]
    app_package: String,
}

impl TrialFile {
    pub(crate) fn record(&self, product: &str, variant: &str) -> MarketInstall {
        MarketInstall {
            product_id: product.into(),
            variant_id: variant.into(),
            file_id: self.id.clone(),
            sha: self.sha.clone(),
            latest_sha: self.latest_sha.clone(),
            channel: "trial".into(),
            module_id: self.module_id.clone(),
            updated_at: self.updated_at,
            version: self.version.clone(),
            ..Default::default()
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct TrialCheck {
    pub manifest_sha: String,
    pub has_update: bool,
}

// 集市摘要没有逐包信息。清单指纹变化可能只是删包，只有逐包核对后才能提示更新。
pub(super) fn summary_status(summary: &Value, records: &[MarketInstall]) -> (bool, bool) {
    let latest = summary["latestSha"].as_str().unwrap_or_default();
    let mut needs_check = false;
    for rec in records
        .iter()
        .filter(|r| r.channel == "trial" && summary["trialVariantId"] == r.variant_id)
    {
        if !latest.is_empty() && latest == rec.latest_sha {
            continue;
        }
        match &rec.trial_check {
            Some(check) if !latest.is_empty() && check.manifest_sha == latest => {
                if check.has_update {
                    return (true, false);
                }
            }
            _ => needs_check = true,
        }
    }
    (false, needs_check)
}

fn matches_file(r: &MarketInstall, file: &Value) -> bool {
    (!r.file_id.is_empty() && file["id"] == r.file_id)
        || (!r.watchface_id.is_empty() && file["watchfaceId"] == r.watchface_id)
        || (!r.app_package.is_empty() && file["appPackage"] == r.app_package)
        || (!r.module_id.is_empty() && file["moduleId"] == r.module_id)
        || (!r.theme_id.is_empty() && file["packageKind"] == "resource_pack" && file["appPackage"] == r.theme_id)
}

fn annotate_trial(manifest: &mut Value, records: &[MarketInstall]) -> Result<(), String> {
    let variant = manifest["trialVariantId"]
        .as_str()
        .ok_or("试用规格无效")?
        .to_owned();
    let files = manifest["files"]
        .as_array_mut()
        .filter(|f| !f.is_empty() && f.len() <= 12)
        .ok_or("暂无可用的试用包")?;
    // 与服务端清单指纹一致。换版只改其中一个包时，其余内容没变的包也属于新清单。
    let hashes = files
        .iter()
        .filter_map(|f| f["sha"].as_str())
        .collect::<String>();
    let latest = sha256_hex(hashes.as_bytes());
    for f in files {
        let rec = records
            .iter()
            .rev()
            .find(|r| r.channel == "trial" && r.variant_id == variant && matches_file(r, f));
        f["installed"] = json!(rec.is_some());
        f["hasUpdate"] = json!(rec.is_some_and(|r| f["sha"] != r.sha));
    }
    manifest["latestSha"] = json!(latest);
    Ok(())
}

fn sync_trial_checks(manifest: &Value, records: &mut [MarketInstall], device: &str) {
    let Some(files) = manifest["files"].as_array() else {
        return;
    };
    for r in records.iter_mut().filter(|r| {
        r.current
            && r.device == device
            && r.channel == "trial"
            && manifest["trialVariantId"] == r.variant_id
    }) {
        let latest = manifest["latestSha"].as_str().unwrap_or_default();
        let file = files.iter().find(|f| matches_file(r, f));
        if file.is_some_and(|f| f["sha"] == r.sha) {
            r.latest_sha = latest.to_owned();
            r.updated_at = manifest["updatedAt"].as_i64().unwrap_or_default();
            r.trial_check = None;
        } else {
            // 无对应包时保留原始安装信息。以后换清单（包括重新上架）会重新核对。
            r.trial_check = Some(TrialCheck {
                manifest_sha: latest.to_owned(),
                has_update: file.is_some(),
            });
        }
    }
}

#[tauri::command]
pub async fn market_trial_manifest(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    trial_variant_id: Option<String>,
    device_code: Option<String>,
    device_firmware: Option<String>,
    w: Option<u32>,
    h: Option<u32>,
    model: Option<String>,
    vendor: Option<String>,
) -> Result<Value, String> {
    let base = paid::service_base(&state)?;
    let mut url = reqwest::Url::parse(&format!(
        "{}/v1/market/trial/manifest",
        base.trim_end_matches('/')
    ))
    .map_err(|_| "服务地址无效")?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("product_id", &product_id)
            .append_pair("app", &app.package_info().version.to_string());
        for (key, value) in [
            ("trial_variant_id", trial_variant_id),
            ("device_code", device_code),
            ("device_firmware", device_firmware),
            ("model", model),
            ("vendor", vendor),
            ("w", w.map(|v| v.to_string())),
            ("h", h.map(|v| v.to_string())),
        ] {
            if let Some(value) = value.filter(|s| !s.is_empty()) {
                q.append_pair(key, &value);
            }
        }
    }
    let mut data = paid::get_json_url(url.as_str(), None, "试用版加载失败")
        .await
        .map_err(|e| e.to_string())?;
    let records = current_installs(&state, &addr);
    annotate_trial(&mut data, &records)?;
    if records.iter().any(|r| {
        r.channel == "trial"
            && data["trialVariantId"] == r.variant_id
            && data["latestSha"] != r.latest_sha
            && !r
                .trial_check
                .as_ref()
                .is_some_and(|c| data["latestSha"] == c.manifest_sha)
    }) {
        update_installs(&market_dir(&state), |all| {
            sync_trial_checks(&data, all, &device_key(&addr))
        });
    }
    Ok(data)
}

pub(crate) async fn download_trial(
    state: &AppState,
    variant: &str,
    file: &TrialFile,
    model: Option<&str>,
    device_name: Option<&str>,
    code: &str,
    target: Option<&FirmwareTarget>,
    progress: impl FnMut(u64, u64),
) -> Result<(Vec<u8>, RuntimeMinRequirement), String> {
    let base = paid::service_base(state)?;
    let (secret, fp, public) = paid::device_identity(state).map_err(|e| e.to_string())?;
    fetch_decrypt(
        &base,
        &secret,
        &fp,
        &public,
        device_name.unwrap_or("盘坊 App"),
        model,
        target,
        Some(code),
        variant,
        Some(file),
        None,
        progress,
    )
    .await
    .map(|(bytes, _, minimum)| (bytes, minimum))
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn market_trial_install(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    addr: String,
    product_id: String,
    trial_variant_id: String,
    file: TrialFile,
    device_code: Option<String>,
    device_name: Option<String>,
    device_model: Option<String>,
    firmware_target: Option<FirmwareTarget>,
) -> Result<Option<String>, String> {
    static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = INSTALL
        .try_lock()
        .map_err(|_| "正在安装试用版，请稍后重试")?;
    let supervisor = crate::conn::get().ok_or("请先连接设备")?;
    let generation = supervisor.install_generation(&addr).ok_or("请先连接设备")?;
    let vivo = crate::vivo::is_vivo(&addr).await;
    if file.vendor != if vivo { "vivo" } else { "xiaomi" } {
        return Err("设备品牌已变化，请刷新后再试".into());
    }
    let is_app = file.package_kind == "quickapp";
    let native = file.package_kind == "native_bin";
    if (!native && !is_app && file.package_kind != "watchface")
        || native != firmware_target.is_some()
        || (native && vivo)
    {
        return Err("试用包不适配当前设备".into());
    }
    if let Some(target) = &firmware_target {
        target.verify(&addr).await?;
        crate::bridge::check_native_battery_ready(&addr).await?;
    }
    paid::emit_progress(&app, "download", "正在下载试用版…", Some(0), None);
    let mut last = std::time::Instant::now();
    let (bytes, _) = download_trial(
        &state,
        &trial_variant_id,
        &file,
        device_model.as_deref(),
        device_name.as_deref(),
        device_code.as_deref().unwrap_or_default(),
        firmware_target.as_ref(),
        |sent, total| {
            if last.elapsed().as_millis() >= 120 || sent == total {
                last = std::time::Instant::now();
                paid::emit_progress(&app, "download", "正在下载试用版…", Some(sent), Some(total));
            }
        },
    )
    .await?;
    if supervisor.install_generation(&addr) != Some(generation) {
        return Err("设备已切换，请重新安装".into());
    }
    let mut rec = file.record(&product_id, &trial_variant_id);
    if is_app {
        rec.app_package = if vivo {
            crate::vivo::inspect_quick_app(&bytes)
                .map_err(|_| "快应用格式有误")?
                .package
        } else {
            crate::bridge::rpk_package_name(&bytes).ok_or("无法识别快应用")?
        };
        if !file.app_package.is_empty() && file.app_package != rec.app_package {
            return Err("快应用包名不匹配".into());
        }
    } else {
        rec.watchface_id = if vivo {
            crate::vivo::inspect_dial(&bytes)
                .map_err(|_| "无法识别 vivo 表盘")?
                .0
                .to_string()
        } else {
            if crate::watchface_bin::is_native_app_bin(&bytes) && !native {
                return Err("原生应用需要核对固件".into());
            }
            crate::watchface_bin::parse_header(&bytes)
                .map_err(|_| "表盘格式有误")?
                .watchface_id
        };
        if !file.watchface_id.is_empty() && file.watchface_id != rec.watchface_id {
            return Err("表盘编号不匹配".into());
        }
    }
    paid::emit_progress(&app, "transfer", "正在传输试用版…", None, None);
    let id = crate::bridge::install_trial_bytes(
        &app,
        &addr,
        bytes,
        if is_app || vivo { "rpk" } else { "bin" },
        firmware_target.as_ref(),
        generation,
    )
    .await?;
    if !is_app && let Some(id) = &id {
        rec.watchface_id = id.clone();
    }
    installed(&state, &addr, rec);
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removed_sibling_does_not_prompt_after_reinstall_and_can_return() {
        let dir = std::env::temp_dir().join(format!("trial-removed-{}", uuid::Uuid::new_v4()));
        let record = |id: &str, latest: &str| MarketInstall {
            device: "a".into(),
            variant_id: "v".into(),
            channel: "trial".into(),
            file_id: id.into(),
            watchface_id: id.into(),
            sha: id.into(),
            latest_sha: latest.into(),
            ..Default::default()
        };
        record_install(&dir, record("A", "old"));
        record_install(&dir, record("B", "old"));
        let mut manifest = json!({"trialVariantId":"v","files":[
            {"id":"new-A","watchfaceId":"A","sha":"A"}
        ]});
        annotate_trial(&mut manifest, &load_installs(&dir)).unwrap();
        assert_eq!(manifest["files"][0]["hasUpdate"], false);
        let latest = manifest["latestSha"].as_str().unwrap();
        let mut list =
            json!({"faces":[{"trialSummary":{"trialVariantId":"v","latestSha":latest}}]});
        annotate_installs(&mut list, &load_installs(&dir));
        assert_eq!(list["faces"][0]["trialUpdate"], false);
        assert_eq!(list["faces"][0]["trialNeedsCheck"], true);
        assert!(update_installs(&dir, |all| sync_trial_checks(
            &manifest, all, "a"
        )));
        let mut reinstall = record("A", latest);
        reinstall.file_id = "new-A".into();
        record_install(&dir, reinstall);
        let mut records: Vec<_> = load_installs(&dir)
            .into_iter()
            .filter(|r| r.current)
            .collect();
        annotate_installs(&mut list, &records);
        assert_eq!(list["faces"][0]["trialUpdate"], false);
        assert_eq!(list["faces"][0]["trialNeedsCheck"], false);
        let removed = records.iter().find(|r| r.file_id == "B").unwrap();
        assert_eq!(removed.latest_sha, "old");
        assert_eq!(removed.sha, "B");

        manifest["files"]
            .as_array_mut()
            .unwrap()
            .push(json!({"id":"new-B","watchfaceId":"B","sha":"B2"}));
        annotate_trial(&mut manifest, &records).unwrap();
        assert_eq!(manifest["files"][1]["hasUpdate"], true);
        assert_eq!(summary_status(&manifest, &records), (false, true));
        sync_trial_checks(&manifest, &mut records, "a");
        assert_eq!(summary_status(&manifest, &records), (true, false));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn changed_package_stays_pending_while_unchanged_sibling_is_current() {
        let mut records = ["one", "two"].map(|sha| MarketInstall {
            device: "a".into(),
            file_id: sha.into(),
            variant_id: "v".into(),
            channel: "trial".into(),
            current: true,
            sha: sha.into(),
            latest_sha: "old".into(),
            ..Default::default()
        });
        sync_trial_checks(
            &json!({"trialVariantId":"v","latestSha":"new","files":[{"id":"one","sha":"one"},{"id":"two","sha":"changed"}]}),
            &mut records,
            "a",
        );
        assert_eq!(records[0].latest_sha, "new");
        assert_eq!(records[1].latest_sha, "old");
        assert_eq!(
            summary_status(&json!({"trialVariantId":"v","latestSha":"new"}), &records),
            (true, false)
        );
    }

    #[test]
    fn update_follows_identity_across_reuploads_only_on_current_channel() {
        let mut manifest = json!({"trialVariantId":"tv", "files":[
            {"id":"new","watchfaceId":"123","sha":"b"},
            {"id":"app","appPackage":"p","sha":"x"},
            {"id":"other","watchfaceId":"456","sha":"a"}
        ]});
        let records = [
            MarketInstall {
                channel: "trial".into(),
                variant_id: "tv".into(),
                file_id: "old".into(),
                watchface_id: "123".into(),
                sha: "a".into(),
                ..Default::default()
            },
            MarketInstall {
                channel: "trial".into(),
                variant_id: "tv".into(),
                app_package: "p".into(),
                sha: "x".into(),
                ..Default::default()
            },
            MarketInstall {
                channel: "formal".into(),
                variant_id: "tv".into(),
                watchface_id: "456".into(),
                ..Default::default()
            },
        ];
        annotate_trial(&mut manifest, &records).unwrap();
        assert_eq!(manifest["files"][0]["hasUpdate"], true);
        assert_eq!(manifest["files"][1]["installed"], true);
        assert_eq!(manifest["files"][1]["hasUpdate"], false);
        assert_eq!(manifest["files"][2]["installed"], false);
    }
}
