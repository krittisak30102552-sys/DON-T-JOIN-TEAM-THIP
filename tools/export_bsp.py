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
from bsp_tool.valve import decompress as valve_decompress

SOURCE_UNIT_METRES = 0.0254


def source_to_web(position, offset=(0.0, 0.0, 0.0)):
    """Source is Z-up. Three.js is Y-up; this transform preserves handedness."""
    x = float(position.x) + offset[0]
    y = float(position.y) + offset[1]
    z = float(position.z) + offset[2]
    return (x * SOURCE_UNIT_METRES, z * SOURCE_UNIT_METRES, -y * SOURCE_UNIT_METRES)


def material_path(name: str) -> str:
    value = name.replace("\\", "/").strip().lower()
    if value.startswith("materials/"):
        value = value[len("materials/") :]
    if value.endswith(".vmt"):
        value = value[:-4]
    return f"materials/{value}.vmt"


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


def display_light(linear):
    """Apply the same compact Source-like exposure curve to all baked lighting."""
    return tuple(min(1.0, max(0.12, value * 3.0)) ** (1.0 / 2.2) for value in linear)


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
            light = display_light(linear)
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


def add_model_faces(
    bsp,
    model_index,
    visible,
    collision,
    lighting,
    offset=(0.0, 0.0, 0.0),
    excluded_faces=frozenset(),
):
    model = bsp.MODELS[model_index]
    first = int(model.first_face)
    last = first + int(model.num_faces)

    for face_index in range(first, last):
        # Geometry inside a Source 3D-skybox room is rendered from sky_camera,
        # not at its compiled coordinates in the playable world.
        if face_index in excluded_faces:
            continue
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
        target = visible[(category, material_path(texture_name))] if policy == "visible" else collision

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


def source_prop_matrix(origin, pitch: float, yaw: float, roll: float):
    """Source QAngle matrix transformed into Three.js Y-up coordinates."""
    pitch, yaw, roll = map(math.radians, (pitch, yaw, roll))
    sp, cp = math.sin(pitch), math.cos(pitch)
    sy, cy = math.sin(yaw), math.cos(yaw)
    sr, cr = math.sin(roll), math.cos(roll)

    # Source AngleMatrix: columns are forward, left and up.
    source_rotation = [
        [cp * cy, sr * sp * cy - cr * sy, cr * sp * cy + sr * sy],
        [cp * sy, sr * sp * sy + cr * cy, cr * sp * sy - sr * cy],
        [-sp, sr * cp, cr * cp],
    ]
    basis = [[1, 0, 0], [0, 0, 1], [0, -1, 0]]
    basis_inverse = [[basis[column][row] for column in range(3)] for row in range(3)]

    def multiply(left, right):
        return [
            [sum(left[row][k] * right[k][column] for k in range(3)) for column in range(3)]
            for row in range(3)
        ]

    rotation = multiply(multiply(basis, source_rotation), basis_inverse)
    position = (
        float(origin[0]) * SOURCE_UNIT_METRES,
        float(origin[2]) * SOURCE_UNIT_METRES,
        -float(origin[1]) * SOURCE_UNIT_METRES,
    )
    # Matrix4.fromArray() expects column-major values.
    values = [
        rotation[0][0], rotation[1][0], rotation[2][0], 0,
        rotation[0][1], rotation[1][1], rotation[2][1], 0,
        rotation[0][2], rotation[1][2], rotation[2][2], 0,
        position[0], position[1], position[2], 1,
    ]
    return [round(value, 6) for value in values]


def leaf_index_at(bsp, origin):
    """Follow model 0's BSP tree to find the leaf containing a Source point."""
    node_index = int(bsp.MODELS[0].node)
    while node_index >= 0:
        node = bsp.NODES[node_index]
        plane = bsp.PLANES[node.plane]
        distance = (
            float(plane.normal.x) * origin[0]
            + float(plane.normal.y) * origin[1]
            + float(plane.normal.z) * origin[2]
            - float(plane.distance)
        )
        node_index = int(node.children[0 if distance >= 0 else 1])
    return -node_index - 1


