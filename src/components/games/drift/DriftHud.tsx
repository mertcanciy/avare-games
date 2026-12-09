"use client";

// NFSU2-inspired HUD widgets for Drift: circular RPM tachometer + gear + N2O
// bottle gauge, live Bayview circuit minimap, drift combo grace bar, and
// tuner car style presets. Zero backdrop-blur (per AGENTS.md performance rules).

import { useMemo } from "react";
import { Volume2, VolumeX, Palette } from "lucide-react";
import type { Track } from "./route";
import { useIsTouch } from "../shared/useDevice";

export interface CarStyle {
  name: string;
  paint: string;
  glow: string;
}

export const CAR_STYLES: CarStyle[] = [
  { name: "Gece Moru", paint: "#a21caf", glow: "#c026d3" },
  { name: "Bayside Mavi", paint: "#1d4ed8", glow: "#00f0ff" },
  { name: "Underground Yeşil", paint: "#16a34a", glow: "#39ff14" },
  { name: "Sunset Turuncu", paint: "#ea580c", glow: "#ff9e00" },
  { name: "İnci Beyaz", paint: "#e5e7eb", glow: "#ff2a85" },
];

export const CAM_LABELS = ["Takip", "Alçak", "Kaput"] as const;

/* ---------------- Circular RPM Tachometer + Gear + N2O ---------------- */

const TACH_R = 54;
const TACH_CIRC = 2 * Math.PI * TACH_R;
const TACH_SPAN = 0.72; // 260° sweep
const TACH_ARC = TACH_CIRC * TACH_SPAN;

