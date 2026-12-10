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

  const walls = ["#6c8595", "#c3ad91", "#a07564", "#d8cbb5", "#53616a", "#c5b9a1"];
  walls.forEach((wall, i) => paint(i, () => {
    const glazed = i === 0 || i === 4;
    material(wall, glazed ? 0.045 : 0.12);
    if (i === 2 || i === 5) {
      for (let y = 3; y < TILE; y += i === 2 ? 7 : 18) {
        rect("rgba(238,223,202,0.28)", 0, y, TILE, 1);
        for (let x = (y % 2) * 13 + 1; x < TILE; x += 26) rect("rgba(238,223,202,0.28)", x, y, 1, i === 2 ? 7 : 18);
      }
    }
    if (glazed || i === 1) {
      const trim = glazed ? "#415560" : "#4e5350";
      pane(3, 11, 106, glazed ? 88 : 62, trim, i === 1);
      for (const x of [37, 74]) rect(trim, x, 11, glazed ? 4 : 3, glazed ? 88 : 62);
      rect(glazed ? "#374952" : "#908678", 0, 98, TILE, 4);
      if (i === 4) for (const x of [2, 37, 74, 107]) rect("#8d9493", x, 0, 3, TILE);
    } else {
      const trim = i === 2 ? "#cdb498" : "#9b8a76";
      pane(18, 17, 32, 54, trim);
      pane(62, 17, 32, 54, trim, true);
      if (i === 3) {
        rect("rgba(65,58,51,0.26)", 11, 77, 90, 15);
        rect("#a29683", 12, 62, 88, 17);
        for (let x = 15; x < 98; x += 6) rect("#5a605b", x, 61, 2, 14);
        rect("#dbcfb8", 11, 75, 90, 5);
      } else {
        rect("#d0bda2", 14, 71, 40, 3);
        rect("#d0bda2", 58, 71, 40, 3);
      }
    }
    rect("rgba(33,29,24,0.18)", 0, 105, TILE, 3);
    if (!glazed) rect("rgba(255,241,218,0.35)", 0, 109, TILE, 3);
  }));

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
      varying vec3 cityNormal;
      varying vec4 cityBox;
      varying vec4 cityParams;
      varying vec2 cityTrim;
      varying float cityUpper;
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
      varying vec3 cityNormal;
      varying vec4 cityBox;
      varying vec4 cityParams;
      varying vec2 cityTrim;
      varying float cityUpper;
      vec3 cityTile(float tile, vec2 uv) {
        vec2 st = (vec2(mod(tile, 4.0), floor(tile * 0.25)) + 0.0625 + fract(uv) * 0.875) * 0.25;
        return textureGrad(cityAtlas, st, dFdx(uv) * 0.21875, dFdy(uv) * 0.21875).rgb;
      }
      float cityGlass;
      vec3 cityEmission;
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
      float store = floor(fract(seed * 17.0 + floor(bay) * 0.37) * 4.0);
      float tile = roof ? (industrial ? 12.0 : (style == 2.0 || style == 3.0) && seed > 0.36 ? 10.0 : 11.0) : style;
      vec2 coord = roof ? cityPos.xz / (industrial ? 5.0 : 4.0) : vec2(bay, -row);
      bool shop = type == 1.0 && rise < 4.4 && !roof;
      if (shop) {
        tile = 6.0 + store;
        coord.y = 1.0 - clamp(rise / 4.4, 0.012, 0.988);
      } else if (type > 1.5 && !roof) {
        tile = industrial ? 14.0 : 13.0;
        coord.y = 1.0 - clamp(rise / max(1.0, cityUpper - base), 0.012, 0.988);
      }
      if (cityTrim.x > 0.0 && (roof || (type > 1.5 && !industrial))) tile = cityTrim.x;
      vec3 surface = cityTile(tile, coord);
      cityGlass = roof ? 0.0 : smoothstep(0.017, 0.095, surface.b - surface.r);
      vec3 district = industrial ? vec3(0.90, 1.02, 1.16) : riverside ? vec3(0.80, 1.11, 1.19) : vec3(1.22, 1.01, 0.84);
      surface *= district * (0.80 + 0.36 * seed);
      if (roof) {
        float rim = min(cityBox.z * 0.5 - abs(cityPos.x - cityBox.x), cityBox.w * 0.5 - abs(cityPos.z - cityBox.y));
        surface = mix(surface * 1.24, surface, smoothstep(0.36, 0.65, rim));
        surface *= mix(0.79, 1.0, smoothstep(0.55, 2.0, rim));
      } else {
        float band = max(1.0 - smoothstep(0.32, 0.72, cityUpper - cityPos.y), 1.0 - smoothstep(0.22, 0.68, edge));
        surface = mix(surface, vec3(0.31, 0.28, 0.24) * district, band * 0.73);
        surface *= mix(base < 1.0 ? 0.58 : 0.75, 1.0, smoothstep(0.0, base < 1.0 ? 6.0 : 2.6, rise));
      }
      vec3 viewDir = normalize(cameraPosition - cityPos);
      float grazing = 1.0 - abs(dot(viewDir, cityNormal));
      vec3 skyTint = mix(vec3(0.11, 0.16, 0.20), vec3(0.28, 0.40, 0.55), clamp(viewDir.y * 2.2 + 0.25, 0.0, 1.0));
      surface = mix(surface, skyTint * (0.72 + 0.55 * seed), cityGlass * grazing * (0.78 - 0.65 * cityNight));
      vec3 sunDir = normalize(vec3(-0.62 + 0.26 * (seed - 0.5), 0.19 + seed * 0.10, -0.55));
      float glint = pow(max(0.0, dot(reflect(-sunDir, cityNormal), viewDir)), 44.0);
      float lit = fract(sin(dot(floor(vec2(bay, row)) + seed, vec2(127.1, 311.7))) * 43758.5453);
      cityEmission = vec3(1.0, 0.75, 0.42) * cityGlass * (step(0.68, lit) * (0.025 + cityNight * 0.45) + glint * (0.1 + seed * 0.55));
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

