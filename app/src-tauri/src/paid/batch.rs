//! One in-memory watchface selection. A retry never infers completion from an old install.
use super::{sha256_hex, Mutex, Value};
use std::collections::HashSet;
use std::sync::atomic::{AtomicU64, Ordering};

pub(super) const CHANGED: &str = "paid_selection_changed: 安装清单已变化，请重新选择表盘";
pub(super) const TARGET_CHANGED: &str = "paid_selection_target_changed: 设备或账号已变化，请重新选择表盘";

static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static PENDING: Mutex<Option<Batch>> = Mutex::new(None);

pub(super) struct Preview {
    target: String,
    manifest: String,
}

impl Preview {
    pub fn new(addr: &str, account: &str, product: &str, variant: &str, version: &str, files: &[Value]) -> Result<Self, String> {
        let mut ids = HashSet::new();
        let mut packages = Vec::with_capacity(files.len());
        for file in files {
            let id = file["file_id"].as_str().filter(|id| !id.trim().is_empty()).ok_or(CHANGED)?;
            let sha = file["sha256_plain"].as_str().filter(|sha| !sha.is_empty()).ok_or(CHANGED)?;
            if !ids.insert(id) {
                return Err(CHANGED.into());
            }
            packages.push((id, sha, &file["version"]));
        }
        let target = (addr, sha256_hex(account.as_bytes()), product, variant);
        Ok(Self {
            target: sha256_hex(&serde_json::to_vec(&target).map_err(|_| TARGET_CHANGED)?),
            manifest: sha256_hex(&serde_json::to_vec(&(version, packages)).map_err(|_| CHANGED)?),
        })
    }

    pub fn register(self) -> u64 {
        let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        *PENDING.lock() = Some(Batch { id, preview: self, selected: None, wearable: None, confirmed: Vec::new() });
        id
    }
}

struct Batch {
    id: u64,
    preview: Preview,
    selected: Option<Vec<String>>,
    wearable: Option<String>,
    // The device may confirm success without returning a dial ID.
    confirmed: Vec<Option<String>>,
}

impl Batch {
    fn select(&mut self, preview: Preview, files: &[Value], ids: &[String]) -> Result<Vec<Value>, String> {
        if self.preview.target != preview.target {
            return Err(TARGET_CHANGED.into());
        }
        if self.preview.manifest != preview.manifest || ids.is_empty()
            || self.selected.as_deref().is_some_and(|previous| previous != ids) {
            return Err(CHANGED.into());
        }
        let wanted: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let selected: Vec<_> = files.iter()
            .filter(|file| file["file_id"].as_str().is_some_and(|id| wanted.contains(id)))
            .cloned().collect();
        if selected.len() != ids.len() {
            return Err(CHANGED.into());
        }
        self.selected = Some(ids.to_vec());
        Ok(selected)
    }

    fn resume(&mut self, digest: &str) -> Result<Vec<Option<String>>, String> {
        if self.wearable.get_or_insert_with(|| digest.to_owned()).as_str() != digest {
            return Err(TARGET_CHANGED.into());
        }
        Ok(self.confirmed.clone())
    }
}

fn with_batch<T>(id: u64, f: impl FnOnce(&mut Batch) -> Result<T, String>) -> Result<T, String> {
    let mut pending = PENDING.lock();
    f(pending.as_mut().filter(|b| b.id == id).ok_or(CHANGED)?)
}

pub(super) fn select(id: u64, preview: Preview, files: &[Value], ids: &[String]) -> Result<Vec<Value>, String> {
    with_batch(id, |b| b.select(preview, files, ids))
}

pub(super) fn resume(id: u64, digest: &str) -> Result<Vec<Option<String>>, String> {
    with_batch(id, |b| b.resume(digest))
}

pub(super) fn confirm(id: u64, dial: Option<String>) -> Result<(), String> {
    with_batch(id, |b| {
        b.confirmed.push(dial);
        Ok(())
    })
}

pub(super) fn discard(id: u64) {
    let mut pending = PENDING.lock();
    if pending.as_ref().is_some_and(|b| b.id == id) {
        *pending = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn preview(files: &[Value]) -> Preview {
        Preview::new("watch", "buyer", "product", "variant", "1", files).unwrap()
    }

    #[test]
    fn paid_batch_rejects_partial_matches_replacements_and_stale_retries() {
        let files = vec![
            json!({"file_id":"a","sha256_plain":"a1"}),
            json!({"file_id":"b","sha256_plain":"b1"}),
        ];
        let ids = vec!["a".to_owned(), "b".to_owned()];
        let id = preview(&files).register();
        for invalid in [vec![], vec!["a".into(), "c".into()], vec!["a".into(), "a".into()]] {
            assert_eq!(select(id, preview(&files), &files, &invalid).unwrap_err(), CHANGED);
        }
        assert_eq!(select(id, preview(&files), &files, &ids).unwrap(), files);
        assert!(resume(id, "device-one").unwrap().is_empty());
        confirm(id, Some("installed-a".into())).unwrap();

        // B failed before confirmation. Only A can be skipped, even after another failed attempt.
        for _ in 0..2 {
            let selected = select(id, preview(&files), &files, &ids).unwrap();
            let done = resume(id, "device-one").unwrap();
            assert_eq!(done, vec![Some("installed-a".to_owned())]);
            assert_eq!(selected[done.len()..], files[1..]);
        }
        assert_eq!(resume(id, "device-two").unwrap_err(), TARGET_CHANGED);
        assert_eq!(select(id, preview(&files), &files, &ids[1..]).unwrap_err(), CHANGED);
        let mut changed = files.clone();
        changed[1]["sha256_plain"] = json!("b2");
        assert_eq!(select(id, preview(&changed), &changed, &ids).unwrap_err(), CHANGED);
        changed[1]["file_id"] = json!("c");
        assert_eq!(select(id, preview(&changed), &changed, &ids).unwrap_err(), CHANGED);
        let new_version = Preview::new("watch", "buyer", "product", "variant", "2", &files).unwrap();
        assert_eq!(select(id, new_version, &files, &ids).unwrap_err(), CHANGED);
        for (addr, account, product, variant) in [
            ("other", "buyer", "product", "variant"),
            ("watch", "other", "product", "variant"),
            ("watch", "buyer", "other", "variant"),
            ("watch", "buyer", "product", "other"),
        ] {
            let other = Preview::new(addr, account, product, variant, "1", &files).unwrap();
            assert_eq!(select(id, other, &files, &ids).unwrap_err(), TARGET_CHANGED);
        }

        // Explicit reinstall starts fresh. A delayed close cannot cancel a newer selection.
        let fresh_id = preview(&files).register();
        discard(id);
        assert_eq!(resume(id, "device-one").unwrap_err(), CHANGED);
        select(fresh_id, preview(&files), &files, &ids).unwrap();
        assert!(resume(fresh_id, "device-one").unwrap().is_empty());
        confirm(fresh_id, None).unwrap();
        assert_eq!(resume(fresh_id, "device-one").unwrap(), vec![None]);
        discard(fresh_id);
        assert_eq!(resume(fresh_id, "device-one").unwrap_err(), CHANGED);
    }
}