class LeafAmbientSampler:
    """Interpolate VRAD's per-leaf ambient cubes for static and dynamic props."""

    # Source cube faces are +X, -X, +Y, -Y, +Z, -Z. The web transform maps
    # Source +Z to web +Y and Source -Y to web +Z.
    SOURCE_TO_WEB_SIDES = (0, 1, 4, 5, 3, 2)
    DEFAULT_CUBE = tuple([round(255 * value) for value in display_light((0.18, 0.18, 0.20))] * 6)

    def __init__(self, bsp):
        self.bsp = bsp
        self.indices = getattr(bsp, "LEAF_AMBIENT_INDEX_HDR", None) or getattr(
            bsp, "LEAF_AMBIENT_INDEX", None
        )
        lighting = getattr(bsp, "LEAF_AMBIENT_LIGHTING_HDR", None) or getattr(
            bsp, "LEAF_AMBIENT_LIGHTING", None
        )
        self.lighting = bytes(lighting) if lighting is not None else b""
        self.cache = {}

    def samples_for_leaf(self, leaf_index):
        original = leaf_index
        seen = set()
        while self.indices and 0 <= leaf_index < len(self.indices) and leaf_index not in seen:
            seen.add(leaf_index)
            ambient_index = self.indices[leaf_index]
            count = int(ambient_index.num_samples)
            if count > 0:
                break
            # VRAD stores a reference to the nearest illuminated leaf here when this
            # leaf has no samples of its own.
            leaf_index = int(ambient_index.first_sample)
        else:
            self.cache[original] = ()
            return ()

        if leaf_index in self.cache:
            samples = self.cache[leaf_index]
            self.cache[original] = samples
            return samples

        leaf = self.bsp.LEAVES[leaf_index]
        first = int(ambient_index.first_sample)
        samples = []
        for sample_index in range(first, first + count):
            offset = sample_index * 28
            if offset + 28 > len(self.lighting):
                break
            cube = []
            for side in range(6):
                red, green, blue, exponent = struct.unpack_from("BBBb", self.lighting, offset + side * 4)
                # Ambient cubes are stored from world-space vectors, unlike lightmap
                # texels whose mantissas are normalised by 255.
                cube.append(tuple(channel * (2.0**exponent) for channel in (red, green, blue)))
            x, y, z = struct.unpack_from("3B", self.lighting, offset + 24)
            fractions = (x / 255.0, y / 255.0, z / 255.0)
            position = tuple(
                float(getattr(leaf.mins, axis))
                + (float(getattr(leaf.maxs, axis)) - float(getattr(leaf.mins, axis))) * fraction
                for axis, fraction in zip("xyz", fractions)
            )
            samples.append((position, cube))
        samples = tuple(samples)
        self.cache[leaf_index] = samples
        self.cache[original] = samples
        return samples

    def sample(self, origin):
        if not self.indices or not self.lighting:
            return self.DEFAULT_CUBE
        samples = self.samples_for_leaf(leaf_index_at(self.bsp, origin))
        if not samples:
            return self.DEFAULT_CUBE

        combined = [[0.0, 0.0, 0.0] for _side in range(6)]
        total = 0.0
        for position, cube in samples:
            distance_squared = sum((position[index] - origin[index]) ** 2 for index in range(3))
            weight = 1.0 / (distance_squared + 1.0)
            total += weight
            for side in range(6):
                for channel in range(3):
                    combined[side][channel] += cube[side][channel] * weight
        if total <= 0:
            return self.DEFAULT_CUBE

        encoded = []
        for source_side in self.SOURCE_TO_WEB_SIDES:
            colour = display_light(tuple(value / total for value in combined[source_side]))
            encoded.extend(round(255 * value) for value in colour)
        return tuple(encoded)


