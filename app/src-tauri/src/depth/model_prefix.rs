//! 夸克包在 assets 中附带模型开头。按完整模型 SHA 查找，普通包和模型换版自动全量下载。
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use zip::ZipArchive;

pub(super) struct PartialFile(pub PathBuf);

impl Drop for PartialFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub(super) struct Prefix {
    archive: ZipArchive<File>,
    name: String,
    pub len: u64,
}

impl Prefix {
    pub fn find(apk: Option<PathBuf>, sha: Option<&str>, total: u64) -> Option<Self> {
        let name = format!("assets/depth/{}.prefix", sha?);
        let mut archive = ZipArchive::new(File::open(apk?).ok()?).ok()?;
        let len = archive.by_name(&name).ok()?.size();
        (len > 0 && len < total).then_some(Self { archive, name, len })
    }

    fn extract(mut self, file: &mut File) -> io::Result<Sha256> {
        let mut entry = self.archive.by_name(&self.name)?;
        let mut hash = Sha256::new();
        let mut buf = vec![0; 128 * 1024];
        let mut written = 0;
        loop {
            let n = entry.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hash.update(&buf[..n]);
            file.write_all(&buf[..n])?;
            written += n as u64;
        }
        if written != self.len {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(hash)
    }
}

pub(super) fn seed(path: &Path, prefix: Option<Prefix>) -> io::Result<(File, Sha256, u64)> {
    if let Some(prefix) = prefix {
        let mut file = File::create(path)?;
        let len = prefix.len;
        match prefix.extract(&mut file) {
            Ok(hash) => return Ok((file, hash, len)),
            Err(e) => log::warn!("无法读取内置模型片段，改用完整模型: {e}"),
        }
    }
    Ok((File::create(path)?, Sha256::new(), 0))
}

pub(super) fn valid_tail(resp: &reqwest::Response, offset: u64, total: u64) -> bool {
    let range = resp
        .headers()
        .get("content-range")
        .and_then(|h| h.to_str().ok());
    resp.status().as_u16() == 206 && matches_range(range, resp.content_length(), offset, total)
}

fn matches_range(range: Option<&str>, length: Option<u64>, offset: u64, total: u64) -> bool {
    offset > 0
        && offset < total
        && range == Some(format!("bytes {offset}-{}/{total}", total - 1).as_str())
        && length.is_none_or(|n| n == total - offset)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn require_exact_tail() {
        assert!(matches_range(Some("bytes 3-7/8"), Some(5), 3, 8));
        assert!(matches_range(Some("bytes 3-7/8"), None, 3, 8));
        assert!(!matches_range(Some("bytes 3-7/8"), Some(4), 3, 8));
        assert!(!matches_range(Some("bytes 0-7/8"), None, 3, 8));
        assert!(!matches_range(Some("bytes 3-7/9"), None, 3, 8));
        assert!(!matches_range(None, Some(5), 3, 8));
    }

    #[test]
    fn reconstruct_and_fall_back_without_reusing_wrong_prefix() {
        let base = std::env::temp_dir().join(format!("depth-test-{}", std::process::id()));
        let apk = PartialFile(base.with_extension("apk"));
        let part = PartialFile(base.with_extension("part"));
        let mut zip = zip::ZipWriter::new(File::create(&apk.0).unwrap());
        zip.start_file(
            "assets/depth/test.prefix",
            zip::write::FileOptions::default(),
        )
        .unwrap();
        zip.write_all(b"abc").unwrap();
        drop(zip.finish().unwrap());
        let find = |sha, total| Prefix::find(Some(apk.0.clone()), sha, total);
        assert!(find(Some("old"), 8).is_none());
        assert!(find(None, 8).is_none());
        assert!(find(Some("test"), 3).is_none());
        let (mut file, mut hash, offset) = seed(&part.0, find(Some("test"), 8)).unwrap();
        assert_eq!(offset, 3);
        file.write_all(b"defgh").unwrap();
        hash.update(b"defgh");
        drop(file);
        assert_eq!(std::fs::read(&part.0).unwrap(), b"abcdefgh");
        assert_eq!(hash.finalize(), Sha256::digest(b"abcdefgh"));
        let (file, _, offset) = seed(&part.0, None).unwrap();
        assert_eq!((offset, file.metadata().unwrap().len()), (0, 0));
    }
}
