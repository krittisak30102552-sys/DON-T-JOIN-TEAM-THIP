#!/usr/bin/env python3
"""Convert a Source Engine BSP into the compact triangle stream used by the web game.

The original BSP remains the source of truth. This exporter intentionally bakes only
brush/displacement geometry and lightmap colours: stock TF2 textures and models are
not distributed inside most .bsp files.
"""

from __future__ import annotations

import argparse
import json
import math
import struct
from collections import defaultdict
from pathlib import Path

import bsp_tool

SOURCE_UNIT_METRES = 0.0254


def source_to_web(position, offset=(0.0, 0.0, 0.0)):
    """Source is Z-up. Three.js is Y-up; this transform preserves handedness."""
    x = float(position.x) + offset[0]
    y = float(position.y) + offset[1]
    z = float(position.z) + offset[2]
    return (x * SOURCE_UNIT_METRES, z * SOURCE_UNIT_METRES, -y * SOURCE_UNIT_METRES)


def material_category(name: str) -> str:
    value = name.lower()
    if "water" in value:
        return "water"
    if "glass" in value:
        return "glass"
    if "grass" in value or "nature/ground" in value:
        return "grass"
    if any(token in value for token in ("dirt", "rock", "gravel", "sand")):
        return "earth"
    if "brick" in value:
        return "brick"
    if any(token in value for token in ("metal", "ibeam", "grate", "hazard")):
        return "metal"
    if any(token in value for token in ("tile", "floorplate")):
        return "tile"
    if any(token in value for token in ("wood", "plank")):
        return "wood"
    if any(token in value for token in ("light", "white00")):
        return "light"
    if any(token in value for token in ("sign", "overlay", "no_entry", "arrow", "number")):
        return "sign"
    if any(token in value for token in ("concrete", "computerwall", "plasticwall")):
        return "concrete"
    return "default"


def tool_policy(name: str) -> str:
    """Return visible, collision, or skip for a Source tool material."""
    value = name.lower()
    if not value.startswith("tools/"):
        return "visible"
    if any(token in value for token in ("trigger", "areaportal", "hint", "skip", "blockbullets")):
        return "skip"
    # nodraw, player clips and sky seal the playable world but should not render.
    return "collision"


def byte_colour(bsp, face, uv, reflectivity, category: str, lighting: bytes):
    if category == "light":
        return (255, 244, 210)

    if face.light_offset < 0 or not lighting:
        light = (0.78, 0.78, 0.82)
    else:
        width = max(1, int(face.lightmap.size.x) + 1)
        height = max(1, int(face.lightmap.size.y) + 1)
        x = min(width - 1, max(0, round(float(uv.x) * (width - 1))))
        y = min(height - 1, max(0, round(float(uv.y) * (height - 1))))
        sample = int(face.light_offset) + (y * width + x) * 4
        if sample + 4 <= len(lighting):
            red, green, blue, exponent = struct.unpack_from("BBBb", lighting, sample)
            linear = [channel * (2.0**exponent) / 255.0 for channel in (red, green, blue)]
            # The RGBExp32 samples are linear. Exposure + gamma approximates Source's
            # display path without shipping a lightmap atlas to the browser.
            light = tuple(min(1.0, max(0.12, value * 3.0)) ** (1.0 / 2.2) for value in linear)
        else:
            light = (0.72, 0.72, 0.76)

    reflected = [float(reflectivity.r), float(reflectivity.g), float(reflectivity.b)]
    if category in {"glass", "water"}:
        reflected = [max(value, 0.32) for value in reflected]

    colour = []
    for index in range(3):
        # Preserve each Source material's relative brightness while procedural web
        # textures provide the broad material look.
        response = min(1.18, max(0.46, (max(reflected[index], 0.025) / 0.45) ** 0.32))
        colour.append(round(255 * min(1.0, light[index] * response)))
    return tuple(colour)


def entity_offset(entity):
    raw = entity.get("origin", "0 0 0") if entity else "0 0 0"
    try:
        values = tuple(float(value) for value in raw.split())
        return values if len(values) == 3 else (0.0, 0.0, 0.0)
    except (TypeError, ValueError):
        return (0.0, 0.0, 0.0)


def add_model_faces(bsp, model_index, visible, collision, lighting, offset=(0.0, 0.0, 0.0)):
    model = bsp.MODELS[model_index]
    first = int(model.first_face)
    last = first + int(model.num_faces)

    for face_index in range(first, last):
        face = bsp.FACES[face_index]
        texture_info = bsp.TEXTURE_INFO[face.texture_info]
        texture_data = bsp.TEXTURE_DATA[texture_info.texture_data]
        texture_name = bsp.TEXTURE_DATA_STRING_DATA[texture_data.name_index]
        policy = tool_policy(texture_name)
        if policy == "skip":
            continue

        category = material_category(texture_name)
        mesh = (
            bsp.displacement_mesh(face_index)
            if face.displacement_info != -1
            else bsp.face_mesh(face_index)
        )
        target = visible[category] if policy == "visible" else collision

        for polygon in mesh.polygons:
            vertices = polygon.vertices
            for index in range(1, len(vertices) - 1):
                for vertex in (vertices[0], vertices[index], vertices[index + 1]):
                    position = source_to_web(vertex.position, offset)
                    colour = byte_colour(
                        bsp,
                        face,
                        vertex.uv1,
                        texture_data.reflectivity,
                        category,
                        lighting,
                    )
                    target.append((position, (float(vertex.uv0.x), float(vertex.uv0.y)), colour))


