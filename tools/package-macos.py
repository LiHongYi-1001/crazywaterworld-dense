"""构建包含 Node.js 运行时的 macOS 控制台包。"""

import argparse
import hashlib
import shutil
import stat
import subprocess
import tarfile
import tempfile
import urllib.request
import zipfile
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "work" / "macos"
NODE_VERSION = "24.22.3"
NODE_CHECKSUMS = {
    "arm64": "ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd",
    "x64": "977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7",
}
ROOT_FILES = ("start-console.command", "package.json", "package-lock.json", "README.md", "LICENSE")
RUNTIME_TOOLS = (
    "capture-lock.mjs", "describe.mjs", "mitm-ca.mjs", "mitm-proxy.mjs", "proxy-settings.mjs",
    "prepare-console.mjs", "sync-art.mjs", "sync-config.mjs", "sync-resources.mjs", "wxapkg.mjs",
)
SOURCE_TYPES = {".js", ".mjs", ".css", ".ts", ".tsx"}
SOURCE_NOTICES = {"src/wechat/LICENSE", "src/wechat/NOTICE.md"}
EXECUTABLES = {"start-console.command", "runtime/bin/node"}


def copy_program(stage):
    for name in ROOT_FILES:
        shutil.copyfile(ROOT / name, stage / name)
    for source in (ROOT / "src").rglob("*"):
        if source.is_symlink():
            raise RuntimeError(f"源码目录包含符号链接：{source.relative_to(ROOT)}")
        if source.is_file() and (source.suffix in SOURCE_TYPES or source.relative_to(ROOT).as_posix() in SOURCE_NOTICES):
            target = stage / source.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
    (stage / "tools").mkdir()
    for name in RUNTIME_TOOLS:
        shutil.copyfile(ROOT / "tools" / name, stage / "tools" / name)


def runtime_files(arch, temp):
    name = f"node-v{NODE_VERSION}-darwin-{arch}"
    archive_path = temp / f"{name}.tar.gz"
    url = f"https://nodejs.org/dist/v{NODE_VERSION}/{archive_path.name}"
    print(f"下载并校验 {name}", flush=True)
    with urllib.request.urlopen(url, timeout=60) as response, archive_path.open("wb") as archive:
        shutil.copyfileobj(response, archive)
    with archive_path.open("rb") as archive:
        actual = hashlib.file_digest(archive, "sha256").hexdigest()
    if actual != NODE_CHECKSUMS[arch]:
        raise RuntimeError(f"Node.js {arch} SHA-256 校验失败")
    with tarfile.open(archive_path, "r:gz") as archive:
        for filename in ("bin/node", "LICENSE"):
            member = archive.getmember(f"{name}/{filename}")
            if not member.isfile():
                raise RuntimeError(f"Node.js 压缩包缺少常规文件 {filename}")
            target = temp / name / "runtime" / filename
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)
    return temp / name


def archive_program(stage, runtime, arch):
    prefix = f"crazywaterword-macos-{arch}"
    OUTPUT.mkdir(parents=True, exist_ok=True)
    destination = OUTPUT / f"{prefix}.zip"
    with tempfile.NamedTemporaryFile(dir=OUTPUT, prefix=f"{prefix}-", suffix=".tmp", delete=False) as file:
        temporary = Path(file.name)
    try:
        with zipfile.ZipFile(temporary, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
            for root in (stage, runtime):
                for file in sorted(root.rglob("*")):
                    relative = file.relative_to(root)
                    if not file.is_file() or ".bin" in relative.parts:
                        continue
                    if file.is_symlink():
                        raise RuntimeError(f"打包输入包含符号链接：{relative}")
                    filename = relative.as_posix()
                    entry = zipfile.ZipInfo(f"{prefix}/{filename}")
                    entry.create_system = 3
                    entry.external_attr = (stat.S_IFREG | (0o755 if filename in EXECUTABLES else 0o644)) << 16
                    entry.compress_type = zipfile.ZIP_DEFLATED
                    with file.open("rb") as source, archive.open(entry, "w") as output:
                        shutil.copyfileobj(source, output)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"已生成 {destination}", flush=True)


def main():
    parser = argparse.ArgumentParser(description="构建 macOS 绿色版压缩包")
    parser.add_argument("arch", nargs="?", choices=("all", "arm64", "x64"), default="all", help="目标芯片架构")
    args = parser.parse_args()
    npm = shutil.which("npm.cmd") or shutil.which("npm")
    if not npm:
        raise SystemExit("打包需要可用的 Node.js 和 npm")
    subprocess.run([npm, "run", "build:ui"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory(prefix="cw-macos-build-") as directory:
        temp = Path(directory).resolve()
        stage = temp / "console"
        stage.mkdir()
        copy_program(stage)
        subprocess.run([npm, "ci", "--omit=dev", "--ignore-scripts", "--no-fund", "--no-audit"], cwd=stage, check=True)
        if any((stage / "node_modules").rglob("*.node")):
            raise RuntimeError("检测到依赖本机构建的原生扩展，无法用于跨平台打包")
        for arch in NODE_CHECKSUMS if args.arch == "all" else (args.arch,):
            archive_program(stage, runtime_files(arch, temp), arch)


if __name__ == "__main__":
    main()