def skybox_data(bsp):
    cameras = bsp.ENTITIES.search(classname="sky_camera")
    if not cameras:
        return None

    camera = cameras[0]
    try:
        origin = tuple(float(value) for value in camera.get("origin", "0 0 0").split())
        scale = float(camera.get("scale", "16"))
        if len(origin) != 3 or scale <= 0:
            return None
    except (TypeError, ValueError):
        return None

    leaf_index = leaf_index_at(bsp, origin)
    cluster = int(bsp.LEAVES[leaf_index].cluster)
    if cluster < 0:
        return None

    # These faces seal the miniature skybox room. They must not be visible or
    # collide at their raw BSP coordinates in the playable world.
    faces = set()
    for leaf in bsp.LEAVES:
        if int(leaf.cluster) != cluster:
            continue
        first = int(leaf.first_leaf_face)
        last = first + int(leaf.num_leaf_faces)
        faces.update(int(index) for index in bsp.LEAF_FACES[first:last])

    origin_web = (
        origin[0] * SOURCE_UNIT_METRES,
        origin[2] * SOURCE_UNIT_METRES,
        -origin[1] * SOURCE_UNIT_METRES,
    )
    return {
        "origin_source": origin,
        "origin_web": origin_web,
        "scale": scale,
        "cluster": cluster,
        "faces": faces,
    }


def static_prop_data(source: Path, bsp):
    data = source.read_bytes()
    game_offset, game_length = struct.unpack_from("<ii", data, 8 + 35 * 16)
    game_lump = data[game_offset : game_offset + game_length]
    if len(game_lump) < 4:
        return [], []

    count = struct.unpack_from("<I", game_lump, 0)[0]
    for index in range(count):
        header = 4 + index * 16
        lump_id, _flags, version, absolute_offset, length = struct.unpack_from(
            "<IHHii", game_lump, header
        )
        name = struct.pack("<I", lump_id)[::-1].decode("ascii", "ignore")
        if name != "sprp" or length <= 0:
            continue
        raw = data[absolute_offset : absolute_offset + length]
        if raw.startswith(b"LZMA"):
            raw = valve_decompress(raw)
        lump_class = bsp.branch.GAME_LUMP_CLASSES["sprp"][version]
        sprp = lump_class.from_bytes(raw)
        instances = []
        for prop in sprp.props:
            # bsp_tool maps raw pitch/yaw/roll floats to y/z/x.
            pitch = float(prop.angles.y)
            yaw = float(prop.angles.z)
            roll = float(prop.angles.x)
            origin = (float(prop.origin.x), float(prop.origin.y), float(prop.origin.z))
            lighting_origin = origin
            if int(prop.flags) & 0x2:
                lighting_origin = (
                    float(prop.lighting_origin.x),
                    float(prop.lighting_origin.y),
                    float(prop.lighting_origin.z),
                )
            instances.append(
                (
                    sprp.model_names[prop.name_index].replace("\\", "/").lower(),
                    int(prop.skin),
                    source_prop_matrix(origin, pitch, yaw, roll),
                    origin,
                    int(prop.solid_mode) != 0,
                    None,
                    lighting_origin,
                )
            )
        return [name.replace("\\", "/").lower() for name in sprp.model_names], instances
    return [], []


def source_angle_direction(raw: str):
    try:
        pitch, yaw, _roll = (math.radians(float(value)) for value in raw.split())
    except (TypeError, ValueError):
        return (0.0, 0.0, 1.0)
    cosine = math.cos(pitch)
    return (cosine * math.cos(yaw), cosine * math.sin(yaw), -math.sin(pitch))


