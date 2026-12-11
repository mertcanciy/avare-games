import * as THREE from "three";
import { mulberry32 } from "../shared/cityGen";
import type { FlightCityData } from "./city";

const SIZE = 128;
const PADDING = 8;
const TILE = SIZE - PADDING * 2;

function buildingAtlas() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE * 4;
  const g = canvas.getContext("2d")!;
  const random = mulberry32(159);

  function paint(index: number, draw: () => void) {
    const x = (index % 4) * SIZE;
    const y = Math.floor(index / 4) * SIZE;
    g.save();
    g.translate(x + PADDING, y + PADDING);
    draw();
    g.restore();
    // Extrude both sides into the gutter for continuous mipmapped repeats.
    g.drawImage(canvas, x + TILE, y + PADDING, PADDING, TILE, x, y + PADDING, PADDING, TILE);
    g.drawImage(canvas, x + PADDING, y + PADDING, PADDING, TILE, x + PADDING + TILE, y + PADDING, PADDING, TILE);
    g.drawImage(canvas, x, y + TILE, SIZE, PADDING, x, y, SIZE, PADDING);
    g.drawImage(canvas, x, y + PADDING, SIZE, PADDING, x, y + PADDING + TILE, SIZE, PADDING);
  }

  function rect(col: string, x: number, y: number, w: number, h: number) {
    g.fillStyle = col;
    g.fillRect(x, y, w, h);
  }

  function material(col: string, shade: number) {
    rect(col, 0, 0, TILE, TILE);
    for (let i = 0; i < 2100; i++) {
      rect(random() < 0.5 ? `rgba(255,255,255,${shade})` : `rgba(0,0,0,${shade})`, random() * (TILE - 2), random() * (TILE - 2), 2, 2);
    }
  }

  function pane(x: number, y: number, w: number, h: number, trim: string, blind = false) {
    rect("rgba(15,19,22,0.4)", x - 3, y - 2, w + 6, h + 7);
    rect(trim, x, y, w, h);
    const glass = g.createLinearGradient(x, y, x + w * 0.45, y + h);
    glass.addColorStop(0, "#96bbcb");
    glass.addColorStop(0.45, "#506e82");
    glass.addColorStop(0.47, "#416071");
    glass.addColorStop(1, "#263d49");
    g.fillStyle = glass;
    g.fillRect(x + 2, y + 2, w - 4, h - 4);
    if (blind) {
      for (let i = 5; i < h * 0.52; i += 4) rect("rgba(233,223,201,0.21)", x + 3, y + i, w - 6, 2);
    }
  }

  ["#4f3433", "#426755", "#324d62", "#8c6441"].forEach((col, i) => paint(6 + i, () => {
    material("#777068", 0.10);
    pane(7, 35, 98, 69, "#494947", true);
    rect("#404440", 70, 37, 4, 66);
    rect(col, 5, 12, 102, 23);
    rect("#e2cbaa", 8, 15, 96, 1);
    rect("#e2cbaa", 8, 30, 96, 1);
    rect("#b1a58f", 76, 65, 3, 10);
    for (let x = 18; x < 94; x += 9) {
      rect("#ead7ae", x, 20, 5, 7);
      rect(col, x + 2, 22, 2, 3);
    }
    for (let x = 14; x < 67; x += 10) rect("#b69a70", x, 80 - (x % 7), 6, 11);
    rect("#48443f", 0, 105, TILE, 7);
  }));

  paint(10, () => {
    material("#b16d4a", 0.15);
    for (let y = 0; y < TILE; y += 8) {
      rect("#684e41", 0, y, TILE, 2);
      for (let x = (y % 16) * 0.875; x < TILE; x += 14) rect("#bb8863", x, y, 2, 8);
    }
  });
  paint(11, () => {
    material("#8b8980", 0.15);
    for (let i = 0; i < TILE; i += 28) rect("#72736e", i, 0, 1, TILE);
    rect("#a09c91", 0, 55, TILE, 2);
  });
  paint(12, () => {
    material("#627276", 0.09);
    for (let i = 0; i < TILE; i += 8) {
      rect("#434f55", i, 0, 2, TILE);
      rect("#8a989b", i + 2, 0, 1, TILE);
    }
  });
  paint(13, () => {
    material("#a39a86", 0.09);
    for (let i = 0; i < TILE; i += 16) rect("#7e786e", i, 0, 1, TILE);
  });
  paint(14, () => {
    material("#9c9b91", 0.09);
    for (let i = 0; i < TILE; i += 8) rect("#727774", i, 0, 2, TILE);
    pane(12, 64, 88, 20, "#4f5a5c");
    for (const x of [33, 55, 77]) rect("#4f5a5c", x, 64, 3, 20);
  });
  paint(15, () => {
    material("#68714a", 0.16);
    for (let y = 2; y < TILE; y += 19) rect("rgba(191,181,137,0.30)", 0, y, TILE, 2);
  });

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}

