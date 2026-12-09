"use client";

import { useEffect, useRef, type ReactNode } from "react";
import Link from "next/link";
import { Crosshair, Gamepad2, Play } from "lucide-react";
import { useLoginDialog, useMusicStore } from "@/lib/store";
import { PLANES, PLANE_IDS, PREVIEW_CAMERAS, type PlaneId, type PreviewCamera } from "./planes";
import { FLIGHT_ROUTES, type RouteId } from "./routes";

const STAT_LABELS = ["Hız", "Manevra", "Denge"] as const;
const TOOL_BUTTON = "cursor-pointer whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-2.5 py-2 text-xs font-medium text-slate-100 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-sky-300";

export default function FlightMenu({
  planeId,
  routeId,
  previewCamera,
  onPlane,
  onRoute,
  onCamera,
  begin,
  ready,
  keyboardEnabled,
  controls,
  songToggle,
}: {
  planeId: PlaneId;
  routeId: RouteId;
  previewCamera: PreviewCamera;
  onPlane: (id: PlaneId) => void;
  onRoute: (id: RouteId) => void;
  onCamera: (camera: PreviewCamera) => void;
  begin: () => void;
  ready: boolean;
  keyboardEnabled: boolean;
  controls: ReactNode;
  songToggle?: ReactNode;
}) {
  const planes = useRef<HTMLDivElement>(null);
  const help = useRef<HTMLDetailsElement>(null);
  const loginOpen = useLoginDialog((state) => state.open);
  const songOpen = useMusicStore((state) => state.open);
  const avoidSongDock = !!songToggle && !songOpen;

  useEffect(() => {
    if (!keyboardEnabled || loginOpen) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (event.key === "Escape" && help.current?.open) {
        help.current.open = false;
        help.current.querySelector("summary")?.focus();
        return;
      }
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || help.current?.open) return;
      if (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [data-camera-choices], [data-route-choices]"))) return;
      const amount = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
      if (amount === 0) return;
      event.preventDefault();
      const next = PLANE_IDS[(PLANE_IDS.indexOf(planeId) + amount + PLANE_IDS.length) % PLANE_IDS.length];
      onPlane(next);
      if (planes.current?.contains(document.activeElement)) {
        planes.current.querySelector<HTMLButtonElement>(`[data-plane="${next}"]`)?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keyboardEnabled, loginOpen, onPlane, planeId]);

  return (
    <section aria-label="Uçak ve rota seçimi" className="pointer-events-none absolute inset-0 z-30 text-white">
      <div className="absolute inset-x-0 top-0 h-36 bg-linear-to-b from-slate-950/70 to-transparent" />
      <div className="hud-avoid-song flight-menu-toolbar absolute inset-x-0 top-[max(4rem,env(safe-area-inset-top))] px-2 min-[800px]:top-4 short:top-2.5">
        <div className="flight-menu-tools relative mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-1.5 min-[800px]:mr-2 short:mr-0">
          <div data-camera-choices className="pointer-events-auto flex max-w-full flex-wrap items-center gap-0.5 rounded-2xl border border-white/20 bg-slate-950/90 p-1 shadow-lg" role="group" aria-label="Kamera açıları">
            <Crosshair aria-hidden className="mx-1 hidden size-3.5 text-sky-300 sm:block" />
            {PREVIEW_CAMERAS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={previewCamera === id}
                onClick={() => onCamera(id)}
                className="min-h-8 cursor-pointer rounded-full px-2.5 text-xs font-semibold text-slate-200 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-sky-300 aria-pressed:bg-sky-200 aria-pressed:text-slate-950 short:px-2"
              >
                {label}
              </button>
            ))}
          </div>
          <details ref={help} className="pointer-events-auto">
            <summary className={`flex min-h-9 list-none items-center gap-1.5 bg-slate-950/90 [&::-webkit-details-marker]:hidden ${TOOL_BUTTON}`}>
              <Gamepad2 aria-hidden className="size-4 text-sky-300" />
              Kontroller
            </summary>
            <div className="absolute right-0 top-full z-10 mt-2 max-h-[min(45dvh,26rem)] w-80 max-w-full overflow-y-auto overscroll-contain rounded-xl border border-white/20 bg-paper p-4 text-ink shadow-xl">
              {controls}
              <Link href="/liderlik?oyun=f16" className="mt-3 inline-flex min-h-8 items-center text-sm font-semibold text-ink underline underline-offset-4">
                Liderlik tablosu
              </Link>
            </div>
          </details>
          {songToggle && (
            <div className="pointer-events-auto max-w-full rounded-full border border-white/30 bg-paper px-3 text-ink shadow-lg">
              {songToggle}
            </div>
          )}
        </div>
      </div>

      <div className={`absolute inset-x-0 bottom-0 bg-linear-to-t from-slate-950 via-slate-950/75 to-transparent px-[max(0.65rem,env(safe-area-inset-left))] pt-12 short:pt-7 ${avoidSongDock ? "pb-20 min-[1050px]:pr-64 min-[1050px]:pb-3" : "pb-[max(0.75rem,env(safe-area-inset-bottom))]"}`}>
        <div className="mx-auto flex max-w-5xl flex-col items-stretch gap-2 md:flex-row md:items-end short:flex-row short:items-end">
          <div className="flex-1">
            <p className="mb-1 px-1 text-[10px] font-bold tracking-widest text-sky-200 uppercase short:hidden">Rota seç</p>
            <div data-route-choices role="group" aria-label="Rotalar" className="pointer-events-auto mb-2 grid grid-cols-3 gap-1.5">
              {FLIGHT_ROUTES.map((route) => (
                <button
                  key={route.id}
                  type="button"
                  aria-pressed={routeId === route.id}
                  onClick={() => onRoute(route.id)}
                  className="min-w-0 cursor-pointer rounded-lg border border-white/20 bg-slate-950/90 px-2 py-1.5 text-left shadow-lg hover:border-sky-300/60 focus-visible:outline-2 focus-visible:outline-sky-300 aria-pressed:border-sky-300 aria-pressed:bg-sky-950 sm:px-3"
                >
                  <span className="block text-xs leading-tight font-bold">{route.name}</span>
                  <span className="mt-0.5 hidden text-[10px] leading-tight text-sky-200 sm:block short:hidden">{route.description}</span>
                  <span className="mt-0.5 block text-[10px] leading-tight text-slate-300 short:hidden">{route.gates.length} halka</span>
                </button>
              ))}
            </div>
            <div className="mb-1.5 flex items-center justify-between gap-2 px-1 text-[10px] font-bold tracking-widest text-sky-200 uppercase short:hidden">
              <span>Uçak seç</span>
              <span aria-hidden>← / →</span>
            </div>
            <div ref={planes} role="group" aria-label="Uçaklar" className="pointer-events-auto grid grid-cols-2 gap-1.5 min-[520px]:grid-cols-4 short:grid-cols-4">
              {PLANE_IDS.map((id) => {
                const { name, role, stats } = PLANES[id];
                return (
                  <button
                    key={id}
                    type="button"
                    data-plane={id}
                    aria-pressed={planeId === id}
                    onClick={() => onPlane(id)}
                    className="min-w-0 cursor-pointer rounded-xl border border-white/20 bg-slate-950/90 p-2.5 text-left shadow-lg transition-colors hover:border-sky-300/60 focus-visible:outline-2 focus-visible:outline-sky-300 aria-pressed:border-sky-300 aria-pressed:bg-sky-950 short:p-1.5 sm:p-3"
                  >
                    <span className="block text-xs leading-tight font-bold text-white sm:text-sm">{name}</span>
                    <span className="mt-0.5 block text-[10px] leading-tight text-sky-200">{role}</span>
                    <span className="mt-2 grid gap-0.5 short:mt-1">
                      {stats.map((value, i) => (
                        <span key={STAT_LABELS[i]} aria-label={`${STAT_LABELS[i]}: ${value}/5`} className="flex items-center justify-between gap-1 text-[9px] leading-tight text-slate-300">
                          <span aria-hidden>{STAT_LABELS[i]}</span>
                          <span aria-hidden className="grid w-[45%] grid-cols-5 gap-0.5">
                            {Array.from({ length: 5 }, (_, j) => (
                              <span key={j} className={`h-[3px] rounded-full ${j < value ? "bg-sky-300" : "bg-white/15"}`} />
                            ))}
                          </span>
                        </span>
                      ))}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
          <button
            type="button"
            disabled={!ready}
            onClick={begin}
            className="pointer-events-auto inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-xl bg-sky-200 px-4 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300 disabled:cursor-wait disabled:opacity-60 short:px-2.5"
          >
            <Play aria-hidden className="size-4 fill-current" />
            Uçuşa Başla
          </button>
        </div>
      </div>
    </section>
  );
}
