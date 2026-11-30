#!/usr/bin/env python3
"""Extract only the TF2 assets referenced by cp_gorge_reborn_rc3c.

Run this on a machine that has Team Fortress 2 installed. It reads Valve VPKs
in-place, follows VMT/MDL dependencies, and creates a ZIP for transferring the
smallest practical asset set. It never modifies the TF2 installation.
"""

from __future__ import annotations

import argparse
import io
import json
import lzma
import os
import re
import shutil
import struct
from collections import Counter, deque
from pathlib import Path, PurePosixPath
from typing import Iterable
import zipfile

import bsp_tool
import vpk

MODEL_SIDECARS = (".mdl", ".vvd", ".dx90.vtx", ".dx80.vtx", ".sw.vtx", ".phy", ".ani")
TEXTURE_KEYS = {
    "$basetexture",
    "$basetexture2",
    "$bumpmap",
    "$normalmap",
    "$detail",
    "$detail2",
    "$envmapmask",
    "$selfillummask",
    "$phongexponenttexture",
    "$blendmodulatetexture",
    "$lightwarptexture",
    "$dudvmap",
    "$flowmap",
    "$flow_noise_texture",
    "$noise_texture",
    "$refracttexture",
    "$corneatexture",
    "$iris",
    "$ambientoccltexture",
}
SKIP_TEXTURE_VALUES = {
    "env_cubemap",
    "_rt_fullframefb",
    "_rt_waterreflection",
    "_rt_waterrefraction",
    "_rt_camera",
}


def normalise(path: str) -> str:
    path = path.strip().strip('"').replace("\\", "/").lstrip("/")
    while "//" in path:
        path = path.replace("//", "/")
    return path.lower()


def with_extension(path: str, extension: str) -> str:
    value = normalise(path)
    if value.endswith(extension):
        return value
    return f"{value}{extension}"


def c_string(data: bytes, offset: int) -> str:
    if offset < 0 or offset >= len(data):
        return ""
    end = data.find(b"\0", offset)
    if end == -1:
        end = len(data)
    return data[offset:end].decode("utf-8", "ignore")


def valve_lzma_decompress(data: bytes) -> bytes:
    magic, true_size, compressed_size, properties = struct.unpack("<4sII5s", data[:17])
    if magic != b"LZMA":
        return data
    decoder = lzma._decode_filter_properties(lzma.FILTER_LZMA1, properties)
    decompressor = lzma.LZMADecompressor(lzma.FORMAT_RAW, None, [decoder])
    output = decompressor.decompress(data[17 : 17 + compressed_size])
    return output[:true_size]


def bsp_lump(data: bytes, index: int) -> bytes:
    if data[:4] != b"VBSP":
        raise ValueError("ไฟล์แมพไม่ใช่ Valve BSP")
    offset, length = struct.unpack_from("<ii", data, 8 + index * 16)
    return data[offset : offset + length]


def embedded_pak(bsp_data: bytes) -> dict[str, bytes]:
    raw = bsp_lump(bsp_data, 40)
    output: dict[str, bytes] = {}
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        for name in archive.namelist():
            output[normalise(name)] = archive.read(name)
    return output


def static_prop_models(bsp, bsp_data: bytes) -> tuple[list[str], Counter]:
    """Read compressed sprp v10 directly (bsp_tool 0.7 has a seek bug here)."""
    game_lump = bsp_lump(bsp_data, 35)
    if len(game_lump) < 4:
        return [], Counter()
    count = struct.unpack_from("<I", game_lump, 0)[0]
    models: list[str] = []
    instances: Counter = Counter()
    for index in range(count):
        start = 4 + index * 16
        lump_id, _flags, version, absolute_offset, length = struct.unpack_from("<IHHii", game_lump, start)
        name = struct.pack("<I", lump_id)[::-1].decode("ascii", "ignore")
        if name != "sprp" or length <= 0:
            continue
        raw = bsp_data[absolute_offset : absolute_offset + length]
        if raw.startswith(b"LZMA"):
            raw = valve_lzma_decompress(raw)
        lump_class = bsp.branch.GAME_LUMP_CLASSES["sprp"][version]
        sprp = lump_class.from_bytes(raw)
        models = [normalise(model) for model in sprp.model_names]
        instances.update(models[prop.name_index] for prop in sprp.props)
        break
    return models, instances


def referenced_map_assets(bsp_path: Path):
    bsp_data = bsp_path.read_bytes()
    bsp = bsp_tool.load_bsp(str(bsp_path.resolve()))

    materials = set()
    for texture_data in bsp.TEXTURE_DATA:
        name = bsp.TEXTURE_DATA_STRING_DATA[texture_data.name_index]
        materials.add(with_extension(f"materials/{name}", ".vmt"))

    entity_models = set()
    for entity in bsp.ENTITIES:
        model = normalise(entity.get("model", ""))
        if not model or model.startswith("*"):
            continue
        if model.endswith(".mdl"):
            entity_models.add(model)
        elif model.endswith(".vmt"):
            materials.add(with_extension(model, ".vmt"))

    _, static_instances = static_prop_models(bsp, bsp_data)
    models = set(static_instances) | entity_models
    return materials, models, static_instances, embedded_pak(bsp_data)