export function flightFacade(night: number) {
  const atlas = buildingAtlas();
  const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.cityAtlas = { value: atlas };
    shader.uniforms.cityNight = { value: night };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      attribute vec4 aBox;
      attribute vec4 aParams;
      attribute vec2 aTrim;
      varying vec3 cityPos;
      flat varying vec3 cityNormal;
      flat varying vec4 cityBox;
      flat varying vec4 cityParams;
      flat varying vec2 cityTrim;
      flat varying float cityUpper;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      cityPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;
      cityNormal = normal;
      cityBox = aBox;
      cityParams = aParams;
      cityTrim = aTrim;
      cityUpper = (modelMatrix * instanceMatrix * vec4(0.0, 0.5, 0.0, 1.0)).y;
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      uniform sampler2D cityAtlas;
      uniform float cityNight;
      varying vec3 cityPos;
      flat varying vec3 cityNormal;
      flat varying vec4 cityBox;
      flat varying vec4 cityParams;
      flat varying vec2 cityTrim;
      flat varying float cityUpper;
      vec3 cityTile(float tile, vec2 uv, vec2 dx, vec2 dy) {
        vec2 st = (vec2(mod(tile, 4.0), floor(tile * 0.25)) + 0.0625 + fract(uv) * 0.875) * 0.25;
        return textureGrad(cityAtlas, st, dx * 0.21875, dy * 0.21875).rgb;
      }
      float cityGlass;
      vec3 cityEmission;
      float mullion(float cell, float pixel, float width) {
        float distanceToEdge = abs(fract(cell + 0.5) - 0.5);
        float line = 1.0 - smoothstep(max(0.0, width - pixel * 0.5), width + pixel * 0.5, distanceToEdge);
        return mix(line, width * 2.0, smoothstep(0.14, 0.65, pixel));
      }
      float facadeRect(vec2 p, vec2 halfSize, vec2 pixel) {
        vec2 mask = 1.0 - smoothstep(halfSize - pixel * 0.5, halfSize + pixel * 0.5, abs(p));
        return mask.x * mask.y;
      }
    `).replace("#include <color_fragment>", `#include <color_fragment>
      float style = floor(cityParams.x + 0.5);
      float seed = cityParams.y;
      float base = cityParams.z;
      float type = cityParams.w;
      float rise = cityPos.y - base;
      bool industrial = cityBox.x > -390.0 && cityBox.y < -768.0;
      bool riverside = cityBox.x > 760.0;
      bool roof = cityNormal.y > 0.5;
      bool sideX = abs(cityNormal.x) > 0.5;
      float along = sideX ? cityPos.z - cityBox.y : cityPos.x - cityBox.x;
      float length = sideX ? cityBox.w : cityBox.z;
      float edge = length * 0.5 - abs(along);
      float span = style < 0.5 || style == 4.0 ? 4.4 : 5.7;
      float cells = max(1.0, floor(length / span + 0.5));
      float bay = (along / length + 0.5) * cells;
      float row = (rise - (type == 1.0 ? 4.4 : 0.0)) / (style < 1.5 || style == 4.0 ? 4.0 : 3.2);
      vec2 footprint = fwidth(vec2(bay, row));
      vec2 mortarPixel = max(fwidth(vec2(along * 3.2, rise * 6.25)), vec2(0.0001));
      float detail = 1.0 - smoothstep(0.06, 0.48, max(footprint.x, footprint.y));
      vec3 viewDir = normalize(cameraPosition - cityPos);
      bool curtain = (style < 0.5 || style == 4.0) && !roof && type < 1.5;
      float store = floor(fract(seed * 17.0 + floor(bay) * 0.37) * 4.0);
      float tile = roof ? (industrial ? 12.0 : (style == 2.0 || style == 3.0) && seed > 0.36 ? 10.0 : 11.0) : style;
      vec2 coord = roof ? cityPos.xz / (industrial ? 5.0 : 4.0) : vec2(bay, -row);
      bool shop = type == 1.0 && rise < 4.4 && !roof;
      if (shop) {
        curtain = false;
        tile = 6.0 + store;
        coord.y = 1.0 - clamp(rise / 4.4, 0.012, 0.988);
      } else if (type > 1.5 && !roof) {
        tile = industrial ? 14.0 : 13.0;
        coord.y = 1.0 - clamp(rise / max(1.0, cityUpper - base), 0.012, 0.988);
      }
      if (cityTrim.x > 0.0 && (roof || (type > 1.5 && !industrial))) tile = cityTrim.x;
      vec2 atlasDx = dFdx(coord);
      vec2 atlasDy = dFdy(coord);
      float panel = fract(dot(floor(vec2(bay * 2.0, row)), vec2(0.7548777, 0.5698403)) + seed * 5.17);
      vec3 district = industrial ? vec3(0.90, 1.02, 1.16) : riverside ? vec3(0.80, 1.11, 1.19) : vec3(1.22, 1.01, 0.84);
      vec3 surface;
      if (curtain) {
        vec3 reflected = reflect(-viewDir, cityNormal);
        float sky = smoothstep(-0.46, 0.16, reflected.y);
        float fresnel = pow(1.0 - clamp(dot(viewDir, cityNormal), 0.0, 1.0), 3.0);
        vec3 glass = mix(vec3(0.075, 0.127, 0.15), vec3(0.19, 0.29, 0.35), sky);
        glass = mix(glass, vec3(0.34, 0.41, 0.43), fresnel * 0.52);
        glass *= (0.85 + seed * 0.28) * (1.0 + detail * (0.06 * sin(floor(row) * 1.9 + seed * 5.0) + 0.14 * (panel - 0.5)));
        glass = mix(glass, vec3(0.34, 0.28, 0.20), step(0.97, panel) * detail * 0.32);
        float frame = max(mullion(bay * 2.0, footprint.x * 2.0, 0.027), mullion(row, footprint.y, style == 4.0 ? 0.10 : 0.052));
        surface = mix(glass, vec3(0.112, 0.146, 0.158), frame * 0.82);
        cityGlass = 1.0 - frame * 0.85;
      } else if (!roof && !shop && type < 1.5) {
        bool brick = style == 2.0;
        vec3 wall = brick ? vec3(0.36, 0.19, 0.13) : style == 1.0 ? vec3(0.39, 0.32, 0.24)
          : style == 3.0 ? vec3(0.49, 0.40, 0.30) : vec3(0.40, 0.34, 0.26);
        wall *= district * (0.84 + seed * 0.30);
        if (brick) {
          float course = rise * 6.25;
          float joint = along * 3.2 + mod(floor(course), 2.0) * 0.5;
          float mortar = max(mullion(joint, mortarPixel.x, 0.026), mullion(course, mortarPixel.y, 0.039));
          wall = mix(wall, vec3(0.45, 0.36, 0.26), mortar * 0.35);
        }
        float repeats = style == 1.0 ? 1.0 : 2.0;
        vec2 p = vec2(fract(bay * repeats) - 0.5, fract(row) - 0.55);
        vec2 pixel = max(footprint * vec2(repeats, 1.0), vec2(0.0001));
        vec2 opening = vec2(style == 1.0 ? 0.40 : 0.30, 0.28);
        float reveal = facadeRect(p, opening + vec2(0.025, 0.018), pixel);
        float frame = facadeRect(p, opening, pixel);
        float interior = facadeRect(p, opening - vec2(0.037, 0.038), pixel);
        float divider = mullion(bay * repeats + 0.5, pixel.x, 0.018);
        float sill = facadeRect(p + vec2(0.0, 0.302), vec2(opening.x + 0.055, 0.025), pixel);
        float lintel = facadeRect(p - vec2(0.0, 0.304), vec2(opening.x + 0.035, 0.018), pixel);
        vec3 glazing = mix(vec3(0.045, 0.059, 0.065), vec3(0.145, 0.188, 0.20), smoothstep(-0.24, 0.23, p.y));
        float curtainPanel = step(0.59, panel) * smoothstep(-0.08 - pixel.x, -0.08 + pixel.x, -p.x);
        glazing = mix(glazing, vec3(0.22, 0.185, 0.137), curtainPanel * 0.68);
        vec3 window = mix(wall, wall * 0.46, reveal);
        window = mix(window, wall * 1.13, frame);
        window = mix(window, glazing, interior * (1.0 - divider));
        window = mix(window, wall * 1.32, max(sill, lintel * 0.7));
        surface = mix(wall * 0.89, window, detail);
        cityGlass = interior * detail * (1.0 - divider);
      } else {
        surface = cityTile(tile, coord, atlasDx, atlasDy) * district * (0.87 + 0.25 * seed);
        cityGlass = roof ? 0.0 : smoothstep(0.015, 0.082, surface.b - surface.r) * detail;
      }
      if (roof) {
        float rim = min(cityBox.z * 0.5 - abs(cityPos.x - cityBox.x), cityBox.w * 0.5 - abs(cityPos.z - cityBox.y));
        surface = mix(surface * 1.24, surface, smoothstep(0.36, 0.65, rim));
        surface *= mix(0.79, 1.0, smoothstep(0.55, 2.0, rim));
      } else {
        float band = max(1.0 - smoothstep(0.32, 0.72, cityUpper - cityPos.y), 1.0 - smoothstep(0.22, 0.68, edge));
        surface = mix(surface, vec3(0.31, 0.28, 0.24) * district, band * 0.73);
        surface *= mix(base < 1.0 ? 0.58 : 0.75, 1.0, smoothstep(0.0, base < 1.0 ? 6.0 : 2.6, rise));
      }
      vec3 sunDir = normalize(vec3(-0.62 + 0.26 * (seed - 0.5), 0.19 + seed * 0.10, -0.55));
      float glint = pow(max(0.0, dot(reflect(-sunDir, cityNormal), viewDir)), 44.0);
      cityEmission = vec3(1.0, 0.75, 0.42) * cityGlass * (step(0.92, panel) * detail * cityNight * 0.45 + glint * (0.06 + seed * 0.35));
      float lip = 1.0 - smoothstep(0.54, 0.96, cityUpper - cityPos.y);
      if (cityTrim.y > 0.0) cityEmission += mix(vec3(0.25, 0.65, 1.0), vec3(1.0, 0.53, 0.19), seed) * lip * (0.26 + cityNight);
      diffuseColor.rgb *= surface;
    `).replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.18, cityGlass);")
      .replace("#include <emissivemap_fragment>", "#include <emissivemap_fragment>\ntotalEmissiveRadiance += cityEmission;");
  };
  material.customProgramCacheKey = () => "flight-city-atlas";
  return { material, dispose: () => { material.dispose(); atlas.dispose(); } };
}

export function cityGroundOcclusion(city: FlightCityData) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const g = canvas.getContext("2d")!;
  const scale = canvas.width / (city.half * 2);
  const buildings = city.chunks.flatMap(chunk => chunk.buildings);
  g.fillStyle = "white";
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(scale, scale);
  g.translate(city.half, city.half);
  for (const { x, z, h, y0, w, d } of buildings) {
    const low = Math.min(0.38 * y0, 25);
    const dx = Math.min(h * 0.48, 68);
    const dz = Math.min(h * 0.42, 60);
    const x0 = x - w / 2;
    const x1 = x + w / 2;
    const z0 = z - d / 2;
    const z1 = z + d / 2;
    g.fillStyle = "rgba(22,27,32,0.10)";
    g.beginPath();
    g.moveTo(x0 + low, z0 + low);
    g.lineTo(x1 + low, z0 + low);
    g.lineTo(x1 + dx, z0 + dz);
    g.lineTo(x1 + dx, z1 + dz);
    g.lineTo(x0 + dx, z1 + dz);
    g.lineTo(x0 + low, z1 + low);
    g.closePath();
    g.fill();
    if (y0 > 0) continue;
    g.fillStyle = "rgba(30,35,42,0.12)";
    g.fillRect(x0 - 2.7, z0 - 2.7, w + 5.4, d + 5.4);
    g.fillStyle = "rgba(17,23,28,0.18)";
    g.fillRect(x0 - 1.1, z0 - 1.1, w + 2.2, d + 2.2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 4;
  return texture;
}

export function applyGroundOcclusion(material: THREE.MeshStandardMaterial, texture: THREE.Texture, half: number) {
  const compile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    compile(shader, renderer);
    shader.uniforms.cityGroundAO = { value: texture };
    shader.uniforms.cityGroundScale = { value: 0.5 / half };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      varying vec3 occlusionPos;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      vec4 groundPoint = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        groundPoint = instanceMatrix * groundPoint;
      #endif
      occlusionPos = (modelMatrix * groundPoint).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      uniform sampler2D cityGroundAO;
      uniform float cityGroundScale;
      varying vec3 occlusionPos;
    `).replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
      float buildingShade = texture2D(cityGroundAO, occlusionPos.xz * cityGroundScale + 0.5).r;
      diffuseColor.rgb *= mix(buildingShade, 1.0, smoothstep(0.5, 2.0, occlusionPos.y));
    `);
  };
  material.customProgramCacheKey = () => cacheKey + "-city-ground-occlusion";
}

export function flightPaving() {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      varying vec2 pavingPos;
      varying vec2 pavingUv;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      pavingPos = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xz;
      pavingUv = uv;
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      varying vec2 pavingPos;
      varying vec2 pavingUv;
    `).replace("#include <color_fragment>", `#include <color_fragment>
      vec2 p = pavingPos * 0.58;
      vec2 pixel = fract(p);
      vec2 fw = fwidth(p);
      vec2 grout = 1.0 - smoothstep(vec2(0.035), vec2(0.035) + fw, min(pixel, 1.0 - pixel));
      float seam = max(grout.x, grout.y) * (1.0 - smoothstep(0.08, 0.65, max(fw.x, fw.y)));
      bool grass = diffuseColor.g > diffuseColor.r * 1.09;
      float edge = min(min(pavingUv.x, pavingUv.y), min(1.0 - pavingUv.x, 1.0 - pavingUv.y));
      float trim = 1.0 - smoothstep(0.004, 0.022, edge);
      float grain = fract(sin(dot(floor(p), vec2(127.1, 311.7))) * 43758.5453);
      diffuseColor.rgb *= grass ? 0.89 + grain * 0.13 : (0.95 + grain * 0.09) * (1.0 - 0.27 * seam) * (1.0 + 0.25 * trim);
    `);
  };
  material.customProgramCacheKey = () => "flight-city-paving";
  return material;
}

