"""Run with blender --background --python scripts/blender/generate_f16_bridge.py."""

import json
from pathlib import Path

import bpy
from mathutils import Vector


vertices, faces, colors = [], [], []
root = Path(__file__).resolve().parents[2]
spec = json.loads((root / "src/components/games/f16/bridgeSpan.json").read_text())


def beam(start, end, depth, width, color):
    a, b = Vector(start), Vector(end)
    axis = (b - a).normalized()
    lateral = Vector((0, 0, width / 2))
    normal = lateral.normalized().cross(axis) * (depth / 2)
    i = len(vertices)
    for center in (a, b):
        for offset in (normal + lateral, -normal + lateral, -normal - lateral, normal - lateral):
            x, y, z = center + offset
            vertices.append((x, -z, y))
    faces.extend(tuple(i + j for j in indices) for indices in (
        (3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4),
        (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7),
    ))
    colors.extend([color] * 6)


def span(y, z, depth, width, color):
    half_length = spec["halfLength"]
    beam((-half_length, y, z), (half_length, y, z), depth, width, color)


def column(x, z, levels, color):
    i = len(vertices)
    for y, width, depth in levels:
        vertices.extend((x + a * width / 2, -z - b * depth / 2, y)
                        for a, b in ((1, 1), (1, -1), (-1, -1), (-1, 1)))
    faces.append(tuple(i + j for j in (3, 2, 1, 0)))
    for level in range(len(levels) - 1):
        base = i + level * 4
        for j in range(4):
            k = (j + 1) % 4
            faces.append((base + j, base + k, base + k + 4, base + j + 4))
    faces.append(tuple(i + (len(levels) - 1) * 4 + j for j in range(4)))
    colors.extend([color] * (2 + (len(levels) - 1) * 4))


bpy.ops.wm.read_factory_settings(use_empty=True)
concrete = (0.33, 0.31, 0.26)
steel = (0.14, 0.20, 0.23)
trim = (0.32, 0.38, 0.35)
asphalt = (0.083, 0.079, 0.071)
paint = (0.61, 0.59, 0.49)
stay = (0.50, 0.58, 0.57)
span(29.2, 0, 2.4, 26, concrete)
span(30.49, 0, 0.18, 26, asphalt)
for x in (-80, 0, 80):
    column(x, 0, [(30.58, 0.16, 23), (30.61, 0.16, 23)], steel)
for side in (-1, 1):
    for x in range(-76, 77, 8):
        beam((x, 30.604, side * 7.5), (x + 3.7, 30.604, side * 7.5), 0.009, 0.12, paint)
    x = side * spec["pylonX"]
    cross_y, cross_h, cross_w = (spec[k] for k in ("crossY", "crossHeight", "crossWidth"))
    column(x, 0, [(cross_y - cross_h / 2, cross_w, 2 * spec["pylonZ"]),
                  (cross_y + cross_h / 2, cross_w, 2 * spec["pylonZ"])], steel)
    for edge in (-1, 1):
        z = edge * spec["pylonZ"]
        column(x, z, spec["pierLevels"], concrete)
        column(x, z, spec["legLevels"], steel)
        for height, anchor in spec["stays"]:
            beam((x, height, z), (side * anchor, 30.6, z), spec["stayDepth"], spec["stayDepth"], stay)

railings = spec["railings"]
posts = railings["posts"]
for side in (-1, 1):
    for z in (5.8, 10.9):
        span(27.15, side * z, 1.7, 0.32, steel)
        span(26.34, side * z, 0.16, 0.91, trim)
    z = side * railings["offset"]
    for rail, color in zip(railings["rails"], (trim, steel)):
        span(rail["y"], z, rail["h"], rail["d"], color)
    for x in range(-posts["halfRun"], posts["halfRun"] + 1, posts["spacing"]):
        beam((x, posts["base"], z), (x, posts["top"], z), posts["w"], posts["d"], steel)
    z = side * 12.5
    for x in range(-75, 76, 15):
        beam((x, 30.6, z), (x, 35.6, z), 0.26, 0.39, steel)
        beam((x, 35.4, z), (x + 0.72, 35.4, z), 0.20, 0.52, trim)

mesh = bpy.data.meshes.new("Canal span")
mesh.from_pydata(vertices, [], faces)
mesh.update()
attribute = mesh.color_attributes.new(name="Bridge paint", type="FLOAT_COLOR", domain="CORNER")
for face, color in zip(mesh.polygons, colors):
    for loop in face.loop_indices:
        attribute.data[loop].color = (*color, 1)

surface = bpy.data.materials.new("Concrete, asphalt and painted steel")
surface.use_nodes = True
shader = surface.node_tree.nodes.get("Principled BSDF")
shader.inputs["Roughness"].default_value = 0.82
attribute_node = surface.node_tree.nodes.new("ShaderNodeVertexColor")
attribute_node.layer_name = attribute.name
surface.node_tree.links.new(attribute_node.outputs["Color"], shader.inputs["Base Color"])
mesh.materials.append(surface)
obj = bpy.data.objects.new(mesh.name, mesh)
bpy.context.collection.objects.link(obj)

out = root / "public/models/f16-canal-bridge.glb"
bpy.ops.export_scene.gltf(filepath=str(out), export_format="GLB")
