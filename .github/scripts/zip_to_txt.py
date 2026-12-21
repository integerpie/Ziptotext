#!/usr/bin/env python3
"""
ArchiveForge-compatible Zip-to-TXT converter for GitHub Actions.
Unpacks .zip archives (including optional nested zips), filters system/build junk,
and writes merged .txt (or .md) output matching ArchiveForge's format.
Zero external dependencies (Python 3 standard library only).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import os
import posixpath
import sys
import zipfile
from dataclasses import dataclass
from pathlib import Path

TEXT_EXTENSIONS = {
    "txt", "md", "markdown", "json", "jsonc", "js", "jsx", "ts", "tsx",
    "mjs", "cjs", "html", "htm", "css", "scss", "sass", "less", "xml",
    "svg", "yaml", "yml", "toml", "ini", "cfg", "conf", "env", "csv",
    "tsv", "sql", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "hpp",
    "cs", "php", "sh", "bash", "zsh", "bat", "ps1", "dockerfile",
    "gitignore", "gitattributes", "editorconfig", "prettierrc",
    "eslintrc", "log", "rtf",
}

TEXT_FILENAMES = {
    "readme", "license", "makefile", "dockerfile", "procfile",
    ".gitignore", ".env", ".env.example", ".env.local",
    ".prettierrc", ".eslintrc", ".npmrc", ".nvmrc",
}

SYSTEM_JUNK_SEGMENTS = {"__MACOSX", ".DS_Store", "Thumbs.db", "desktop.ini"}
BUILD_DEP_SEGMENTS = {
    "node_modules", ".git", "dist", "build", ".next", "__pycache__", ".cache",
}

MIME_MAP = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg": "image/svg+xml",
    "bmp": "image/bmp",
    "ico": "image/x-icon",
    "json": "application/json",
    "html": "text/html",
    "css": "text/css",
    "js": "text/javascript",
    "ts": "text/plain",
    "tsx": "text/plain",
    "md": "text/markdown",
    "txt": "text/plain",
    "csv": "text/csv",
    "pdf": "application/pdf",
    "zip": "application/zip",
}


@dataclass
class Entry:
    path: str
    name: str
    data: bytes


def normalize_path(raw: str) -> str:
    parts = [
        p for p in raw.replace("\\", "/").split("/")
        if p and p != "." and p != ".."
    ]
    return "/".join(parts)


def get_ext(filename: str) -> str:
    idx = filename.rfind(".")
    if idx <= 0:
        return ""
    return filename[idx + 1:].lower()


def get_mime(filename: str) -> str:
    return MIME_MAP.get(get_ext(filename), "application/octet-stream")


def format_size(size: int) -> str:
    if size == 0:
        return "0 B"
    units = ["B", "KB", "MB", "GB"]
    power = 0
    val = float(size)
    while val >= 1024 and power < len(units) - 1:
        val /= 1024.0
        power += 1
    if val >= 10 or power == 0:
        return f"{round(val)} {units[power]}"
    return f"{val:.1f} {units[power]}"


def is_system_junk(path: str) -> bool:
    for seg in normalize_path(path).split("/"):
        if seg in SYSTEM_JUNK_SEGMENTS or seg.startswith("._"):
            return True
    return False


def is_build_or_dep(path: str) -> bool:
    for seg in normalize_path(path).split("/"):
        if seg in BUILD_DEP_SEGMENTS:
            return True
    return False


def is_text_entry(name: str, data: bytes) -> bool:
    ext = get_ext(name)
    lower = name.lower()
    if ext in TEXT_EXTENSIONS or lower in TEXT_FILENAMES or lower.startswith(".env"):
        return True
    if len(data) == 0:
        return ext == ""
    sample = data[:2048]
    ctrl = 0
    for b in sample:
        if b == 0:
            return False
        if b < 7 or (14 < b < 32):
            ctrl += 1
    return (ctrl / len(sample)) < 0.05


def extract_zip_bytes(
    raw_bytes: bytes,
    prefix: str = "",
    unpack_nested: bool = True,
    depth: int = 0,
) -> list[Entry]:
    entries: list[Entry] = []
    if depth > 4:
        return entries

    with zipfile.ZipFile(io.BytesIO(raw_bytes), "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = normalize_path(info.filename)
            if not rel:
                continue
            full_path = f"{prefix}/{rel}" if prefix else rel
            data = zf.read(info.filename)
            if unpack_nested and rel.lower().endswith(".zip"):
                nested_prefix = full_path[:-4]
                try:
                    entries.extend(
                        extract_zip_bytes(data, nested_prefix, unpack_nested=True, depth=depth + 1)
                    )
                    continue
                except zipfile.BadZipFile:
                    pass
            entries.append(Entry(path=full_path, name=posixpath.basename(full_path), data=data))
    return entries


def build_merged_output(
    entries: list[Entry],
    fmt: str = "txt",
    pack_binaries: bool = False,
    strip_junk: bool = True,
    strip_build: bool = True,
) -> tuple[str, int, int]:
    deduped: dict[str, Entry] = {}
    for entry in entries:
        if strip_junk and is_system_junk(entry.path):
            continue
        if strip_build and is_build_or_dep(entry.path):
            continue
        deduped[entry.path] = entry

    sorted_entries = sorted(deduped.values(), key=lambda e: e.path)
    text_entries = [e for e in sorted_entries if is_text_entry(e.name, e.data)]
    binary_entries = [e for e in sorted_entries if not is_text_entry(e.name, e.data)]

    sections: list[str] = []

    if fmt == "md":
        for e in text_entries:
            lang = get_ext(e.name) or "text"
            content = e.data.decode("utf-8", errors="replace")
            sections.append(f"## {e.path}\n\n```{lang}\n{content}\n```")
        if binary_entries:
            if pack_binaries:
                blocks = []
                for e in binary_entries:
                    mime = get_mime(e.name)
                    b64 = base64.b64encode(e.data).decode("ascii")
                    blocks.append(
                        f"### {e.path} ({mime}, {len(e.data)} bytes)\n\n"
                        f"```text\ndata:{mime};base64,{b64}\n```"
                    )
                sections.append(
                    f"## Binary & Image Assets ({len(binary_entries)} files, Base64 encoded)\n\n"
                    + "\n\n".join(blocks)
                )
            else:
                lines = [
                    f"- `{e.path}` ({get_mime(e.name)}, {format_size(len(e.data))})"
                    for e in binary_entries
                ]
                sections.append(
                    f"## Binary & Image Files Manifest ({len(binary_entries)} non-text files omitted from text merge)\n\n"
                    + "\n".join(lines)
                )
    else:
        for e in text_entries:
            content = e.data.decode("utf-8", errors="replace")
            sections.append(f"=== FILE: {e.path} ===\n{content}")
        if binary_entries:
            if pack_binaries:
                blocks = []
                for e in binary_entries:
                    mime = get_mime(e.name)
                    b64 = base64.b64encode(e.data).decode("ascii")
                    blocks.append(
                        f"=== BINARY_FILE: {e.path} | {mime} | {len(e.data)} bytes ===\n"
                        f"data:{mime};base64,{b64}\n=== END_FILE ==="
                    )
                sections.append(
                    f"=== ARCHIVEFORGE ASSET BUNDLE v1 ({len(binary_entries)} binary files) ===\n\n"
                    + "\n\n".join(blocks)
                )
            else:
                lines = [
                    f"{e.path} | {get_mime(e.name)} | {format_size(len(e.data))}"
                    for e in binary_entries
                ]
                sections.append(
                    f"=== BINARY & IMAGE FILES MANIFEST ({len(binary_entries)} non-text files) ===\n"
                    + "\n".join(lines)
                )

    return "\n\n".join(sections), len(text_entries), len(binary_entries)


def resolve_output_path(
    zip_path: Path,
    repo_root: Path,
    output_dir: str,
    naming: str,
    fmt: str,
    raw_bytes: bytes,
) -> Path:
    ext = "md" if fmt == "md" else "txt"
    if naming == "merged_hash":
        short_hash = hashlib.sha256(raw_bytes).hexdigest()[:8]
        filename = f"merged-files_{short_hash}.{ext}"
    else:
        filename = f"{zip_path.stem}.{ext}"

    if output_dir == "." or output_dir == "":
        return zip_path.parent / filename

    out_root = repo_root / output_dir
    rel_parent = zip_path.relative_to(repo_root).parent
    if str(rel_parent) in ("", "."):
        return out_root / filename
    return out_root / rel_parent / filename


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert .zip archives into ArchiveForge .txt bundles.")
    parser.add_argument("zips", nargs="*", help="Zip file paths (relative to repo root). If empty, scans repo.")
    parser.add_argument("--output-dir", default="files", help="Output folder (default: files). Use '.' for alongside zip.")
    parser.add_argument("--naming", choices=["zip_stem", "merged_hash"], default="zip_stem")
    parser.add_argument("--format", choices=["txt", "md"], default="txt")
    parser.add_argument("--pack-binaries", action="store_true", help="Embed non-text files as Base64 instead of manifest.")
    parser.add_argument("--keep-junk", action="store_true", help="Keep __MACOSX / .DS_Store files.")
    parser.add_argument("--keep-build", action="store_true", help="Keep node_modules / .git / dist / build.")
    parser.add_argument("--no-nested", action="store_true", help="Do not unpack nested .zip files.")
    parser.add_argument("--delete-zip", action="store_true", help="Delete source .zip after generating output.")
    args = parser.parse_args()

    repo_root = Path.cwd().resolve()
    if args.zips:
        zip_paths = [Path(p) for p in args.zips if Path(p).is_file() and p.lower().endswith(".zip")]
    else:
        zip_paths = sorted(
            p for p in repo_root.rglob("*")
            if p.is_file() and p.suffix.lower() == ".zip"
            and ".git" not in p.parts and "node_modules" not in p.parts
        )

    if not zip_paths:
        print("No .zip files to process.")
        return 0

    converted = 0
    for zp in zip_paths:
        abs_zp = (zp if zp.is_absolute() else (repo_root / zp)).resolve()
        if not abs_zp.is_file():
            continue
        raw_bytes = abs_zp.read_bytes()
        try:
            entries = extract_zip_bytes(raw_bytes, unpack_nested=not args.no_nested)
        except zipfile.BadZipFile as exc:
            print(f"Skipping invalid zip {zp}: {exc}", file=sys.stderr)
            continue

        merged, text_count, binary_count = build_merged_output(
            entries,
            fmt=args.format,
            pack_binaries=args.pack_binaries,
            strip_junk=not args.keep_junk,
            strip_build=not args.keep_build,
        )

        if not merged.strip():
            print(f"Skipping empty archive {zp}")
            continue

        out_path = resolve_output_path(abs_zp, repo_root, args.output_dir, args.naming, args.format, raw_bytes)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(merged + "\n", encoding="utf-8")
        converted += 1
        print(f"Published {out_path.relative_to(repo_root)} ({text_count} text, {binary_count} binary)")

        if args.delete_zip:
            abs_zp.unlink()
            print(f"Removed source archive {zp}")

    print(f"Done. Converted {converted} archive(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