def door_motion(bsp, entity):
    model = entity.get("model", "")
    if not model.startswith("*"):
        return None
    try:
        bounds = bsp.MODELS[int(model[1:])].bounds
        size = (
            float(bounds.maxs.x - bounds.mins.x),
            float(bounds.maxs.y - bounds.mins.y),
            float(bounds.maxs.z - bounds.mins.z),
        )
        direction = source_angle_direction(entity.get("movedir", "0 0 0"))
        lip = float(entity.get("lip", "0"))
        distance = max(1.0, sum(abs(direction[i]) * size[i] for i in range(3)) - lip)
        source_offset = tuple(direction[i] * distance for i in range(3))
        offset = (
            source_offset[0] * SOURCE_UNIT_METRES,
            source_offset[2] * SOURCE_UNIT_METRES,
            -source_offset[1] * SOURCE_UNIT_METRES,
        )
        speed = max(1.0, float(entity.get("speed", "100"))) * SOURCE_UNIT_METRES
    except (AttributeError, IndexError, TypeError, ValueError):
        return None
    return {"offset": offset, "speed": speed}


def door_links(bsp):
    by_name = {}
    by_prop = {}
    for entity in bsp.ENTITIES.search(classname="func_door"):
        name = entity.get("targetname", "")
        motion = door_motion(bsp, entity)
        if not name or not motion:
            continue
        by_name[name] = motion
        values = entity.get("OnOpen", [])
        if isinstance(values, str):
            values = [values]
        for value in values:
            target = value.split(",", 1)[0]
            if target:
                by_prop[target] = motion
    return by_name, by_prop


def grouped_instances(instances):
    grouped = defaultdict(lambda: {"matrices": [], "collision_matrices": [], "ambient": []})
    doors = []
    for model, skin, matrix, _origin, solid, door, _lighting_origin, ambient in instances:
        values = grouped[(model, skin)]
        instance_index = len(values["matrices"]) // 16
        values["matrices"].extend(matrix)
        values["ambient"].extend(ambient)
        if solid:
            values["collision_matrices"].extend(matrix)
        if door:
            doors.append(
                {
                    "model": model,
                    "skin": skin,
                    "instance": instance_index,
                    "offset": [round(value, 6) for value in door["offset"]],
                    "speed": round(door["speed"], 6),
                }
            )
    groups = [
        {
            "model": model,
            "skin": skin,
            "matrices": values["matrices"],
            "collisionMatrices": values["collision_matrices"],
            "ambient": values["ambient"],
        }
        for (model, skin), values in sorted(grouped.items())
    ]
    return groups, doors


def prop_groups(source: Path, bsp, skybox):
    _models, instances = static_prop_data(source, bsp)
    doors_by_name, doors_by_prop = door_links(bsp)
    ambient_sampler = LeafAmbientSampler(bsp)

    # A few respawn-room panels were compiled as static props despite using the same
    # sliding-door model. Keep the standalone explorer traversable by treating those
    # panels as ordinary upward-opening TF2 doors too.
    fallback_door = {"offset": (0.0, 3.0, 0.0), "speed": 300 * SOURCE_UNIT_METRES}
    instances = [
        (*instance[:5], fallback_door, instance[6])
        if instance[5] is None and "/door_slide" in instance[0] and instance[0].endswith("_door.mdl")
        else instance
        for instance in instances
    ]

    lighting_origins = {
        entity.get("targetname", ""): entity_offset(entity)
        for entity in bsp.ENTITIES.search(classname="info_lighting")
        if entity.get("targetname")
    }

    # Dynamic/physics props are still displayed in their compiled start position.
    for entity in bsp.ENTITIES:
        model = entity.get("model", "").replace("\\", "/").lower()
        if not model.endswith(".mdl"):
            continue
        try:
            origin = tuple(float(value) for value in entity.get("origin", "0 0 0").split())
            angles = tuple(float(value) for value in entity.get("angles", "0 0 0").split())
            if len(origin) != 3 or len(angles) != 3:
                continue
            skin = int(entity.get("skin", "0"))
            solid = int(entity.get("solid", "0")) != 0
        except (TypeError, ValueError):
            continue
        parent = entity.get("parentname", "").split(",", 1)[0]
        target = entity.get("targetname", "")
        door = doors_by_name.get(parent) or doors_by_prop.get(target)
        if door is None and "/door_slide" in model and model.endswith("_door.mdl"):
            door = fallback_door
        lighting_origin = lighting_origins.get(entity.get("lightingorigin", ""), origin)
        instances.append(
            (model, skin, source_prop_matrix(origin, *angles), origin, solid, door, lighting_origin)
        )

    # Bake the same VRAD ambient cube that Source samples for vertex-lit props. This
    # removes the global-light mismatch that made nearby objects alternately black or
    # overexposed while the world geometry used BSP lightmaps.
    instances = [(*instance, ambient_sampler.sample(instance[6])) for instance in instances]

    main_instances = []
    sky_instances = []
    for instance in instances:
        leaf = bsp.LEAVES[leaf_index_at(bsp, instance[3])]
        if skybox and int(leaf.cluster) == skybox["cluster"]:
            sky_instances.append(instance)
        else:
            main_instances.append(instance)

    main_groups, main_doors = grouped_instances(main_instances)
    sky_groups, _sky_doors = grouped_instances(sky_instances)
    return (
        main_groups,
        len(main_instances),
        main_doors,
        sky_groups,
        len(sky_instances),
    )