function waterSlopeTexture() {
  const size = 128;
  const rand = mulberry32(931);
  const layers = [9, 19, 41].map((cells, band) => ({
    cells, weight: [1, 0.39, 0.13][band], values: Float32Array.from({ length: cells * cells }, rand),
  }));
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const heights = Float32Array.from({ length: size * size }, (_, i) => {
    const x = i % size;
    const y = Math.floor(i / size);
    return layers.reduce((sum, { cells, weight, values }) => {
      const u = x * cells / size, v = y * cells / size;
      const a = Math.floor(u), b = Math.floor(v);
      const c = (a + 1) % cells, d = (b + 1) % cells;
      const low = THREE.MathUtils.lerp(values[b * cells + a], values[b * cells + c], smooth(u - a));
      const high = THREE.MathUtils.lerp(values[d * cells + a], values[d * cells + c], smooth(u - a));
      return sum + weight * THREE.MathUtils.lerp(low, high, smooth(v - b));
    }, 0);
  });
  const data = new Uint8Array(size * size * 4);
  const height = (x: number, y: number) => heights[(y + size) % size * size + (x + size) % size];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    data[i] = 128 + Math.round(120 * THREE.MathUtils.clamp((height(x + 1, y) - height(x - 1, y)) * 4, -1, 1));
    data[i + 1] = 128 + Math.round(120 * THREE.MathUtils.clamp((height(x, y + 1) - height(x, y - 1)) * 4, -1, 1));
    data[i + 3] = 255;
  }
  const texture = new THREE.DataTexture(data, size, size);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

