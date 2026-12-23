#!/usr/bin/env bash
# 拉取本项目依赖的上游开源核心（AstroBox-NG，AGPL-3.0 + 附加署名条款）
#
# 用法：在仓库根目录执行  bash scripts/init-upstream.sh
#
# 做的事：
#   1) 按固定清单克隆或 fetch AstroBox-NG 根仓及 11 个公开模块，全部检出到精确钉死 SHA
#      （不调用 abtools.py sync，避免并发克隆嵌套仓或拉取默认分支引发合并冲突）
#   2) 在 modules/pluginsystem 就绪后，再单独固定 AstroBox-Plugin-WIT 仓库（MIT）
#   3) 安全同步 netcfg 占位模块（vendor/netcfg/，AGPL-3.0；存在本地修改时绝不覆盖）
#   4) 顺序应用各上游仓库的本地补丁；使用 Git `-z` 原始路径校验工作树与暂存区：
#      支持空目录初始化、已知旧版安全定向升级、连续运行幂等；
#      若检测到非已知补丁的工作树改动、中文/未跟踪文件或暂存区改动，完整保留现场并报出具体路径。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if command -v python3 >/dev/null 2>&1; then
  PY="python3"
elif command -v python >/dev/null 2>&1; then
  PY="python"
else
  echo "!! 未找到 python3 / python，无法执行上游依赖校验与同步" >&2
  exit 1
fi

# 在 Windows Git Bash 下把 MSYS 路径（/d/...）转为原生路径供原生 Python 使用
if command -v cygpath >/dev/null 2>&1; then
  PY_ROOT="$(cygpath -m "$ROOT")"
else
  PY_ROOT="$ROOT"
fi

"$PY" - "$PY_ROOT" <<'PYEOF'
import base64
import hashlib
import json
import os
import pathlib
import shutil
import stat
import subprocess
import sys
import tempfile

ROOT = pathlib.Path(sys.argv[1]).resolve()
DEST = ROOT / "repos" / "AstroBox-NG"
PATCH_DIR = ROOT / "docs" / "patches"
LEGACY_MANIFEST_PATH = PATCH_DIR / "known-legacy-manifests.json"
MIRROR_ROOT = os.environ.get("PANFANG_UPSTREAM_MIRROR_ROOT", "").strip()
LEGACY_CORE_PATCH_ENV = os.environ.get("LEGACY_CORE_PATCH", "").strip()

PINNED_COMMIT = "57713204f3ede9dcb1ce3b004e48181211eb1a92"
UPSTREAM_URL = "https://github.com/AstralSightStudios/AstroBox-NG.git"
WIT_URL = "https://github.com/AstralSightStudios/AstroBox-Plugin-WIT.git"
WIT_COMMIT = "595bbf1eb712a48c83c41459baf18192d4f61edb"