export function TachCluster({
  speed,
  rpm,
  gear,
  nitro,
  nitroOn,
  boost,
}: {
  speed: number;
  rpm: number;
  gear: number;
  nitro: number;
  nitroOn: boolean;
  boost: number;
}) {
  const touch = useIsTouch();
  const rpmFrac = Math.max(0, Math.min(1, rpm / 8500));
  const redline = rpm > 7100;
  const fillLen = TACH_ARC * rpmFrac;
  const gearLabel = gear < 0 ? "R" : String(gear);

  if (touch) {
    // compact N2O + gear strip centered at bottom (between wheel and pedals)
    return (
      <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center narrow:bottom-[14.5rem]">
        <div className="flex items-center gap-2.5 rounded-full bg-[#090c18]/90 px-3 py-1.5 text-white ring-1 ring-white/15">
          <span
            className="grid size-6 place-items-center rounded-full text-[12px] font-black tabular-nums"
            style={{ background: redline ? "#ef4444" : "#9333ea" }}
          >
            {gearLabel}
          </span>
          <div className="w-20">
            <div className="flex justify-between text-[9px] font-bold tracking-wider text-sky-300">
              <span>N2O</span>
              <span className="tabular-nums">{Math.round(nitro * 100)}%</span>
            </div>
            <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-white/15">
              <div
                className="h-full rounded-full transition-[width] duration-75"
                style={{
                  width: `${Math.round(nitro * 100)}%`,
                  background: nitroOn ? "#38bdf8" : "linear-gradient(90deg, #0284c7, #38bdf8)",
                }}
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pointer-events-none absolute bottom-[78px] right-5 flex items-end gap-3 select-none">
      {/* N2O vertical bottle bar */}
      <div className="flex flex-col items-center rounded-2xl bg-[#090c18]/92 px-2.5 py-2.5 text-white ring-1 ring-white/12 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.8)]">
        <span
          className={`text-[10px] font-black tracking-widest ${nitroOn ? "text-sky-300 animate-pulse" : "text-sky-400/90"}`}
        >
          N2O
        </span>
        <div className="relative mt-1.5 h-24 w-3 overflow-hidden rounded-full bg-white/10">
          <div
            className="absolute inset-x-0 bottom-0 rounded-full transition-[height] duration-75"
            style={{
              height: `${Math.round(nitro * 100)}%`,
              background: nitroOn
                ? "linear-gradient(180deg, #e0f2fe 0%, #38bdf8 55%, #0284c7 100%)"
                : "linear-gradient(180deg, #38bdf8 0%, #0284c7 100%)",
              boxShadow: nitroOn ? "0 0 12px #38bdf8" : "none",
            }}
          />
        </div>
        <span className="mt-1.5 text-[10px] font-bold tabular-nums text-white/75">{Math.round(nitro * 100)}</span>
      </div>

      {/* Circular RPM + Speedometer + Gear */}
      <div className="relative grid size-[138px] place-items-center rounded-full bg-[#090c18]/92 text-white ring-1 ring-white/12 shadow-[0_14px_38px_-14px_rgba(0,0,0,0.85)]">
        <svg viewBox="0 0 132 132" className="absolute inset-0 size-full -rotate-[226deg]" aria-hidden>
          {/* background arc */}
          <circle
            cx="66"
            cy="66"
            r={TACH_R}
            fill="none"
            stroke="rgba(255,255,255,0.12)"
            strokeWidth="9"
            strokeDasharray={`${TACH_ARC} ${TACH_CIRC}`}
            strokeLinecap="round"
          />
          {/* redline zone marker (last 18% of arc) */}
          <circle
            cx="66"
            cy="66"
            r={TACH_R}
            fill="none"
            stroke="rgba(239,68,68,0.45)"
            strokeWidth="9"
            strokeDasharray={`${TACH_ARC * 0.18} ${TACH_CIRC}`}
            strokeDashoffset={-TACH_ARC * 0.82}
            strokeLinecap="round"
          />
          {/* live RPM fill */}
          <circle
            cx="66"
            cy="66"
            r={TACH_R}
            fill="none"
            stroke={nitroOn ? "#38bdf8" : redline ? "#ef4444" : "#c026d3"}
            strokeWidth="9"
            strokeDasharray={`${fillLen} ${TACH_CIRC}`}
            strokeLinecap="round"
          />
        </svg>

        <div className="relative flex flex-col items-center">
          <span className="text-[10px] font-bold tracking-widest text-white/50">KM/H</span>
          <span
            className="text-[32px] font-black leading-none tracking-[-0.04em] tabular-nums"
            style={{ color: nitroOn ? "#7dd3fc" : "#ffffff" }}
          >
            {speed}
          </span>
          <div className="mt-1.5 flex items-center gap-1.5">
            <span
              className="grid size-6 place-items-center rounded-md text-[12px] font-black tabular-nums"
              style={{ background: redline ? "#ef4444" : "rgba(255,255,255,0.14)" }}
            >
              {gearLabel}
            </span>
            {/* mini turbo boost bar */}
            <div className="flex flex-col">
              <span className="text-[8px] font-bold tracking-wider text-amber-300/90">TURBO</span>
              <div className="h-1.5 w-10 overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.round(boost * 100)}%`,
                    background: nitroOn ? "#38bdf8" : "#f59e0b",
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------------- Bayview Circuit Minimap ---------------- */

export function MiniMap({
  track,
  x,
  z,
  heading,
  nextGate,
}: {
  track: Track;
  x: number;
  z: number;
  heading: number;
  nextGate: number;
}) {
  const touch = useIsTouch();
  const map = useMemo(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of track.path) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const pad = 42;
    minX -= pad;
    maxX += pad;
    minZ -= pad;
    maxZ += pad;
    const span = Math.max(maxX - minX, maxZ - minZ);
    const ox = (minX + maxX) / 2 - span / 2;
    const oz = (minZ + maxZ) / 2 - span / 2;
    const toSvg = (wx: number, wz: number) => ({
      sx: ((wx - ox) / span) * 120 + 8,
      sy: ((wz - oz) / span) * 120 + 8,
    });
    const pts = track.path
      .map((p) => {
        const s = toSvg(p.x, p.z);
        return `${s.sx.toFixed(1)},${s.sy.toFixed(1)}`;
      })
      .join(" ");
    const gates = track.gates.map((g) => toSvg(g.x, g.z));
    return { pts, gates, toSvg };
  }, [track]);

  if (touch) return null;

  const carPt = map.toSvg(x, z);
  const gatePt = map.gates[nextGate] ?? map.gates[0];
  // heading 0 = +Z (down on SVG), +PI/2 = +X (right on SVG)
  const deg = 180 - (heading * 180) / Math.PI;

  return (
    <div className="pointer-events-none absolute bottom-[68px] left-5 overflow-hidden rounded-2xl bg-[#090c18]/90 p-1.5 ring-1 ring-white/12 shadow-[0_12px_32px_-12px_rgba(0,0,0,0.85)]">
      <svg viewBox="0 0 136 136" className="size-[126px]" aria-hidden>
        {/* track glow */}
        <polyline points={map.pts} fill="none" stroke="rgba(192,38,211,0.38)" strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={map.pts} fill="none" stroke="#e2e8f0" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
        {/* next checkpoint beacon */}
        <circle cx={gatePt.sx} cy={gatePt.sy} r="5.5" fill="rgba(255,212,0,0.28)" />
        <circle cx={gatePt.sx} cy={gatePt.sy} r="3" fill="#ffd400" />
        {/* player arrow */}
        <g transform={`translate(${carPt.sx.toFixed(1)}, ${carPt.sy.toFixed(1)}) rotate(${deg.toFixed(0)})`}>
          <polygon points="0,-6.5 4.8,5.5 0,2.8 -4.8,5.5" fill="#00f0ff" stroke="#090c18" strokeWidth="1" />
        </g>
      </svg>
    </div>
  );
}

/* ---------------- Live Drift Combo & Grace Bar ---------------- */

export function DriftComboOverlay({
  drifting,
  chain,
  mult,
  angle,
  grace,
  accent,
}: {
  drifting: boolean;
  chain: number;
  mult: number;
  angle: number;
  /** 0..1 remaining time before chain banks (1 = actively drifting) */
  grace: number;
  accent: string;
}) {
  if (!drifting && chain <= 0) return null;
  return (
    <div className="hud-avoid-song pointer-events-none absolute inset-x-0 top-[4.4rem] flex flex-col items-center short:top-14 narrow:top-28">
      <div className="flex items-baseline gap-2.5">
        <span
          className="text-3xl font-black italic tracking-wider short:text-2xl"
          style={{
            color: drifting ? accent : "#f97316",
            textShadow: "0 2px 14px rgba(0,0,0,0.85)",
            WebkitTextStroke: "0.75px rgba(255,255,255,0.85)",
          }}
        >
          {drifting ? "DRIFT" : "ZİNCİR"} {mult > 1 ? `×${mult.toFixed(1)}` : ""}
        </span>
        {drifting && (
          <span className="rounded-full bg-[#090c18]/85 px-2 py-0.5 text-[12px] font-bold tabular-nums text-sky-300 ring-1 ring-sky-400/40">
            {angle}°
          </span>
        )}
      </div>
      {/* live chain score + grace timer bar */}
      <div className="mt-1 flex items-center gap-2 rounded-full bg-[#090c18]/88 px-3 py-1 text-white ring-1 ring-white/15">
        <span className="text-[14px] font-extrabold tabular-nums text-amber-300">+{chain}</span>
        <div className="h-1.5 w-20 overflow-hidden rounded-full bg-white/15">
          <div
            className="h-full rounded-full transition-[width] duration-75"
            style={{
              width: `${Math.round(Math.max(0, Math.min(1, grace)) * 100)}%`,
              background: drifting ? "#00f0ff" : "#f97316",
            }}
          />
        </div>
      </div>
    </div>
  );
}

/* ---------------- Compact Controls Pill (Style + Mute) ---------------- */

export function QuickToolbar({
  styleName,
  styleGlow,
  camName,
  muted,
  onCycleStyle,
  onToggleMute,
}: {
  styleName: string;
  styleGlow: string;
  camName: string;
  muted: boolean;
  onCycleStyle: () => void;
  onToggleMute: () => void;
}) {
  const touch = useIsTouch();
  if (touch) return null;
  return (
    <div className="pointer-events-auto absolute left-4 top-[62px] flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={onCycleStyle}
        title="Araç rengi & neon (V)"
        className="flex items-center gap-1.5 rounded-full bg-[#090c18]/88 px-3 py-1.5 text-[12px] font-semibold text-white ring-1 ring-white/15 transition hover:bg-[#13182e]"
      >
        <span className="size-2.5 rounded-full" style={{ background: styleGlow, boxShadow: `0 0 8px ${styleGlow}` }} />
        <Palette className="size-3.5 text-white/70" />
        <span>{styleName}</span>
        <kbd className="ml-0.5 rounded bg-white/12 px-1 text-[10px] text-white/75">V</kbd>
      </button>
      <button
        type="button"
        onClick={onToggleMute}
        title="Motor & lastik sesi (M)"
        className="flex items-center gap-1.5 rounded-full bg-[#090c18]/88 px-2.5 py-1.5 text-[12px] font-semibold text-white ring-1 ring-white/15 transition hover:bg-[#13182e]"
      >
        {muted ? <VolumeX className="size-3.5 text-rose-400" /> : <Volume2 className="size-3.5 text-sky-300" />}
        <kbd className="rounded bg-white/12 px-1 text-[10px] text-white/75">M</kbd>
      </button>
      <span className="pointer-events-none rounded-full bg-[#090c18]/78 px-2.5 py-1.5 text-[11px] font-medium text-white/75 ring-1 ring-white/10">
        Kamera: <strong className="text-white">{camName}</strong> <kbd className="ml-0.5 rounded bg-white/12 px-1 text-[10px]">C</kbd>
      </span>
    </div>
  );
}