class AssetCatalog:
    def __init__(self, embedded: dict[str, bytes], archives: Iterable[Path]):
        self.embedded = embedded
        self.vpk_entries = {}
        self.archives = []
        for archive_path in archives:
            package = vpk.open(str(archive_path), read_header_only=False)
            self.archives.append(package)
            for path in package:
                self.vpk_entries.setdefault(normalise(path), (package, path))

    def has(self, path: str) -> bool:
        key = normalise(path)
        return key in self.embedded or key in self.vpk_entries

    def read(self, path: str) -> bytes | None:
        key = normalise(path)
        if key in self.embedded:
            return self.embedded[key]
        found = self.vpk_entries.get(key)
        if not found:
            return None
        package, original_path = found
        try:
            with package[original_path] as source:
                return source.read()
        except FileNotFoundError as error:
            raise FileNotFoundError(
                f"ขาด VPK chunk ที่เก็บ {key}: {error.filename}"
            ) from error


def mdl_materials(data: bytes) -> list[str]:
    """Read texture search paths and names from Source studiohdr v44-v49."""
    if len(data) < 220 or data[:4] != b"IDST":
        return []
    version = struct.unpack_from("<I", data, 4)[0]
    if not 44 <= version <= 49:
        return []
    num_textures, texture_index = struct.unpack_from("<ii", data, 204)
    num_directories, directory_index = struct.unpack_from("<ii", data, 212)
    if not (0 <= num_textures <= 4096 and 0 <= num_directories <= 1024):
        return []

    directories = []
    for index in range(num_directories):
        pointer_at = directory_index + index * 4
        if pointer_at + 4 > len(data):
            continue
        string_at = struct.unpack_from("<i", data, pointer_at)[0]
        value = normalise(c_string(data, string_at))
        directories.append(value)
    directories = directories or [""]

    output = []
    studio_texture_size = 64
    for index in range(num_textures):
        structure_at = texture_index + index * studio_texture_size
        if structure_at + 4 > len(data):
            continue
        relative_name = struct.unpack_from("<i", data, structure_at)[0]
        texture_name = normalise(c_string(data, structure_at + relative_name))
        if not texture_name:
            continue
        for directory in directories:
            combined = normalise(str(PurePosixPath("materials") / directory / texture_name))
            output.append(with_extension(combined, ".vmt"))
    return output


def tokenise_vmt(text: str) -> list[str]:
    text = re.sub(r"//.*?$", "", text, flags=re.MULTILINE)
    pattern = re.compile(r'"([^"\\]*(?:\\.[^"\\]*)*)"|([{}])|([^\s{}"]+)')
    return [next(value for value in match.groups() if value is not None) for match in pattern.finditer(text)]


def vmt_dependencies(data: bytes) -> tuple[list[str], list[str]]:
    text = data.decode("utf-8", "ignore")
    tokens = tokenise_vmt(text)
    materials = []
    textures = []
    for index in range(len(tokens) - 1):
        key = tokens[index].lower()
        value = tokens[index + 1]
        if value in {"{", "}"}:
            continue
        if key in {"include", "$include"}:
            path = normalise(value)
            if not path.startswith("materials/"):
                path = f"materials/{path}"
            materials.append(with_extension(path, ".vmt"))
        elif key in TEXTURE_KEYS:
            path = normalise(value)
            if path and path not in SKIP_TEXTURE_VALUES and not path.startswith("_"):
                if not path.startswith("materials/"):
                    path = f"materials/{path}"
                textures.append(with_extension(path, ".vtf"))
    return materials, textures


def find_tf_dir(requested: Path | None) -> Path:
    candidates = []
    if requested:
        candidates.append(requested)
    environment_path = os.environ.get("TF2_DIR")
    if environment_path:
        candidates.append(Path(environment_path))
    candidates.extend(
        [
            Path(r"C:\Program Files (x86)\Steam\steamapps\common\Team Fortress 2\tf"),
            Path(r"C:\Program Files\Steam\steamapps\common\Team Fortress 2\tf"),
            Path(r"D:\SteamLibrary\steamapps\common\Team Fortress 2\tf"),
            Path(r"E:\SteamLibrary\steamapps\common\Team Fortress 2\tf"),
        ]
    )
    for candidate in candidates:
        if (candidate / "tf2_misc_dir.vpk").is_file() and (candidate / "tf2_textures_dir.vpk").is_file():
            return candidate.resolve()

    if requested:
        raise FileNotFoundError(f"หา tf2_misc_dir.vpk และ tf2_textures_dir.vpk ไม่เจอใน {requested}")
    entered = input("วาง path โฟลเดอร์ Team Fortress 2\\tf แล้วกด Enter: ").strip().strip('"')
    return find_tf_dir(Path(entered))