export function flightWater(night: number, canal: { x: number; width: number }) {
  const material = new THREE.MeshStandardMaterial({ roughness: 0.26 });
  const time = { value: 0 };
  const slopeTexture = waterSlopeTexture();
  const deep = new THREE.Color("#205866").lerp(new THREE.Color("#172738"), night);
  const shallows = new THREE.Color("#517975").lerp(new THREE.Color("#344753"), night);
  const horizon = new THREE.Color("#c6c7b2").lerp(new THREE.Color("#697089"), night);
  const sky = new THREE.Color("#6e9bc4").lerp(new THREE.Color("#192b4c"), night);
  material.onBeforeCompile = (shader) => {
    shader.uniforms.canalTime = time;
    shader.uniforms.canalSlope = { value: slopeTexture };
    shader.uniforms.canalSection = { value: new THREE.Vector2(canal.x, canal.width / 2) };
    shader.uniforms.canalDeep = { value: deep };
    shader.uniforms.canalShallows = { value: shallows };
    shader.uniforms.canalHorizon = { value: horizon };
    shader.uniforms.canalSky = { value: sky };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      varying vec3 canalPos;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      canalPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      uniform float canalTime;
      uniform sampler2D canalSlope;
      uniform vec2 canalSection;
      uniform vec3 canalDeep, canalShallows, canalHorizon, canalSky;
      varying vec3 canalPos;
    `).replace("#include <color_fragment>", `#include <color_fragment>
      vec2 p = vec2(canalPos.x - canalSection.x, canalPos.z);
      float bank = canalSection.y - abs(p.x);
      mat2 turn = mat2(0.60, 0.80, -0.80, 0.60);
      vec2 current = (texture2D(canalSlope, p * 0.016 + canalTime * vec2(0.005, -0.017)).rg * 255.0 - 128.0) / 127.0;
      vec2 chop = (texture2D(canalSlope, turn * p * 0.044 + canalTime * vec2(-0.026, 0.013)).rg * 255.0 - 128.0) / 127.0;
      vec2 gust = (texture2D(canalSlope, p.yx * 0.085 + canalTime * vec2(0.011, 0.024)).rg * 255.0 - 128.0) / 127.0;
      vec3 eyeOffset = cameraPosition - canalPos;
      float fade = 1.0 - smoothstep(140.0, 830.0, length(eyeOffset));
      vec2 broadSlope = current * 0.13 + (chop * turn) * (0.10 * fade);
      vec2 slope = broadSlope + gust.yx * (0.047 * fade * fade);
      vec3 waterNormal = normalize(vec3(-slope.x, 1.0, -slope.y));
      vec3 reflectionNormal = normalize(vec3(-broadSlope.x, 1.0, -broadSlope.y));
      vec3 toEye = normalize(eyeOffset);
      float fresnel = pow(1.0 - clamp(dot(waterNormal, toEye), 0.0, 1.0), 5.0);
      float skyHeight = max(0.0, reflect(-toEye, reflectionNormal).y);
      vec3 reflectedSky = mix(canalHorizon, canalSky, smoothstep(0.0, 0.58, skyHeight));
      float edgeWave = bank + 0.34 * current.x + 0.12 * chop.y;
      float foam = (1.0 - smoothstep(0.14, 1.10, abs(edgeWave)))
        * smoothstep(-0.18, 0.49, current.y + 0.28 * chop.x) * 0.21;
      diffuseColor.rgb = mix(canalShallows, canalDeep, smoothstep(0.0, 14.0, bank));
      diffuseColor.rgb *= 1.0 + current.y * chop.x * 0.12;
      diffuseColor.rgb = mix(diffuseColor.rgb, reflectedSky, 0.06 + 0.66 * fresnel + foam);
    `).replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
      roughnessFactor += (1.0 - fade) * 0.16;
    `).replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
      normal = normalize(mat3(viewMatrix) * waterNormal);
    `);
  };
  material.customProgramCacheKey = () => "flight-city-water";
  return { material, time, slopeTexture };
}