# 固定公开模块清单：(相对 src-tauri 路径, 上游 URL, 钉死 SHA, 补丁列表, 忽略前缀元组)
PINNED_MODULES = [
    (
        "modules/account",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Account.git",
        "c427e2d75b7e148f76ffc2d6db37458cf69f8857",
        [],
        (),
    ),
    (
        "modules/app_wasm",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-AppWasm.git",
        "ec015807597f9dd9d8061b66d0229ea9060e15ac",
        [],
        (),
    ),
    (
        "modules/bluetooth",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Bluetooth.git",
        "be9d420adbfbefb568a2f96f3c2cfba3e3c9f46c",
        ["bluetooth-local-changes.patch"],
        (),
    ),
    (
        "modules/core",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Core.git",
        "3e746fc2dc04975b3d119fa743273761273e6fc2",
        [
            "core-vivo.patch",
            "core-xiaomi-stability.patch",
            "core-network-off.patch",
            "core-install-ext.patch",
            "core-plugin-write-guard.patch",
        ],
        (),
    ),
    (
        "modules/frontbridge",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-FrontBridge.git",
        "50157cb7addf46f195ea8cb9cfd658dba773f2fc",
        [],
        (),
    ),
    (
        "modules/pb",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Pb.git",
        "03a92010056dd41af114f6f46fd612104b27bd7b",
        [],
        (),
    ),
    (
        "modules/pluginsystem",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-PluginSystem.git",
        "c839b32890a1fac60b478a7e63b6840d09ed58a0",
        ["pluginsystem-local.patch"],
        ("wit",),
    ),
    (
        "modules/provider",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Provider.git",
        "836fafde407d0111ddba65a370a127cc814b620c",
        [],
        (),
    ),
    (
        "modules/vivo_msgpack",
        "https://github.com/AstralSightStudios/AstroBox-NG-Module-Vivo-MsgPack.git",
        "baa814b3d90454c127008a85ac307acf92b4914f",
        [],
        (),
    ),
    (
        "plugins/inappbrowser",
        "https://github.com/AstralSightStudios/AstroBox-NG-Plugin-InAppBrowser.git",
        "a369eca21ad1d7277568851bb039ee366343b2af",
        ["inappbrowser-local-changes.patch"],
        ("android/build", "android/.tauri"),
    ),
    (
        "plugins/btclassic-spp",
        "https://github.com/AstralSightStudios/AstroBox-NG-Plugin-BtClassicSpp.git",
        "685d1647dce16597c91fe81736c85a9020a71c4a",
        ["btclassic-spp-local-changes.patch"],
        ("android/build", "android/.tauri"),
    ),
]


def die(msg: str) -> None:
    print(msg, file=sys.stderr)
    sys.exit(1)


def force_rmtree(p: pathlib.Path) -> None:
    if not p.exists():
        return

    def handle(func, target, _exc):
        try:
            os.chmod(target, stat.S_IWRITE)
            func(target)
        except OSError:
            pass

    if sys.version_info >= (3, 12):
        shutil.rmtree(p, onexc=handle)
    else:
        shutil.rmtree(p, onerror=handle)


def run_git(repo: pathlib.Path | None, args: list[str], *, check: bool = True) -> subprocess.CompletedProcess:
    cmd = ["git"]
    if repo is not None:
        cmd.extend(["-C", str(repo)])
    cmd.extend(args)
    r = subprocess.run(cmd, capture_output=True, shell=False)
    if check and r.returncode != 0:
        err = r.stderr.decode("utf-8", errors="replace").strip()
        die(f"!! git 命令执行失败: {' '.join(cmd)}\n   {err}")
    return r


def resolve_url(mirror_rel: str, default_url: str) -> str:
    if MIRROR_ROOT:
        candidate = pathlib.Path(MIRROR_ROOT) / mirror_rel
        if candidate.exists():
            return str(candidate)
    return default_url


def path_is_skipped(rel: str, skip_prefixes: tuple[str, ...]) -> bool:
    for prefix in skip_prefixes:
        if rel == prefix or rel.startswith(prefix + "/"):
            return True
    return False


def lf_sha256_b64_bytes(data: bytes) -> str:
    return "sha256:" + base64.b64encode(hashlib.sha256(data.replace(b"\r\n", b"\n")).digest()).decode("ascii")


def lf_sha256_b64(path: pathlib.Path) -> str:
    return lf_sha256_b64_bytes(path.read_bytes())


def head_blob_lf_sha256_b64(repo: pathlib.Path, rel: str) -> str | None:
    r = run_git(repo, ["show", f"HEAD:{rel}"], check=False)
    if r.returncode != 0:
        return None
    return lf_sha256_b64_bytes(r.stdout)


def decode_git_path(raw: bytes, context: str) -> str:
    try:
        rel = raw.decode("utf-8")
    except UnicodeDecodeError as exc:
        die(f"!! 无法以 UTF-8 解码 {context} 中的路径 {raw!r}: {exc}（已停止，保留现场）")
    if not rel or rel.startswith("/") or ".." in pathlib.PurePosixPath(rel).parts:
        die(f"!! 检测到异常路径 {rel!r}（{context}），已停止以防误操作")
    return rel