def export_map(source: Path, output_dir: Path):
    bsp = bsp_tool.load_bsp(str(source.resolve()))
    if bsp.file_magic != b"VBSP":
        raise ValueError(f"{source} is not a Valve Source BSP")

    lighting_lump = getattr(bsp, "LIGHTING_HDR", None) or getattr(bsp, "LIGHTING", None)
    lighting = bytes(lighting_lump) if lighting_lump is not None else b""

    visible = defaultdict(list)
    collision = []
    skybox = skybox_data(bsp)
    skybox_faces = skybox["faces"] if skybox else frozenset()
    add_model_faces(
        bsp,
        0,
        visible,
        collision,
        lighting,
        excluded_faces=skybox_faces,
    )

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
    category_rank = {category: index for index, category in enumerate(category_order)}
    ordered = []
    groups = []
    material_keys = sorted(
        visible,
        key=lambda key: (category_rank.get(key[0], len(category_rank)), key[1]),
    )
    for category, source_material in material_keys:
        vertices = visible[(category, source_material)]
        groups.append(
            {
                "start": len(ordered),
                "count": len(vertices),
                "material": source_material,
                "category": category,
            }
        )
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
    props, prop_count, doors, sky_props, sky_prop_count = prop_groups(source, bsp, skybox)
    skybox_metadata = None
    if skybox:
        skybox_metadata = {
            "origin": list(skybox["origin_web"]),
            "scale": skybox["scale"],
            "cluster": skybox["cluster"],
            "groups": sky_props,
            "instanceCount": sky_prop_count,
            "excludedWorldFaces": len(skybox_faces),
        }

    metadata = {
        "format": "bsp-web-triangles",
        "version": 5,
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
        "props": {"groups": props, "instanceCount": prop_count, "doors": doors},
        "skybox": skybox_metadata,
        "spawn": {"position": list(spawn), "yaw": math.radians(angles[1] - 90.0)},
        "bounds": bounds,
        "stats": {
            "faces": int(bsp.MODELS[0].num_faces),
            "triangles": vertex_count // 3,
            "visibleTriangles": visible_count // 3,
            "entities": len(bsp.ENTITIES),
        },
    }
    metadata_path.write_text(json.dumps(metadata, separators=(",", ":")), encoding="utf-8")
    print(f"Exported {metadata['stats']['visibleTriangles']:,} visible triangles")
    collision_triangles = metadata["stats"]["triangles"] - metadata["stats"]["visibleTriangles"]
    print(f"Added {collision_triangles:,} collision-only triangles")
    print(f"Linked {len(doors):,} moving door props to Source func_door entities")
    if skybox:
        print(
            f"Separated {len(skybox_faces):,} skybox faces and "
            f"{sky_prop_count:,} skybox props from the playable world"
        )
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