def export_map(source: Path, output_dir: Path):
    bsp = bsp_tool.load_bsp(str(source.resolve()))
    if bsp.file_magic != b"VBSP":
        raise ValueError(f"{source} is not a Valve Source BSP")

    lighting_lump = getattr(bsp, "LIGHTING_HDR", None) or getattr(bsp, "LIGHTING", None)
    lighting = bytes(lighting_lump) if lighting_lump is not None else b""

    visible = defaultdict(list)
    collision = []
    add_model_faces(bsp, 0, visible, collision, lighting)

    # Add genuinely static brush entities. Doors and gameplay triggers are omitted so
    # a standalone explorer cannot get trapped behind Source I/O-controlled geometry.
    static_classes = {"func_brush", "func_detail"}
    for model_index in range(1, len(bsp.MODELS)):
        matches = bsp.ENTITIES.search(model=f"*{model_index}")
        entity = matches[0] if matches else None
        if entity and entity.get("classname") in static_classes:
            add_model_faces(
                bsp,
                model_index,
                visible,
                collision,
                lighting,
                entity_offset(entity),
            )

    category_order = [
        "concrete",
        "metal",
        "earth",
        "grass",
        "brick",
        "tile",
        "wood",
        "sign",
        "default",
        "light",
        "glass",
        "water",
    ]
    ordered = []
    groups = []
    for category in category_order:
        vertices = visible.get(category, [])
        if not vertices:
            continue
        groups.append({"start": len(ordered), "count": len(vertices), "material": category})
        ordered.extend(vertices)
    for category in sorted(set(visible) - set(category_order)):
        vertices = visible[category]
        groups.append({"start": len(ordered), "count": len(vertices), "material": category})
        ordered.extend(vertices)

    visible_count = len(ordered)
    ordered.extend(collision)
    vertex_count = len(ordered)

    positions = bytearray()
    uvs = bytearray()
    colours = bytearray()
    for position, uv, colour in ordered:
        positions.extend(struct.pack("<3f", *position))
        uvs.extend(struct.pack("<2f", *uv))
        colours.extend(struct.pack("<3B", *colour))

    binary = positions + uvs + colours
    output_dir.mkdir(parents=True, exist_ok=True)
    map_name = source.stem
    binary_path = output_dir / f"{map_name}.bin"
    metadata_path = output_dir / f"{map_name}.json"
    binary_path.write_bytes(binary)

    team_starts = [
        entity
        for entity in bsp.ENTITIES.search(classname="info_player_teamspawn")
        if entity.get("StartDisabled", "0") != "1"
    ]
    starts = team_starts or bsp.ENTITIES.search(classname="info_player_start")
    spawn_entity = starts[0] if starts else {"origin": "0 0 64", "angles": "0 0 0"}
    spawn_source = tuple(float(value) for value in spawn_entity.get("origin", "0 0 64").split())
    spawn = source_to_web(type("Point", (), dict(zip(("x", "y", "z"), spawn_source)))())
    angles = [float(value) for value in spawn_entity.get("angles", "0 0 0").split()]

    world = bsp.MODELS[0].bounds
    bounds_source = (world.mins, world.maxs)
    bounds_points = [source_to_web(point) for point in bounds_source]
    bounds = {
        "min": [min(bounds_points[0][i], bounds_points[1][i]) for i in range(3)],
        "max": [max(bounds_points[0][i], bounds_points[1][i]) for i in range(3)],
    }

    metadata = {
        "format": "bsp-web-triangles",
        "version": 1,
        "name": map_name,
        "source": source.name,
        "bspVersion": bsp.version,
        "mapRevision": bsp.revision,
        "scale": SOURCE_UNIT_METRES,
        "vertexCount": vertex_count,
        "visibleVertexCount": visible_count,
        "collisionOnlyVertexCount": len(collision),
        "attributes": {
            "position": {"offset": 0, "count": vertex_count, "type": "float32", "size": 3},
            "uv": {"offset": len(positions), "count": vertex_count, "type": "float32", "size": 2},
            "color": {
                "offset": len(positions) + len(uvs),
                "count": vertex_count,
                "type": "uint8",
                "size": 3,
                "normalized": True,
            },
        },
        "groups": groups,
        "spawn": {"position": list(spawn), "yaw": math.radians(angles[1] - 90.0)},
        "bounds": bounds,
        "stats": {
            "faces": int(bsp.MODELS[0].num_faces),
            "triangles": vertex_count // 3,
            "visibleTriangles": visible_count // 3,
            "entities": len(bsp.ENTITIES),
        },
    }
    metadata_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    print(f"Exported {metadata['stats']['visibleTriangles']:,} visible triangles")
    print(f"Added {metadata['stats']['triangles'] - metadata['stats']['visibleTriangles']:,} collision-only triangles")
    print(f"Wrote {binary_path} ({len(binary) / 1024 / 1024:.2f} MiB)")
    print(f"Wrote {metadata_path}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("--output", type=Path, default=Path("public/maps"))
    args = parser.parse_args()
    export_map(args.source, args.output)


if __name__ == "__main__":
    main()