def read_staged_paths(repo: pathlib.Path) -> list[str]:
    r = run_git(repo, ["diff", "--cached", "--name-only", "-z"])
    if not r.stdout:
        return []
    parts = [p for p in r.stdout.split(b"\0") if p]
    return sorted(decode_git_path(p, f"{repo} staged") for p in parts)


def inspect_working_tree(
    repo: pathlib.Path,
    skip_prefixes: tuple[str, ...],
) -> tuple[dict[str, str], set[str], list[str]]:
    """
    严格使用 `git status --porcelain=v1 -z -uall` 与 `git diff --cached -z` 读取全部变更。
    返回 (files_hash_map, untracked_set, staged_paths)。
    对任何无法解释的状态、缺失文件或非法编码立即停止。
    """
    staged = set(read_staged_paths(repo))

    r = run_git(repo, ["status", "--porcelain=v1", "-z", "-uall", "--ignore-submodules=all"])
    raw = r.stdout
    files: dict[str, str] = {}
    untracked: set[str] = set()
    i = 0
    n = len(raw)
    while i < n:
        nul = raw.find(b"\0", i)
        if nul == -1:
            die(f"!! {repo} 的 git status -z 输出截断，已停止保留现场")
        entry = raw[i:nul]
        i = nul + 1
        if len(entry) < 4 or entry[2:3] != b" ":
            die(f"!! {repo} 的 git status -z 条目格式不可识别: {entry!r}，已停止保留现场")
        try:
            xy = entry[:2].decode("ascii")
        except UnicodeDecodeError:
            die(f"!! {repo} 的 git status -z 状态码异常: {entry[:2]!r}，已停止保留现场")
        rel = decode_git_path(entry[3:], f"{repo} status")
        if xy[0] in ("R", "C") or xy[1] in ("R", "C"):
            nul2 = raw.find(b"\0", i)
            if nul2 == -1:
                die(f"!! {repo} 的 rename/copy 状态缺少原路径，已停止保留现场")
            old_rel = decode_git_path(raw[i:nul2], f"{repo} status old")
            i = nul2 + 1
            staged.add(old_rel)
        if xy[0] not in (" ", "?"):
            staged.add(rel)
        if path_is_skipped(rel, skip_prefixes):
            continue

        full = repo / pathlib.PurePosixPath(rel)
        if xy == "??":
            untracked.add(rel)
        if full.is_symlink():
            files[rel] = f"SYMLINK:{os.readlink(full)}"
        elif full.is_dir():
            files[rel] = "DIR"
        elif full.is_file():
            digest = lf_sha256_b64(full)
            # 仅存在 CRLF/LF 换行符抖动（如 Tauri build.rs 重写 autogenerated 权限文件）且内容与 HEAD 字节等价时，不视作实质修改
            if xy == " M" and head_blob_lf_sha256_b64(repo, rel) == digest:
                continue
            files[rel] = digest
        elif not full.exists():
            if "D" in xy:
                files[rel] = "DELETED"
            else:
                die(f"!! {repo} 状态报告 {xy!r} 但磁盘上找不到路径 {rel!r}，已停止保留现场")
        else:
            files[rel] = "SPECIAL"

    return files, untracked, sorted(staged)


def compute_expected_from_patches(
    repo: pathlib.Path,
    base_sha: str,
    patch_paths: list[pathlib.Path],
    skip_prefixes: tuple[str, ...],
    tmp_root: pathlib.Path,
) -> tuple[dict[str, str], set[str]]:
    work = pathlib.Path(tempfile.mkdtemp(prefix="expected-", dir=tmp_root))
    try:
        run_git(None, ["clone", "-q", "--no-checkout", str(repo), str(work)])
        run_git(work, ["checkout", "-q", "--detach", base_sha])
        for pf in patch_paths:
            if not pf.is_file():
                die(f"!! 找不到补丁文件 {pf}")
            run_git(work, ["apply", str(pf)])
        files, untracked, staged = inspect_working_tree(work, skip_prefixes)
        if staged:
            die(f"!! 临时补丁校验树出现意外暂存项: {staged}")
        return files, untracked
    finally:
        force_rmtree(work)