def extract(args):
    tf_dir = find_tf_dir(args.tf_dir)
    bsp_path = args.bsp.resolve()
    output_dir = args.output.resolve()
    zip_path = output_dir.parent / f"{output_dir.name}.zip"

    print(f"[1/5] TF2: {tf_dir}")
    print(f"[2/5] อ่านรายการ asset จาก {bsp_path.name}...")
    materials, models, static_instances, embedded = referenced_map_assets(bsp_path)
    print(f"      {len(materials)} world materials, {len(models)} models, {sum(static_instances.values())} prop instances")

    archive_paths = [tf_dir / "tf2_textures_dir.vpk", tf_dir / "tf2_misc_dir.vpk"]
    print("[3/5] เปิด VPK index...")
    catalog = AssetCatalog(embedded, archive_paths)

    if output_dir.exists():
        shutil.rmtree(output_dir)
    output_dir.mkdir(parents=True)

    extracted = set()
    missing = set()
    total_bytes = 0

    def save(path: str, required=False) -> bytes | None:
        nonlocal total_bytes
        key = normalise(path)
        if key in extracted:
            target = output_dir / PurePosixPath(key)
            return target.read_bytes() if target.is_file() else None
        try:
            data = catalog.read(key)
        except FileNotFoundError:
            raise
        if data is None:
            if required:
                missing.add(key)
            return None
        target = output_dir / PurePosixPath(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        extracted.add(key)
        total_bytes += len(data)
        return data

    print("[4/5] ดึง models, materials และ texture dependencies...")
    material_queue = deque(sorted(materials))
    queued_materials = set(material_queue)

    for model_path in sorted(models):
        model_base = str(PurePosixPath(model_path).with_suffix(""))
        mdl_data = None
        for extension in MODEL_SIDECARS:
            asset_path = f"{model_base}{extension}"
            data = save(asset_path, required=extension in {".mdl", ".vvd", ".dx90.vtx"})
            if extension == ".mdl":
                mdl_data = data
        if mdl_data:
            for material in mdl_materials(mdl_data):
                if material not in queued_materials:
                    material_queue.append(material)
                    queued_materials.add(material)

    processed_materials = set()
    while material_queue:
        material = normalise(material_queue.popleft())
        if material in processed_materials:
            continue
        processed_materials.add(material)
        data = save(material, required=True)
        if not data:
            continue
        included_materials, textures = vmt_dependencies(data)
        for included in included_materials:
            if included not in processed_materials:
                material_queue.append(included)
        for texture in textures:
            save(texture, required=True)

    manifest = {
        "map": bsp_path.name,
        "tf2Directory": str(tf_dir),
        "assetCount": len(extracted),
        "uncompressedBytes": total_bytes,
        "worldMaterialCount": len(materials),
        "modelCount": len(models),
        "staticPropInstances": sum(static_instances.values()),
        "models": sorted(models),
        "staticPropUsage": dict(static_instances.most_common()),
        "missing": sorted(missing),
        "files": sorted(extracted),
    }
    (output_dir / "asset_manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("[5/5] สร้าง ZIP...")
    if zip_path.exists():
        zip_path.unlink()
    shutil.make_archive(str(zip_path.with_suffix("")), "zip", root_dir=output_dir)
    print()
    print("เสร็จแล้ว!")
    print(f"  ไฟล์: {zip_path}")
    print(f"  ขนาด: {zip_path.stat().st_size / 1024 / 1024:.1f} MiB")
    print(f"  ดึงได้: {len(extracted)} files ({total_bytes / 1024 / 1024:.1f} MiB ก่อนบีบอัด)")
    print(f"  หาไม่เจอ: {len(missing)} files")
    if missing:
        print("  รายการที่หาไม่เจออยู่ใน asset_manifest.json (บางไฟล์เป็น optional/engine-generated)")
    print("\nส่ง ZIP นี้ในแชตได้เลย ไม่ต้อง commit asset ของ Valve ขึ้น public GitHub")


def main():
    parser = argparse.ArgumentParser(description="Extract TF2 dependencies for Gorge Reborn")
    parser.add_argument("--tf-dir", type=Path, help="path to Team Fortress 2/tf")
    parser.add_argument("--bsp", type=Path, default=Path("cp_gorge_reborn_rc3c.bsp"))
    parser.add_argument("--output", type=Path, default=Path("tf2_assets_for_gorge"))
    args = parser.parse_args()
    try:
        extract(args)
    except Exception as error:
        print(f"\nผิดพลาด: {error}")
        raise SystemExit(1) from error


if __name__ == "__main__":
    main()