export function flightWater(night: number, canal: { x: number; width: number }) {
  const material = new THREE.MeshStandardMaterial({ color: "#426a6f", roughness: 0.37, metalness: 0.18 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.canalLight = { value: 1 - night * 0.72 };
    shader.uniforms.canalSection = { value: new THREE.Vector2(canal.x, 2 / canal.width) };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", `#include <common>
      varying vec3 canalPos;
    `).replace("#include <begin_vertex>", `#include <begin_vertex>
      canalPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
    `);
    shader.fragmentShader = shader.fragmentShader.replace("#include <common>", `#include <common>
      uniform float canalLight;
      uniform vec2 canalSection;
      varying vec3 canalPos;
    `).replace("#include <color_fragment>", `#include <color_fragment>
      float depth = 1.0 - abs(canalPos.x - canalSection.x) * canalSection.y;
      float ripple = sin(canalPos.z * 0.83 + sin(canalPos.x * 0.14)) * sin(canalPos.x * 0.25 + canalPos.z * 0.28);
      ripple *= 1.0 - smoothstep(0.3, 2.0, fwidth(canalPos.z));
      float viewHeight = abs(normalize(cameraPosition - canalPos).y);
      diffuseColor.rgb *= mix(vec3(0.67, 0.93, 0.93), vec3(1.08, 1.18, 1.04), smoothstep(0.0, 0.14, depth));
      diffuseColor.rgb *= 1.0 + ripple * 0.12;
      diffuseColor.rgb += vec3(0.14, 0.23, 0.28) * pow(1.0 - viewHeight, 4.0) * canalLight;
    `);
  };
  material.customProgramCacheKey = () => "flight-city-water";
  return material;
}