def load_legacy_manifests() -> list[dict]:
    if not LEGACY_MANIFEST_PATH.is_file():
        return []
    try:
        data = json.loads(LEGACY_MANIFEST_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        die(f"!! 读取旧版迁移清单 {LEGACY_MANIFEST_PATH} 失败: {exc}")
    if data.get("schema") != 1 or not isinstance(data.get("entries"), list):
        die(f"!! 旧版迁移清单 {LEGACY_MANIFEST_PATH} 格式不受支持")
    return data["entries"]


def ensure_commit_present(repo: pathlib.Path, sha: str) -> None:
    if run_git(repo, ["cat-file", "-e", f"{sha}^{{commit}}"], check=False).returncode == 0:
        return
    run_git(repo, ["fetch", "-q", "--tags", "origin"], check=False)
    if run_git(repo, ["cat-file", "-e", f"{sha}^{{commit}}"], check=False).returncode == 0:
        return
    run_git(repo, ["fetch", "-q", "origin", sha], check=False)
    if run_git(repo, ["cat-file", "-e", f"{sha}^{{commit}}"], check=False).returncode == 0:
        return
    die(f"!! {repo} 无法获取提交 {sha}（请检查网络或上游历史）")


def clone_and_checkout(repo: pathlib.Path, url: str, sha: str, label: str) -> None:
    if repo.exists() and not (repo / ".git").exists():
        if repo.is_dir() and not any(repo.iterdir()):
            repo.rmdir()
        else:
            die(f"!! {label} ({repo}) 已存在且不是 git 仓库且非空，已停止以防误删本地文件")
    repo.parent.mkdir(parents=True, exist_ok=True)
    run_git(None, ["clone", "-q", "--no-checkout", url, str(repo)])
    ensure_commit_present(repo, sha)
    run_git(repo, ["checkout", "-q", "--detach", sha])


def apply_patches(repo: pathlib.Path, patch_paths: list[pathlib.Path]) -> None:
    for pf in patch_paths:
        if not pf.is_file():
            die(f"!! 找不到补丁文件 {pf}")
        run_git(repo, ["apply", str(pf)])


def check_target_added_path_conflicts(
    label: str,
    repo: pathlib.Path,
    cur_sha: str,
    target_sha: str,
    verified_untracked: set[str],
    skip_prefixes: tuple[str, ...],
) -> None:
    """
    在清理旧补丁或切换提交前，检查目标提交相对当前提交新增或类型变更的路径及其各级父路径，
    是否存在被磁盘本地文件/目录/符号链接（含被 `.gitignore` 或 `.git/info/exclude` 忽略的文件）占用的冲突。
    若存在任何未受已知旧补丁覆盖的冲突，立即中止并报出路径，绝不清理旧补丁或静默覆盖。
    """
    if cur_sha == target_sha:
        return
    r = run_git(repo, ["diff", "--name-only", "-z", "--diff-filter=AT", cur_sha, target_sha])
    if not r.stdout:
        return
    added = [decode_git_path(p, f"{repo} added") for p in r.stdout.split(b"\0") if p]
    conflicts: set[str] = set()
    for rel in sorted(added):
        if path_is_skipped(rel, skip_prefixes) or rel in verified_untracked:
            continue
        pure = pathlib.PurePosixPath(rel)
        # 检查各级父路径：防止本地被忽略的普通文件或符号链接（如 `src/rpc`）占住目标所需目录位
        for parent in pure.parents:
            parent_str = parent.as_posix()
            if parent_str in (".", "") or path_is_skipped(parent_str, skip_prefixes) or parent_str in verified_untracked:
                continue
            p_disk = repo / parent
            if p_disk.is_symlink() or (p_disk.exists() and not p_disk.is_dir()):
                conflicts.add(parent_str)
        candidate = repo / pure
        if candidate.exists() or candidate.is_symlink():
            conflicts.add(rel)
    if conflicts:
        lines = [
            f"!! {label} ({repo}) 切换到 {target_sha[:7]} 会与本地已有文件/路径冲突（含被 Git 忽略的文件），已保留现场未执行清理或切换："
        ]
        for c in sorted(conflicts):
            lines.append(f"   - {c}")
        lines.append("   请先备份或移走上述本地文件后再重跑 scripts/init-upstream.sh。")
        die("\n".join(lines))


def clean_verified_paths_and_checkout(
    label: str,
    repo: pathlib.Path,
    cur_sha: str,
    target_sha: str,
    verified_files: dict[str, str],
    verified_untracked: set[str],
    skip_prefixes: tuple[str, ...],
) -> None:
    """
    先检查目标提交新增路径与本地文件（含被忽略文件）的冲突，再仅清理已 100% 校验属于已知旧补丁的精确路径，
    绝不使用无差别 `reset --hard` 或 `clean -fd`。清理后复检状态并使用 `--no-overwrite-ignore` 兜底检出。
    """
    check_target_added_path_conflicts(
        label, repo, cur_sha, target_sha, verified_untracked, skip_prefixes
    )

    for rel in sorted(verified_untracked):
        target = repo / pathlib.PurePosixPath(rel)
        if target.is_file() or target.is_symlink():
            target.unlink()
        parent = target.parent
        while parent != repo and parent.exists():
            try:
                parent.rmdir()
            except OSError:
                break
            parent = parent.parent

    tracked_paths = sorted(set(verified_files.keys()) - verified_untracked)
    if tracked_paths:
        # 分批 checkout 避免命令行过长，使用 `--` 防止路径以 `-` 开头被误当参数
        batch_size = 64
        for idx in range(0, len(tracked_paths), batch_size):
            batch = tracked_paths[idx : idx + batch_size]
            run_git(repo, ["checkout", "--", *batch])

    # 二次复检：确认定向清理后无任何残留改动或暂存区改动
    rem_files, rem_untracked, rem_staged = inspect_working_tree(repo, skip_prefixes)
    if rem_files or rem_untracked or rem_staged:
        die(
            f"!! {repo} 定向清理后仍存在未预期的本地状态，已中止切换：\n"
            f"   staged={rem_staged}\n"
            f"   files={sorted(rem_files.keys())}"
        )

    run_git(repo, ["checkout", "-q", "--no-overwrite-ignore", "--detach", target_sha])


def report_local_mismatch_and_die(
    label: str,
    repo: pathlib.Path,
    cur_sha: str,
    target_sha: str,
    actual_files: dict[str, str],
    staged_paths: list[str],
    expected_files: dict[str, str] | None,
) -> None:
    lines = [f"!! {label} ({repo}) 存在无法确认来自已知补丁的本地改动，已保留现场未覆盖："]
    if staged_paths:
        lines.append("   暂存区（index）存在未提交改动：")
        for p in staged_paths:
            lines.append(f"   - [staged] {p}")
    if expected_files is not None and cur_sha == target_sha:
        extra = sorted(set(actual_files.keys()) - set(expected_files.keys()))
        missing = sorted(set(expected_files.keys()) - set(actual_files.keys()))
        changed = sorted(
            k for k in (set(actual_files.keys()) & set(expected_files.keys()))
            if actual_files[k] != expected_files[k]
        )
        if extra:
            lines.append("   多出的本地文件/改动：")
            for p in extra:
                lines.append(f"   - {p}")
        if changed:
            lines.append("   与当前补丁内容不一致的文件：")
            for p in changed:
                lines.append(f"   - {p}")
        if missing:
            lines.append("   缺少当前补丁预期的改动：")
            for p in missing:
                lines.append(f"   - {p}")
    elif actual_files:
        lines.append(f"   当前 HEAD={cur_sha[:7]}，目标={target_sha[:7]}，工作树变动文件：")
        for p in sorted(actual_files.keys()):
            lines.append(f"   - {p}")
    lines.append("   请先备份或清理上述本地修改（含暂存区）后再重跑 scripts/init-upstream.sh。")
    die("\n".join(lines))


def sync_pinned_repo(
    label: str,
    repo: pathlib.Path,
    url: str,
    target_sha: str,
    patch_names: list[str],
    skip_prefixes: tuple[str, ...],
    legacy_entries: list[dict],
    tmp_root: pathlib.Path,
) -> None:
    patch_paths = [PATCH_DIR / name for name in patch_names]
    for pf in patch_paths:
        if not pf.is_file():
            die(f"!! 找不到补丁 {pf}")

    if not (repo / ".git").exists():
        clone_and_checkout(repo, url, target_sha, label)
        if patch_paths:
            apply_patches(repo, patch_paths)
            print(f"    {label} @ {target_sha[:7]}（新建并应用 {len(patch_paths)} 份补丁）")
        else:
            print(f"    {label} @ {target_sha[:7]}（新建）")
        return

    ensure_commit_present(repo, target_sha)
    cur_sha = run_git(repo, ["rev-parse", "HEAD"]).stdout.decode("ascii").strip()
    actual_files, actual_untracked, staged_paths = inspect_working_tree(repo, skip_prefixes)

    # 任何暂存区改动均视为用户主动操作，绝不清理或覆盖
    if staged_paths:
        report_local_mismatch_and_die(label, repo, cur_sha, target_sha, actual_files, staged_paths, None)

    # 场景 1：工作树干净且暂存区为空
    if not actual_files and not actual_untracked:
        if cur_sha != target_sha:
            check_target_added_path_conflicts(
                label, repo, cur_sha, target_sha, set(), skip_prefixes
            )
            run_git(repo, ["checkout", "-q", "--no-overwrite-ignore", "--detach", target_sha])
        if patch_paths:
            apply_patches(repo, patch_paths)
            print(f"    {label} @ {target_sha[:7]}（已切换并应用 {len(patch_paths)} 份补丁）")
        else:
            print(f"    {label} @ {target_sha[:7]}")
        return

    # 计算目标补丁集的预期指纹表（仅在有补丁且处于目标提交时用于幂等校验）
    expected_files: dict[str, str] | None = None
    expected_untracked: set[str] | None = None
    if cur_sha == target_sha and patch_paths:
        expected_files, expected_untracked = compute_expected_from_patches(
            repo, target_sha, patch_paths, skip_prefixes, tmp_root
        )
        # 场景 2：已在目标提交且全部工作树改动严格匹配当前补丁集（连续运行幂等）
        if actual_files == expected_files and actual_untracked == expected_untracked:
            print(f"    {label} @ {target_sha[:7]}（补丁已应用，幂等跳过）")
            return

    # 场景 3：匹配公开仓自带的已知旧版迁移清单（无需私仓历史，支持跨版本与上一轮补丁栈升级）
    for entry in legacy_entries:
        if entry.get("module") != label or entry.get("base_sha") != cur_sha:
            continue
        entry_files = entry.get("files")
        entry_untracked = set(entry.get("untracked", []))
        if actual_files == entry_files and actual_untracked == entry_untracked:
            clean_verified_paths_and_checkout(
                label, repo, cur_sha, target_sha, actual_files, actual_untracked, skip_prefixes
            )
            if patch_paths:
                apply_patches(repo, patch_paths)
            print(
                f"    {label} @ {target_sha[:7]}（已从已知旧基线 {entry['id']} 安全定向升级"
                + (f"并应用 {len(patch_paths)} 份补丁）" if patch_paths else "）")
            )
            return

    # 场景 3B：显式传入 LEGACY_CORE_PATCH 环境变量的自定义旧补丁迁移校验
    if label == "modules/core" and LEGACY_CORE_PATCH_ENV:
        legacy_pf = pathlib.Path(LEGACY_CORE_PATCH_ENV)
        if legacy_pf.is_file():
            leg_files, leg_untracked = compute_expected_from_patches(
                repo, cur_sha, [legacy_pf], skip_prefixes, tmp_root
            )
            if actual_files == leg_files and actual_untracked == leg_untracked:
                clean_verified_paths_and_checkout(
                    label, repo, cur_sha, target_sha, actual_files, actual_untracked, skip_prefixes
                )
                if patch_paths:
                    apply_patches(repo, patch_paths)
                print(
                    f"    {label} @ {target_sha[:7]}（已按 LEGACY_CORE_PATCH 安全定向升级并应用 {len(patch_paths)} 份补丁）"
                )
                return

    # 未命中任何已知补丁：绝不修改现场，精确报出冲突文件
    report_local_mismatch_and_die(
        label, repo, cur_sha, target_sha, actual_files, staged_paths, expected_files
    )


def sync_netcfg_placeholder() -> None:
    """
    安全同步 vendor/netcfg 占位模块：
    - 目标不存在时创建并复制；
    - 目标已存在且内容（LF 归一化）一致时跳过；
    - 目标存在本地修改（或为非普通文件）时明确报出路径并停止，绝不静默覆写。
    """
    pairs = [
        (ROOT / "vendor" / "netcfg" / "Cargo.toml", DEST / "src-tauri" / "modules" / "netcfg" / "Cargo.toml"),
        (ROOT / "vendor" / "netcfg" / "src" / "lib.rs", DEST / "src-tauri" / "modules" / "netcfg" / "src" / "lib.rs"),
    ]
    conflicts: list[pathlib.Path] = []
    for src, dst in pairs:
        if not src.is_file():
            die(f"!! 缺少占位源文件 {src}")
        if not dst.exists() and not dst.is_symlink():
            continue
        if dst.is_symlink() or not dst.is_file():
            conflicts.append(dst)
            continue
        if lf_sha256_b64(src) != lf_sha256_b64(dst):
            conflicts.append(dst)

    if conflicts:
        lines = ["!! netcfg 占位模块存在本地修改，已保留现场未覆盖："]
        for c in conflicts:
            lines.append(f"   - {c}")
        lines.append("   请先备份或还原上述文件后再重跑 scripts/init-upstream.sh。")
        die("\n".join(lines))

    created = 0
    for src, dst in pairs:
        if not dst.exists():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
            created += 1
    if created:
        print(f"    modules/netcfg（已放置 {created} 个占位文件）")
    else:
        print("    modules/netcfg（内容一致，幂等跳过）")


def main() -> None:
    legacy_entries = load_legacy_manifests()
    tmp_root = pathlib.Path(tempfile.mkdtemp(prefix="panfang-init-upstream-"))
    try:
        print(f"==> 1/4 同步 AstroBox-NG 根仓 @ {PINNED_COMMIT[:9]}")
        sync_pinned_repo(
            "AstroBox-NG",
            DEST,
            resolve_url("AstroBox-NG", UPSTREAM_URL),
            PINNED_COMMIT,
            [],
            (),
            legacy_entries,
            tmp_root,
        )

        print("==> 2/4 按固定清单同步 11 个公开模块并应用本地补丁")
        for rel, url, sha, patches, skip_prefixes in PINNED_MODULES:
            sync_pinned_repo(
                rel,
                DEST / "src-tauri" / pathlib.PurePosixPath(rel),
                resolve_url(rel, url),
                sha,
                patches,
                skip_prefixes,
                legacy_entries,
                tmp_root,
            )

        print(f"==> 3/4 固定独立的插件 WIT 仓库（AstroBox-Plugin-WIT @ {WIT_COMMIT[:7]}）")
        wit_dir = DEST / "src-tauri" / "modules" / "pluginsystem" / "wit"
        sync_pinned_repo(
            "modules/pluginsystem/wit",
            wit_dir,
            resolve_url("modules/pluginsystem/wit", WIT_URL),
            WIT_COMMIT,
            [],
            (),
            legacy_entries,
            tmp_root,
        )

        print("==> 4/4 安全同步 netcfg 占位模块")
        sync_netcfg_placeholder()

        print()
        print("完成。接下来：")
        print("  桌面调试：  cd app && npx tauri dev")
        print("  安卓构建：  cd app && npx tauri android build --apk --target aarch64")
        print("（构建细节见 README「构建」一节；本脚本只准备源码依赖）")
    finally:
        force_rmtree(tmp_root)


if __name__ == "__main__":
    main()
PYEOF
