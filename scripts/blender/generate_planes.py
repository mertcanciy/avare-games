"""Run with blender --background --python scripts/blender/generate_planes.py."""

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


OUT = Path(__file__).resolve().parents[2] / "public" / "models" / "planes"


def paint(name, color, metallic=0.42, roughness=0.46, alpha=1, emission=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes["Principled BSDF"]
    srgb = [int(color[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    linear = [c / 12.92 if c < 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in srgb]
    shader.inputs["Base Color"].default_value = (*linear, alpha)
    shader.inputs["Metallic"].default_value = metallic
    shader.inputs["Roughness"].default_value = roughness
    if alpha < 1:
        mat.blend_method = "BLEND"
        mat.use_backface_culling = True
        shader.inputs["Alpha"].default_value = alpha
        shader.inputs["Clearcoat"].default_value = .8
    if emission:
        shader.inputs["Emission"].default_value = (*linear, 1)
        shader.inputs["Emission Strength"].default_value = emission
    return mat


def mesh(name, points, faces, materials, indices=None, smooth=False, cap=False):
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
    for i, face in enumerate(data.polygons):
        if indices is not None:
            face.material_index = indices[i]
        face.use_smooth = smooth and not (cap and i in (0, len(data.polygons) - 1))
    if smooth:
        data.use_auto_smooth = True
        data.auto_smooth_angle = math.radians(48)
    return obj


def loft(name, sections, materials, sides=20, bands=None, phase=0, exponent=1, closed=True):
    points = []
    for z, x, y, width, height in sections:
        for i in range(sides):
            angle = 2 * math.pi * i / sides + phase
            c, s = math.cos(angle), math.sin(angle)
            points.append((x + width * math.copysign(abs(c) ** exponent, c),
                           y + height * math.copysign(abs(s) ** exponent, s), z))
    faces = [tuple(range(sides))] if closed else []
    indices = [0] if closed else []
    for row in range(len(sections) - 1):
        a = row * sides
        b = a + sides
        for i in range(sides):
            j = (i + 1) % sides
            faces.append((a + j, a + i, b + i, b + j))
            indices.append(bands(row, i) if bands else 0)
    if closed:
        faces.append(tuple(reversed(range(len(points) - sides, len(points)))))
        indices.append(len(materials) - 1)
    return mesh(name, points, faces, materials, indices, smooth=sides > 4, cap=closed)


def panel(name, outline, thickness, side, materials, axis="y", center=None, pattern=None):
    upper = [(side * x, y, z) for x, y, z in outline]
    extrusion = (side * thickness, 0, 0) if axis == "x" else (0, thickness, 0)
    count = len(upper)
    mid = tuple(sum(p[i] for p in upper) / count for i in range(3))
    def ring(inset, drop):
        return [tuple(p[i] + (mid[i] - p[i]) * inset - extrusion[i] * drop for i in range(3)) for p in upper]
    points = ring(.08, -.12) + ring(0, .35) + ring(.08, 1)
    if center:
        x, y, z = center
        points.append((side * x, y, z))
        faces = [(i, (i + 1) % count, len(points) - 1) for i in range(count)]
    else:
        faces = [tuple(range(count))]
    indices = list(pattern or [0] * len(faces))
    faces.append(tuple(reversed(range(2 * count, 3 * count))))
    indices.append(0)
    for row in (0, 1):
        a, b = row * count, (row + 1) * count
        for i in range(count):
            j = (i + 1) % count
            faces.append((a + j, a + i, b + i, b + j))
            indices.append(1 if row == 0 and i == 0 and len(materials) > 1 else 0)
    if side < 0:
        faces = [tuple(reversed(f)) for f in faces]
    return mesh(name, points, faces, materials, indices, smooth=True)


def dome(name, sections, material):
    sides = 24
    points = [(x + width * math.cos(math.pi * i / sides),
               y + height * math.sin(math.pi * i / sides), z)
              for z, x, y, width, height in sections for i in range(sides + 1)]
    stride = sides + 1
    faces = [(a + i, a + i + 1, a + stride + i + 1, a + stride + i)
             for a in range(0, len(points) - stride, stride) for i in range(sides)]
    if sections[0][0] > sections[-1][0]:
        faces = [tuple(reversed(face)) for face in faces]
    return mesh(name, points, faces, [material], smooth=True)


def capsule(name, x, y, z, width, height, depth, material, sides=12, steps=6):
    return loft(name, [(z + depth * math.cos(math.pi * i / steps), x, y,
                        width * max(.01, math.sin(math.pi * i / steps)),
                        height * max(.01, math.sin(math.pi * i / steps))) for i in range(steps + 1)],
                [material], sides=sides)


def canopy(sections, glass, frame, detail):
    tub, helmet, visor, hud = detail
    dome("Canopy", sections, glass)
    z, _, base, width, height = sections[len(sections) // 2]
    pilot = capsule("Helmet", 0, base + height * .59, z + .17, .14, .15, .16, helmet)
    visor_obj = capsule("Visor", 0, base + height * .62, z + .28, .128, .075, .09, visor)
    seat = capsule("Seat", 0, base + .14, z - .13, .19, .27, .12, tub)
    bow = dome("Canopy bow", [(z - .33, 0, base, width * .96, height * .96),
                              (z - .39, 0, base, width * .96, height * .96)], frame)
    bow.parent = pilot
    visor_obj.parent = pilot
    seat.parent = pilot
    pilot.name = "Pilot"
    for side in (1, -1):
        sill = mesh("Canopy sill", [(side * x, y + d, z0) for z0, _, y, x, _ in sections
                                   for d in (0, .031)],
                    [(i, i + 1, i + 3, i + 2) for i in range(0, 2 * len(sections) - 2, 2)], [frame])
        sill.parent = pilot
    capsule("Instrument hood", 0, base + .045, z + 1.05, .25, .095, .29, tub)
    mesh("HUD combiner", [(-.12, base + .12, z + 1), (.12, base + .12, z + 1),
                          (.101, base + .315, z + .95), (-.101, base + .315, z + .95)],
         [(0, 1, 2, 3)], [hud])


def navigation_light(x, y, z, material, base):
    capsule("Light housing", x, y, z, .115, .066, .18, base, sides=8)
    capsule("Navigation light", x, y + .045, z + .04, .065, .047, .096, material, sides=8)
    anchor = bpy.data.objects.new(material.name, None)
    anchor.location = (x, -z - .04, y + .09)
    bpy.context.collection.objects.link(anchor)


def panel_lines(surface, lines, material, side=1):
    for line in lines:
        points = []
        for x, z in line:
            for drop in (0, .027):
                hit, location, _, _ = surface.ray_cast(Vector((side*x, -z-drop, 4)), Vector((0, 0, -1)))
                if not hit:
                    break
                points.append((location.x, location.z+.011, -location.y))
        if len(points) == len(line)*2:
            faces = [(i,i+1,i+3,i+2)[::(-side if line[j+1][0] > line[j][0] else side)]
                     for j,i in enumerate(range(0,len(points)-2,2))]
            mesh("Recessed panel lines", points, faces, [material])


def wing_band(wing, x, side, material):
    points = []
    for z in (.69,.31,-.08,-.47,-.86,-1.15):
        for offset in (0,.115):
            hit, pos, _, _ = wing.ray_cast(Vector((side*(x+offset),-z,4)), Vector((0,0,-1)))
            if not hit:
                return
            points.append((pos.x,pos.z+.013,-pos.y))
    faces = [(i,i+1,i+3,i+2)[::side] for i in range(0,len(points)-2,2)]
    mesh("Wing recognition band", points, faces, [material])


def tail_flash(fin, low, high, side, material):
    points = []
    for y,z in ((low,-5.26),(low,-5.95),(high,-5.93),(high,-5.34)):
        hit, pos, _, _ = fin.ray_cast(Vector((side*3.4,-z,y)), Vector((-side,0,0)))
        if not hit:
            return
        points.append((pos.x+side*.012,pos.z,-pos.y))
    mesh("Tail flash", points, [(0,1,2,3)[::side]], [material])


def badge(name, x, y, z, size, materials, star=False):
    base, ink = materials
    points = [(x + size * math.cos(i * math.pi / 8), y, z + size * math.sin(i * math.pi / 8)) for i in range(16)]
    mesh(name, points, [tuple(reversed(range(16)))], [base])
    if star:
        points = [(x + math.sin(i * math.pi / 5) * size * (.79 if i % 2 == 0 else .32), y + .003,
                   z + math.cos(i * math.pi / 5) * size * (.79 if i % 2 == 0 else .32)) for i in range(10)]
        mesh("Star", points, [tuple(range(10))], [ink])
    else:
        for sign in (-1, 1):
            panel("Insignia bar", [(x + sign * .65 * size, y, z + .18 * size),
                                    (x + sign * 1.55 * size, y, z + .18 * size),
                                    (x + sign * 1.55 * size, y, z - .18 * size),
                                    (x + sign * .65 * size, y, z - .18 * size)], .004, 1, [base])
        mesh("Chevrons", [(x + a * size, y + .004, z + b * size)
                          for a, b in [(0,.63),(.57,-.44),(0,-.17),(-.57,-.44)]], [(0,1,2,3)], [ink])


def duct(name, x, y, rings, materials, sides=24, exponent=1, facets=False):
    rim = len(rings) - 3
    return loft(name, [(z, x, y, w, h) for z, w, h in rings], materials, sides=sides,
                bands=lambda row, i: 0 if row == rim else (1 if row < rim or (facets and i % 3 == 0) else 2),
                exponent=exponent)


def raptor(m, detail, lights, _decals):
    gray, light, dark, glass, metal = m
    surface = loft("Chined fuselage", [(7.55,0,.03,.023,.02),(7.35,0,.04,.19,.075),
                             (6.55,0,.06,.40,.19),(5.15,0,.11,.77,.30),
                             (3.8,0,.06,1.03,.46),(2.7,0,.03,1.35,.54),
                             (1.0,0,-.015,1.59,.575),(-.7,0,-.05,1.68,.57),
                             (-3.7,0,-.07,1.55,.51),(-5.5,0,-.07,1.44,.41),
                             (-6.32,0,-.09,1.32,.34)],
         [gray, light, dark], exponent=.73,
         bands=lambda row, i: 2 if i >= 12 and i < 18 else int(i in (0, 9)))
    canopy([(4.65,0,.43,.05,.03),(4.21,0,.46,.22,.17),(3.76,0,.51,.37,.40),
            (3.16,0,.55,.49,.61),(2.65,0,.56,.52,.62),(2.12,0,.55,.49,.54),
            (1.53,0,.54,.37,.32),(.81,0,.53,.18,.04)], glass, dark, detail)
    for s in (1, -1):
        wing = panel("Diamond wing", [(1.1,.04,2.42),(5.35,.02,-1.65),(5.1,.02,-3.05),
                              (2.47,.06,-4.45),(1.02,.24,-3.25)], .17, s,
              [gray, light, dark], center=(2.45,.16,-1.85), pattern=[0, 0, 0, 1, 0])
        panel_lines(surface, [[(0,5.48),(.25,5.45),(.46,5.30),(.66,5.11)],
                              [(.47,3.55),(.71,3.15),(.78,2.32),(.72,1.59)],
                              [(0,-2.43),(.54,-2.46),(.93,-2.2)]], dark, s)
        panel_lines(wing, [[(1.42,1.78),(2.5,.78),(3.5,-.21),(4.85,-1.48)],
                           [(2.22,-3.38),(3.23,-3.13),(3.94,-2.83),(4.79,-2.51)]], dark, s)
        panel("Flaperon", [(2.27,.101,-3.7),(4.78,.067,-2.71),(4.59,.063,-3.13),
                            (2.44,.103,-4.26)], .033, s, [light, dark])
        panel("Tailplane", [(1.06,.12,-4.17),(3.29,.09,-5.59),(3.01,.09,-6.76),
                            (1.2,.13,-7.13)], .12, s, [gray, dark])
        panel("Canted fin", [(1.11,.12,-3.52),(1.95,2.50,-4.96),(2.31,2.61,-5.85),
                             (1.57,.20,-7.0)], .15, s, [gray, dark], axis="x")
        duct("Chined intake", s*1.18, -.31, [(-3.4,.61,.39),(1.71,.70,.40),
             (1.82,.67,.36),(1.54,.58,.28),(1.09,.56,.24)], [light, gray, dark], 16, .39)
        for i in range(5):
            x = 1.18 + (i - 2) * .20
            mesh("Serrated intake trim", [(s*(x-.095),.007,1.80),(s*x,.011,1.92),
                                          (s*(x+.095),.007,1.80)], [(0,1,2)], [light])
        duct("Rectangular vectoring exhaust", s*.77, -.15, [(-6.19,.67,.39),(-7.17,.59,.29),
             (-7.31,.54,.24),(-7.27,.45,.175),(-6.79,.43,.155)], [light, metal, dark], 24, .3, True)
        for i in range(5):
            x = s*.77 + (i - 2) * .16
            capsule("Nozzle petal", x, -.15, -7.21, .071, .13, .06, metal, sides=8)
        panel("Tail lozenge", [(1.98,1.73,-4.68),(2.24,1.96,-5.53),
                               (2.17,1.70,-5.72),(2.04,1.55,-5.16)], .01,s,[light],axis="x")
        navigation_light(s*5.26,.025,-1.88,lights[int(s<0)],dark)
    badge("Low-visibility wing insignia", 3.31,.138,-1.95,.242,(light,dark))
    badge("Low-visibility wing insignia", -3.31,.138,-1.95,.242,(light,dark))
    navigation_light(0,.26,-6.24,lights[2],dark)


def felon(m, detail, lights, decals):
    blue, ice, navy, glass, metal = m
    loft("Blended fuselage", [(7.6,0,.02,.021,.018),(7.26,0,.04,.16,.09),(6.06,0,.06,.47,.22),
                             (5.25,0,.07,.77,.32),(4.1,0,.10,.99,.39),(2.2,0,.08,1.36,.51),
                             (-.4,0,.13,1.83,.46),(-2.6,0,.12,1.78,.40),(-3.9,0,.12,1.52,.34),
                             (-5.64,0,.14,.83,.24),(-6.83,0,.14,.34,.16),(-7.43,0,.14,.19,.12)],
         [blue, ice, navy], exponent=.78,
         bands=lambda row, i: 2 if row < 3 or i >= 13 else int((row in (4, 6) and 1 <= i < 5)
                                                               or (row in (5, 7, 8) and 5 <= i < 10)))
    canopy([(4.96,0,.37,.06,.025),(4.42,0,.44,.23,.16),(3.88,0,.49,.39,.37),
            (3.27,0,.53,.48,.56),(2.72,0,.55,.50,.58),(2.11,0,.55,.47,.53),
            (1.45,0,.54,.39,.31),(.57,0,.48,.22,.056)], glass, navy, detail)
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
        fin = panel("Swept fin", [(1.55,.30,-3.72),(2.37,2.27,-5.28),(2.62,2.36,-5.91),
                                 (1.78,.29,-6.95)], .14, s, [blue, navy], axis="x")
        duct("Ventral intake", s*1.19,-.39,[(-5.97,.67,.49),(-1.65,.77,.48),
             (1.77,.73,.35),(1.95,.69,.25),(1.62,.59,.18),(1.22,.55,.15)],
             [ice,blue,navy], 24, .6)
        duct("Petal vectoring nozzle", s*1.13,-.34,[(-5.91,.66,.53),(-6.50,.60,.50),
             (-7.14,.51,.45),(-7.11,.433,.39),(-6.62,.40,.365)], [metal,metal,navy], 30, facets=True)
        loft("Nozzle collar", [(-6.07,s*1.13,-.34,.671,.535),(-6.15,s*1.13,-.34,.657,.528)],
             [ice,metal], sides=24, closed=False)
        panel("Ventral strake", [(1.7,-.53,-2.1),(1.69,-.52,-4.65),(1.79,-.91,-4.43),
                                 (1.8,-.81,-3.73)], .049,s,[navy,blue],axis="x")
        tail_flash(fin,1.83,1.94,s,decals[1])
        tail_flash(fin,1.95,2.05,s,decals[0])
        navigation_light(s*5.73,.05,-2.41,lights[int(s<0)],navy)
    badge("Wing star insignia", 4.16,.136,-2.15,.29,(decals[1],decals[0]),True)
    badge("Wing star insignia", -4.16,.136,-2.15,.29,(decals[1],decals[0]),True)
    navigation_light(0,.28,-7.27,lights[2],navy)


def thunderbolt(m, detail, lights, decals):
    olive, gray, dark, glass, metal = m
    white, red = decals
    fuselage = [(7.25,0,-.05,.11,.12),(7.01,0,-.025,.49,.34),(6.66,0,0,.72,.49),
                 (6.13,0,.015,.795,.542),(5.59,0,.02,.833,.585),(5.01,0,.02,.86,.61),
                 (4.18,0,.02,.88,.64),(2.95,0,.038,.97,.687),(1.7,0,.05,1.03,.75),
                 (-.1,0,.032,1.01,.73),(-2.15,0,.02,.92,.64),(-3.91,0,.045,.74,.51),
                 (-5.68,0,.1,.48,.38),(-7.04,0,.16,.30,.18)]
    loft("Armored fuselage", fuselage, [olive, gray, dark], exponent=.87,
         bands=lambda row, i: int(i >= 11 or (row < 2 and i < 10)))
    canopy([(4.42,0,.59,.07,.03),(4.03,0,.63,.25,.18),(3.64,0,.68,.4,.38),
            (3.21,0,.69,.48,.52),(2.81,0,.70,.51,.54),(2.36,0,.70,.49,.49),
            (1.85,0,.71,.41,.30),(1.26,0,.73,.24,.05)], glass, dark, detail)
    duct("Nose fairing", .22,-.39,[(6.37,.25,.23),(7.25,.194,.17),
         (7.43,.172,.155),(7.43,.13,.118),(7.36,.126,.112)], [metal,dark,dark], 18)
    for i in range(7):
        a = i * math.tau / 7
        capsule("Muzzle face", .22 + .091*math.cos(a), -.39 + .079*math.sin(a),
                7.419,.025,.022,.012,metal,sides=8)
    chin = paint("Shark mouth charcoal", "241b1a", .08, .63)
    for s in (1, -1):
        wing = panel("Straight wing", [(.65,-.29,1.46),(4.03,-.20,1.36),(6.25,.05,.91),
                                (6.31,.16,-.61),(5.91,.09,-.93),(3.95,-.14,-1.79),
                                (.64,-.26,-2.3)], .20, s, [olive, gray, dark],
              center=(3.69,-.035,-.49), pattern=[0, 0, 1, 0, 0, 1, 0])
        panel("Aileron", [(3.97,-.098,-1.22),(5.85,.11,-.38),(5.68,.066,-.94),
                           (3.99,-.103,-1.67)], .026,s,[gray])
        for i in range(5):
            wing_band(wing,4.25+i*.115,s,white if i % 2 == 0 else dark)
        loft("Wing fairing", [(.72,s*2.46,-.39,.08,.11),(.25,s*2.46,-.48,.28,.27),
                              (-2.2,s*2.46,-.48,.29,.24),(-2.95,s*2.46,-.44,.08,.07)], [gray])
        panel("H-tail stabilizer", [(.15,.15,-5.53),(2.52,.18,-5.49),(2.54,.18,-6.76),
                                     (.13,.15,-6.9)], .15, s, [gray, dark])
        panel("H-tail fin", [(2.36,-.20,-5.28),(2.38,1.59,-5.43),(2.40,1.73,-6.38),
                              (2.40,-.24,-6.96)], .13, s, [olive, dark], axis="x")
        panel("Engine pylon", [(.59,.73,-2.69),(1.73,.81,-2.91),(1.78,.78,-4.68),
                               (.57,.61,-5.0)], .38, s, [olive, dark])
        duct("Turbofan pod",s*1.56,1.03,[(-4.58,.64,.62),(-3.67,.85,.81),(-2.40,.82,.79),
             (-2.05,.734,.728),(-1.94,.651,.645),(-2.01,.588,.582),(-2.36,.558,.553)],
             [metal,gray,dark], 24)
        loft("Intake ring",[(-2.05,s*1.56,1.03,.738,.732),(-1.94,s*1.56,1.03,.654,.648),
                           (-2.015,s*1.56,1.03,.587,.581)], [metal], sides=24, closed=False)
        duct("Recessed exhaust",s*1.56,1.03,[(-4.56,.65,.63),(-4.9,.55,.53),
             (-5.09,.48,.47),(-5.07,.41,.40),(-4.77,.38,.37)], [metal,gray,dark])
        capsule("Exhaust cone",s*1.56,1.03,-4.88,.16,.16,.19,metal)
        for i in range(16):
            a = math.tau * i / 16
            mesh("Fan blade", [(s*1.56+r*math.cos(a+d),1.03+r*math.sin(a+d),z)
                 for r,d,z in [(.11,-.09,-2.40),(.53,.17,-2.36),(.55,.28,-2.39),(.11,.12,-2.45)]],
                [(0,1,2,3)],[metal])
        capsule("Fan spinner",s*1.56,1.03,-2.33,.14,.14,.17,dark)
        for x, z in ((1.51,.12),(2.35,.41),(3.45,.27)):
            panel("Store pylon", [(x,-.35,z+.44),(x,-.38,z-.61),
                  (x,-.64,z-.56),(x,-.65,z+.28)], .13,s,[gray],axis="x")
            capsule("Training store",s*x,-.65,z,.13,.128,.91 if x < 3 else .59,gray,sides=10)
        navigation_light(s*6.26,.141,.15,lights[int(s<0)],dark)
        jaw = [(6.9,-.22),(6.57,-.28),(6.08,-.37),(5.58,-.35),(5.04,-.23),(4.9,-.1),
               (5.59,-.155),(6.18,-.16),(6.65,-.14)]
        def on_nose(z, y, offset):
            for a, b in zip(fuselage, fuselage[1:]):
                if b[0] <= z <= a[0]:
                    t = (a[0]-z)/(a[0]-b[0])
                    _,_,center,w,h = [v + (b[i]-v)*t for i,v in enumerate(a)]
                    x = w * max(.01, 1-abs((y-center)/h)**(2/.87))**(.87/2)
                    return s*(x+offset),y,z
            raise ValueError(z)
        mesh("Shark mouth", [on_nose(z,y,.036) for z,y in jaw],
             [tuple(range(len(jaw))) if s > 0 else tuple(reversed(range(len(jaw))))], [chin])
        for i in range(7):
            z = 5.47+i*.17
            y = -.155 if i < 5 else -.145
            mesh("Shark teeth", [on_nose(zz, yy,.061) for zz, yy in
                 [(z-.056,y),(z+.056,y),(z,y-.085)]],[(0,1,2) if s > 0 else (2,1,0)],[white])
    badge("Wing insignia",3.36,-.052,-.45,.31,(dark,white))
    badge("Wing insignia",-3.36,-.052,-.45,.31,(dark,white))
    navigation_light(0,.37,-6.62,lights[2],dark)


def export(name, build, colors):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    materials = [paint(*spec) for spec in colors]
    detail = [paint("Cockpit graphite", "1c2326", .05, .8), paint("Pilot helmet", "dde0cd", .13, .47),
              paint("Visor", "3c3330", .56, .22), paint("HUD glass", "7ddcb0", .03, .21, .35, .38)]
    lights = [paint(label, color, .06, .22, emission=1.4) for label, color in
              [("Port red", "ff3139"), ("Starboard green", "2bff67"), ("Tail white", "e5f6ff")]]
    decals = [paint("Marking white", "dadcd0", .1, .61), paint("Marking red", "ab3233", .1, .58)]
    build(materials, detail, lights, decals)
    bpy.ops.object.select_all(action="DESELECT")
    airframe = [obj for obj in bpy.context.scene.objects
                if obj.type == "MESH" and not obj.parent and obj.name not in {"Canopy", "Pilot", "HUD combiner"}]
    for obj in airframe:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = airframe[0]
    bpy.ops.object.join()
    airframe[0].name = "Airframe"
    airframe[0].data.use_auto_smooth = True
    airframe[0].data.auto_smooth_angle = math.radians(48)
    bpy.ops.export_scene.gltf(filepath=str(OUT / (name + ".glb")), export_format="GLB")


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    export("f22", raptor, [("Gunmetal", "464d58"), ("Titanium gray", "65717e"),
                           ("Charcoal", "222831"), ("Smoked gold canopy", "98784e", .28, .12, .49),
                           ("Heat-stained steel", "655e58", .78, .4)])
    export("su57", felon, [("Slate blue", "5e7d95"), ("Arctic gray", "afc2cc"),
                           ("Deep blue", "2d475f"), ("Copper canopy", "865f48", .28, .12, .49),
                           ("Nozzle alloy", "696077", .8, .37)])
    export("a10", thunderbolt, [("Olive drab", "666b50"), ("Field gray", "929787"),
                                ("Graphite", "32382f"), ("Amber canopy", "a28758", .28, .12, .49),
                                ("Turbofan alloy", "77776e", .75, .4)])
