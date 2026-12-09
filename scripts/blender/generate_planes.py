"""Run with blender --background --python scripts/blender/generate_planes.py."""

import math
from pathlib import Path

import bmesh
import bpy


OUT = Path(__file__).resolve().parents[2] / "public" / "models" / "planes"


def paint(name, color, metallic=0.42, roughness=0.46):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    srgb = [int(color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    shader.inputs["Base Color"].default_value = (*linear, 1)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    return mat


def mesh(name, points, faces, materials, indices=None):
    data = bpy.data.meshes.new(name)
    # Jet-local Three.js coordinates: nose +Z, up +Y, origin at the fuselage center.
    data.from_pydata([(x, -z, y) for x, y, z in points], [], faces)
    data.update()
    normals = bmesh.new()
    normals.from_mesh(data)
    bmesh.ops.recalc_face_normals(normals, faces=list(normals.faces))
    normals.to_mesh(data)
    normals.free()
    obj = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(obj)
    for mat in materials:
        data.materials.append(mat)
    if indices is not None:
        for face, index in zip(data.polygons, indices):
            face.material_index = index


def loft(name, sections, materials, sides=8, bands=None, phase=0):
    points = []
    for z, x, y, width, height in sections:
        for i in range(sides):
            angle = 2 * math.pi * i / sides + phase
            points.append((x + width * math.cos(angle), y + height * math.sin(angle), z))
    faces = [tuple(range(sides))]
    indices = [0]
    for row in range(len(sections) - 1):
        a = row * sides
        b = a + sides
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((a + j, a + i, b + i, b + j))
            indices.append(bands(row, i) if bands else 0)
    faces.append(tuple(reversed(range(len(points) - sides, len(points)))))
    indices.append(len(materials) - 1)
    mesh(name, points, faces, materials, indices)


def panel(name, outline, thickness, side, materials, axis="y", center=None, pattern=None):
    upper = [(side * x, y, z) for x, y, z in outline]
    extrusion = (side * thickness, 0, 0) if axis == "x" else (0, thickness, 0)
    lower = [tuple(p[i] - extrusion[i] for i in range(3)) for p in upper]
    count = len(upper)
    points = upper + lower
    if center:
        x, y, z = center
        points.append((side * x, y, z))
        faces = [(i, (i + 1) % count, len(points) - 1) for i in range(count)]
    else:
        faces = [tuple(range(count))]
    indices = list(pattern or [0] * len(faces))
    faces.append(tuple(reversed(range(count, 2 * count))))
    indices.append(0)
    for i in range(count):
        j = (i + 1) % count
        faces.append((j, i, i + count, j + count))
        indices.append(len(materials) - 1)
    if side < 0:
        faces = [tuple(reversed(f)) for f in faces]
    mesh(name, points, faces, materials, indices)


def canopy(sections, glass, frame):
    loft("Canopy", sections, [glass, frame], sides=10, bands=lambda row, i: int(i >= 5))


def raptor(m):
    gray, light, dark, glass, metal = m
    loft("Chined fuselage", [(7.55, 0, .03, .035, .035), (5.03, 0, .07, .83, .38),
                           (2.7, 0, .03, 1.35, .54), (.2, 0, -.05, 1.68, .57),
                           (-3.7, 0, -.07, 1.55, .51), (-6.95, 0, -.07, 1.31, .34)],
         [gray, light, dark], bands=lambda row, i: 2 if i >= 4 else int(i in (0, 3)))
    canopy([(4.65, 0, .49, .09, .05), (3.35, 0, .62, .52, .46),
            (2.1, 0, .64, .52, .49), (.66, 0, .53, .23, .13)], glass, dark)
    for s in (1, -1):
        panel("Diamond wing", [(1.1,.04,2.42),(5.35,.02,-1.65),(5.1,.02,-3.05),
                              (2.47,.06,-4.45),(1.02,.24,-3.25)], .17, s,
              [gray, light, dark], center=(2.45,.13,-1.85), pattern=[0, 1, 0, 1, 0])
        panel("Tailplane", [(1.06,.12,-4.17),(3.29,.09,-5.59),(3.01,.09,-6.76),
                            (1.2,.13,-7.13)], .12, s, [gray, dark])
        panel("Canted fin", [(1.11,.12,-3.52),(1.95,2.50,-4.96),(2.31,2.61,-5.85),
                             (1.57,.20,-7.0)], .15, s, [gray, dark], axis="x")
        loft("Trapezoidal intake", [(1.86,s*1.2,-.25,.57,.36),
                                   (1.7,s*1.21,-.25,.7,.49),(-2.9,s*.98,-.17,.64,.46),
                                   (-5.83,s*.79,-.14,.62,.43)], [dark, gray],
             sides=4, phase=math.pi/4, bands=lambda row, i: 1)
        loft("Thrust-vectoring nozzle", [(-6.05,s*.77,-.15,.68,.40),(-7.22,s*.77,-.15,.58,.28),
                                         (-7.3,s*.77,-.15,.48,.22)], [metal, dark],
             sides=4, phase=math.pi/4)


def felon(m):
    blue, ice, navy, glass, metal = m
    loft("Blended fuselage", [(7.6,0,.02,.032,.032),(5.25,0,.03,.77,.32),(2.2,0,.08,1.36,.51),
                             (-.4,0,.13,1.83,.46),(-3.9,0,.12,1.52,.34),(-7.43,0,.14,.19,.12)],
         [blue, ice, navy], bands=lambda row, i: (row + i) % 3 if i < 4 else 2)
    canopy([(4.91,0,.38,.10,.08),(3.36,0,.52,.48,.49),(2.12,0,.56,.5,.49),
            (.55,0,.46,.23,.12)], glass, navy)
    for s in (1, -1):
        panel("Leading-edge root extension", [(.77,.21,4.1),(2.55,.15,1.76),(3.57,.12,.10),
                                               (1.36,.36,-2.7)], .18, s, [ice, blue, navy])
        panel("Splinter wing", [(1.38,.15,2.14),(5.71,.08,-1.48),(5.78,.02,-2.96),
                                (3.21,.10,-3.5),(1.35,.19,-4.96)], .16, s,
              [blue, ice, navy], center=(3.15,.15,-1.95),
              pattern=[2, 0, 1, 2, 0] if s == 1 else [1, 2, 0, 1, 0])
        panel("Swept tailplane", [(1.33,.14,-3.75),(3.75,.14,-5.28),(3.43,.13,-6.35),
                                   (1.47,.11,-7.1)], .12, s, [ice, blue, navy],
              center=(2.14,.20,-5.54), pattern=[0, 1, 0, 2])
        panel("Swept fin", [(1.55,.30,-3.72),(2.37,2.27,-5.28),(2.62,2.36,-5.91),
                             (1.78,.29,-6.95)], .14, s, [blue, navy], axis="x")
        loft("Nacelle", [(2.08,s*1.19,-.39,.62,.26),(1.80,s*1.21,-.42,.76,.43),
                         (-3.1,s*1.16,-.42,.71,.47),(-6.0,s*1.13,-.34,.65,.53)],
             [navy, blue], bands=lambda row, i: 1)
        loft("Petal nozzle", [(-5.91,s*1.13,-.34,.63,.53),(-6.63,s*1.13,-.34,.55,.47),
                              (-7.14,s*1.13,-.34,.48,.42)], [metal, navy], sides=12,
             bands=lambda row, i: int(row == 1 and i % 2 == 0))


def thunderbolt(m):
    olive, gray, dark, glass, metal = m
    loft("Armored fuselage", [(7.25,0,-.05,.11,.12),(6.82,0,.02,.68,.53),(4.18,0,.02,.88,.64),
                              (1.7,0,.05,1.03,.75),(-2.15,0,.02,.92,.64),
                              (-5.68,0,.1,.48,.38),(-7.04,0,.16,.30,.18)],
         [olive, gray, dark], sides=12, bands=lambda row, i: int(i >= 6 or (row == 0 and i < 6)))
    canopy([(4.26,0,.63,.1,.05),(3.33,0,.73,.48,.42),(2.05,0,.68,.49,.43),
            (1.27,0,.66,.23,.1)], glass, dark)
    loft("Nose fairing", [(7.38,.22,-.44,.13,.14),(6.55,.22,-.44,.18,.18)],
         [dark, metal], sides=8)
    for s in (1, -1):
        panel("Straight wing", [(.65,-.29,1.46),(4.03,-.20,1.36),(6.25,.05,.91),
                                (6.31,.05,-.61),(5.91,.02,-.93),(3.95,-.14,-1.79),
                                (.64,-.26,-2.3)], .20, s, [olive, gray, dark],
              center=(3.69,-.08,-.49), pattern=[0, 1, 1, 0, 0, 1, 0])
        loft("Wing fairing", [(.72,s*2.46,-.39,.08,.11),(.25,s*2.46,-.48,.28,.27),
                              (-2.2,s*2.46,-.48,.29,.24),(-2.95,s*2.46,-.44,.08,.07)], [gray])
        panel("H-tail stabilizer", [(.15,.15,-5.53),(2.52,.18,-5.49),(2.54,.18,-6.76),
                                     (.13,.15,-6.9)], .15, s, [gray, dark])
        panel("H-tail fin", [(2.36,-.20,-5.28),(2.38,1.59,-5.43),(2.40,1.73,-6.38),
                              (2.40,-.24,-6.96)], .13, s, [olive, dark], axis="x")
        panel("Engine pylon", [(.59,.73,-2.69),(1.73,.81,-2.91),(1.78,.78,-4.68),
                               (.57,.61,-5.0)], .38, s, [olive, dark])
        loft("Turbofan pod", [(-1.99,s*1.56,1.03,.68,.68),(-2.2,s*1.56,1.03,.82,.79),
                             (-3.68,s*1.56,1.03,.85,.81),(-4.66,s*1.56,1.03,.60,.59),
                             (-5.09,s*1.56,1.03,.48,.47)], [dark, gray, metal], sides=14,
             bands=lambda row, i: 1 if row < 3 else 2)
        loft("Intake lip", [(-1.94,s*1.56,1.03,.58,.58),(-2.02,s*1.56,1.03,.69,.69)],
             [dark, metal], sides=14, bands=lambda row, i: 1)


def export(name, build, colors):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials = [paint(*spec) for spec in colors]
    build(materials)
    bpy.ops.export_scene.gltf(filepath=str(OUT / (name + ".glb")), export_format="GLB")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    export("f22", raptor, [("Gunmetal", "464d58"), ("Titanium gray", "65717e"),
                           ("Charcoal", "222831"), ("Smoked gold canopy", "725742", .62, .19),
                           ("Heat-stained steel", "655e58", .78, .4)])
    export("su57", felon, [("Slate blue", "5e7d95"), ("Arctic gray", "afc2cc"),
                           ("Deep blue", "2d475f"), ("Copper canopy", "765037", .64, .17),
                           ("Nozzle alloy", "696077", .8, .37)])
    export("a10", thunderbolt, [("Olive drab", "666b50"), ("Field gray", "929787"),
                                ("Graphite", "32382f"), ("Amber canopy", "856747", .62, .19),
                                ("Turbofan alloy", "77776e", .75, .4)])
