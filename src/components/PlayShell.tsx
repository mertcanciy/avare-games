"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Maximize2, Minimize2 } from "lucide-react";
import { GameInfo } from "@/lib/games";
import { useHydrated, useLoginDialog, useUserStore } from "@/lib/store";
import { beginSession, flushScore, sessionCreditedPoints, sessionPendingPoints, setPlaying, subscribeSession } from "@/lib/sessionScore";
import { BoardList, MyRank, refreshBoards } from "@/components/site/Leaderboard";
import { music, useMusicStore } from "@/lib/musicEngine";
import { MUSIC } from "@/lib/music";
import { GAME_COMPONENTS } from "@/components/games";
import FlightMenu from "@/components/games/f16/FlightMenu";
import { DEFAULT_PLANE, PLANE_STORAGE_KEY, isPlaneId, type PlaneId, type PreviewCamera } from "@/components/games/f16/planes";
import { DEFAULT_ROUTE, type RouteId } from "@/components/games/f16/routes";
import TouchControls, { TOUCH_HELP } from "@/components/games/shared/TouchControls";
import { useIsPortrait, useIsTouch } from "@/components/games/shared/useDevice";
import { measureDisplayHz } from "@/components/games/shared/input";
import { setSceneHold } from "@/components/games/shared/World";
import { recordingRequested, shareTouchRecording, startTouchRecording, touchRecordingSize } from "@/components/games/shared/touchRecorder";

const noop = () => () => {};
import { Keys, Pill } from "@/components/site/Chrome";

function canFullscreen() {
  if (typeof document === "undefined" || !document.documentElement.requestFullscreen) return false;
  // installed app (manifest display: fullscreen) is already full screen: nothing to toggle
  return !window.matchMedia("(display-mode: fullscreen)").matches;
}

const defaultPlane = () => DEFAULT_PLANE;

function storedPlane() {
  try {
    const id = localStorage.getItem(PLANE_STORAGE_KEY);
    if (isPlaneId(id)) return id;
  } catch {
    // Selection still works when storage is blocked.
  }
  return DEFAULT_PLANE;
}

async function enterLandscapeFullscreen() {
  try {
    if (canFullscreen() && !document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: "hide" });
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    await o.lock?.("landscape");
  } catch {
    // iOS Safari and some browsers refuse; the rotate hint covers that case
  }
}

export default function PlayShell({ game }: { game: GameInfo }) {
  const router = useRouter();
  const user = useUserStore((s) => s.user);
  const showLogin = useLoginDialog((s) => s.show);
  const hydrated = useHydrated();
  const touch = useIsTouch();
  const portrait = useIsPortrait();
  // start sheet → playing ⇄ paused (touch: back gesture / app in background)
  const [phase, setPhase] = useState<"start" | "play" | "paused">("start");
  const started = phase === "play";
  const f16 = game.slug === "f16";
  const showFlightMenu = f16 && phase === "start";
  const preferredPlane = useSyncExternalStore(noop, f16 ? storedPlane : defaultPlane, defaultPlane);
  const [chosenPlane, setChosenPlane] = useState<PlaneId | null>(null);
  const [routeId, setRouteId] = useState<RouteId>(DEFAULT_ROUTE);
  const openRouteMenu = useCallback(() => setPhase("start"), []);
  const [previewCamera, setPreviewCamera] = useState<PreviewCamera>("orbit");
  const planeId = chosenPlane ?? preferredPlane;
  const choosePlane = useCallback((id: PlaneId) => {
    setChosenPlane(id);
    try {
      localStorage.setItem(PLANE_STORAGE_KEY, id);
    } catch {
      // Selection still works when storage is blocked.
    }
  }, []);
  const [hzReady, setHzReady] = useState(false);
  // real-device testing: ?rec=1 records the touches (see touchRecorder.ts)
  const recording = useSyncExternalStore(noop, recordingRequested, () => false);
  const recStarted = useRef(false);
  useEffect(() => {
    if (!recording || phase !== "play" || recStarted.current) return;
    recStarted.current = true;
    startTouchRecording(game.slug);
  }, [recording, phase, game.slug]);
  const [showControls, setShowControls] = useState(false);
  const [portraitOk, setPortraitOk] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const userLeftFullscreen = useRef(false);
  const hold = phase === "paused" || (phase === "play" && touch && portrait && !portraitOk);

  /*
   * Leaderboard: the points earned in this visit go to the server when the
   * player leaves (and on pause / app to background, so nothing is lost if the
   * phone kills the tab). See lib/sessionScore.ts.
   */
  useEffect(() => {
    beginSession(game.slug);
    return () => {
      setPlaying(false);
      void flushScore().then(refreshBoards);
    };
  }, [game.slug]);

  useEffect(() => {
    if (hydrated && user?.id) void flushScore().then(refreshBoards);
  }, [hydrated, user?.id]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flushScore();
    };
    const onPageHide = (event: PageTransitionEvent) => void flushScore(!event.persisted);
    const onOnline = () => void flushScore().then(refreshBoards);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  useEffect(() => {
    setPlaying(phase === "play");
    if (phase === "paused") void flushScore().then(refreshBoards);
  }, [phase]);

  useEffect(() => {
    setSceneHold(hold);
  }, [hold]);

  useEffect(() => () => setSceneHold(false), []);

  // before the 3D scene loads, while frames are still cheap (see World.tsx adaptive quality)
  useEffect(() => {
    let alive = true;
    void measureDisplayHz().then(() => {
      if (alive) setHzReady(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  /*
   * Touch, while playing: the edge swipe (iOS Safari) / back gesture (Android)
   * is easy to trigger by accident with a thumb on the left controls, and it
   * used to leave the game. A same-URL history entry catches it: the first
   * "back" pauses, a second one really goes back. Also pause when the app goes
   * to the background, so coming back doesn't drop you into a crash.
   */
  useEffect(() => {
    if (!touch || phase !== "play") return;
    // keeps Next.js' own history state (its patched pushState passes __NA entries through)
    window.history.pushState({ ...window.history.state, saygimdanPause: true }, "");
    let popped = false;
    const onPop = () => {
      popped = true;
      setPhase("paused");
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") setPhase("paused");
    };
    const onFullscreenChange = () => {
      if (document.fullscreenElement) {
        userLeftFullscreen.current = false;
        return;
      }
      if (userLeftFullscreen.current) {
        userLeftFullscreen.current = false;
        return;
      }
      setPhase("paused");
    };
    window.addEventListener("popstate", onPop);
    document.addEventListener("visibilitychange", onHide);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("visibilitychange", onHide);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      // paused some other way: drop the guard entry again (unless the page is going away)
      if (!popped && window.history.state?.saygimdanPause && window.location.pathname === `/play/${game.slug}`) window.history.back();
    };
  }, [touch, phase, game.slug]);

  const GameComponent = GAME_COMPONENTS[game.slug];
  const FlightGame = GAME_COMPONENTS.f16;

  const begin = () => {
    // opened by link while signed out: sign in first (then Başlat again)
    if (!user) return showLogin(null);
    // first, and synchronously: browsers only allow sound to start inside the
    // click itself. The song comes along unless the visitor turned it off
    // ("Şarkıyla oyna" below, remembered). Desktop only: no song on touch devices.
    if (!touch) music.playWithGame();
    setPhase("play");
    if (touch) void enterLandscapeFullscreen();
  };

  const toggleFullscreen = () => {
    if (document.fullscreenElement) {
      userLeftFullscreen.current = true;
      void document.exitFullscreen();
    } else {
      userLeftFullscreen.current = false;
      void enterLandscapeFullscreen();
    }
  };

  return (
    <main className="relative h-dvh w-full touch-none overflow-hidden overscroll-none bg-[#c9d4de] select-none">
      {hydrated && hzReady && (f16 ? (
        <FlightGame started={started} planeId={planeId} routeId={routeId} previewCamera={showFlightMenu ? previewCamera : undefined} onRouteMenu={openRouteMenu} />
      ) : <GameComponent started={started} />)}

      {/* top-left: way back + where you are (compact on phones) */}
      <div className="absolute left-[max(1rem,env(safe-area-inset-left))] top-4 z-40 flex items-center gap-2 short:left-[max(0.75rem,env(safe-area-inset-left))] short:top-[max(0.625rem,env(safe-area-inset-top))] short:gap-1.5 narrow:gap-1.5">
        <Link
          href="/games"
          onClick={(e) => {
            if (touch && phase === "play" && window.history.state?.saygimdanPause) {
              e.preventDefault();
              router.replace("/games");
            }
          }}
          aria-label="Oyunlara dön"
          className="inline-flex h-10 items-center gap-2 rounded-full border border-line bg-paper/95 pl-3 pr-4 text-[14px] font-medium text-ink hover:border-ink short:size-9 short:justify-center short:p-0 narrow:size-9 narrow:justify-center narrow:p-0"
        >
          <ArrowLeft className="size-4" />
          <span className="short:hidden narrow:hidden">Oyunlar</span>
        </Link>
        <span className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-[14px] font-semibold tracking-[-0.01em] text-paper ring-1 ring-white/30 short:h-9 short:px-3 short:text-[13px] narrow:h-9 narrow:px-3 narrow:text-[13px]">
          {game.title}
        </span>
        {touch && canFullscreen() && (
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={fullscreen ? "Tam ekrandan çık" : "Tam ekran"}
            className="grid size-10 place-items-center rounded-full border border-line bg-paper/95 text-ink short:size-9 narrow:size-9"
          >
            {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </button>
        )}
        {recording && started && (
          // recording on: tap to pause and share the recording
          <button
            type="button"
            onClick={() => setPhase("paused")}
            className="inline-flex h-9 items-center gap-1.5 rounded-full bg-paper/95 px-3 text-[12.5px] font-semibold text-ink"
          >
            <span aria-hidden className="size-2 animate-pulse rounded-full bg-red" />
            Kayıt
          </button>
        )}
      </div>

      {/* touch controls, or the keyboard reference on desktop */}
      {touch && (started || (game.slug === "f16" && phase === "paused")) && <TouchControls slug={game.slug} active={started} />}
      {started && !touch && (
        <div className="absolute bottom-4 left-4 z-20 max-w-[20rem]">
          {showControls && <ControlsCard game={game} className="mb-2 animate-fade-up" />}
          <button
            type="button"
            onClick={() => setShowControls((v) => !v)}
            aria-expanded={showControls}
            className="inline-flex h-10 items-center rounded-full border border-line bg-paper/95 px-4 text-[14px] font-medium text-ink hover:border-ink"
          >
            {showControls ? "Kontrolleri gizle" : "Kontroller"}
          </button>
        </div>
      )}

      {showFlightMenu && (
        <FlightMenu
          planeId={planeId}
          routeId={routeId}
          previewCamera={previewCamera}
          onPlane={choosePlane}
          onRoute={setRouteId}
          onCamera={setPreviewCamera}
          begin={begin}
          ready={hydrated && hzReady}
          keyboardEnabled={!touch || !portrait || portraitOk}
          songToggle={hydrated && !touch ? <SongToggle /> : undefined}
          controls={touch ? (
            <ul className="grid list-disc gap-1.5 pl-4 text-sm">
              {TOUCH_HELP.f16.map((line) => <li key={line}>{line}</li>)}
            </ul>
          ) : <ControlsList game={game} />}
        />
      )}

      {/* start / pause sheet (landscape phones: two columns so it fits without scrolling) */}
      {!started && !showFlightMenu && (
        <div
          className={`absolute inset-0 z-30 flex items-end overflow-y-auto sm:items-center sm:items-center-safe short:items-center short:items-center-safe ${
            // phones: no live blur over the canvas (costly there, and the quality check already runs behind this sheet)
            touch ? "bg-paper/75" : "bg-paper/55 backdrop-blur-[6px]"
          }`}
        >
          <div className="mx-auto w-full max-w-[1180px] px-4 pb-24 pt-20 sm:px-10 sm:pb-4 short:px-[max(1rem,env(safe-area-inset-left))] short:py-3 short:pt-14">
            <div className="max-h-[calc(100dvh-11rem)] w-full max-w-[34rem] overflow-y-auto overscroll-contain rounded-[28px] bg-paper p-7 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.35)] sm:max-h-[calc(100dvh-6rem)] sm:p-10 md:grid md:max-w-[54rem] lg:max-w-[60rem] md:grid-cols-[minmax(0,0.92fr)_minmax(0,1.08fr)] md:gap-x-9 short:mx-auto short:grid short:max-h-[calc(100dvh-4.25rem)] short:max-w-[46rem] short:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] short:gap-x-7 short:rounded-[22px] short:p-5 narrow:p-6 animate-fade-up">
              <div className="min-w-0">
                {phase === "paused" ? (
                  <p className="text-[15px] font-semibold text-red short:text-[13px]">Oyun duraklatıldı</p>
                ) : (
                  <p className="text-[15px] text-muted-ink short:hidden">{game.subtitle}</p>
                )}
                <h1 className="display mt-2 text-[clamp(3.2rem,7vw,5.5rem)] short:mt-0 short:text-[clamp(2rem,9dvh,2.6rem)] narrow:text-[2.9rem]">{game.title}</h1>
                <p className="mt-5 text-[16px] leading-[1.55] text-ink short:mt-2 short:text-[13.5px] short:leading-[1.45] narrow:mt-4 narrow:text-[15px]">{game.description}</p>
                <p className="mt-3 text-[15px] leading-[1.55] text-muted-ink short:hidden narrow:text-[14px]">{game.goal}</p>
              </div>
              <div className="min-w-0 md:col-start-1 md:row-start-2 short:col-start-1 short:row-start-2">
                {phase === "paused" && <SessionPoints />}
                <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3 short:mt-3 narrow:mt-6">
                  <Pill play onClick={begin} small={touch} fx={false}>
                    {phase === "paused" ? "Devam et" : "Başlat"}
                  </Pill>
                  {hydrated && !touch && <SongToggle />}
                  {phase === "paused" && f16 && (
                    <button type="button" onClick={openRouteMenu} className="inline-flex min-h-11 cursor-pointer items-center text-[15px] font-medium text-ink underline underline-offset-4">
                      Rota seç
                    </button>
                  )}
                  {phase === "paused" && (
                    <Link href="/games" className="inline-flex min-h-11 items-center text-[15px] font-medium text-ink underline underline-offset-4">
                      Oyunlardan çık
                    </Link>
                  )}
                  {phase === "paused" && recording && (
                    <button
                      type="button"
                      onClick={() => void shareTouchRecording()}
                      className="inline-flex min-h-11 items-center gap-2 text-[15px] font-medium text-ink underline underline-offset-4"
                    >
                      <span aria-hidden className="size-2 rounded-full bg-red" />
                      Dokunuş kaydını paylaş ({touchRecordingSize()} örnek)
                    </button>
                  )}
                </div>
              </div>
              <div className="min-w-0 md:col-start-2 md:row-span-3 md:row-start-1 short:col-start-2 short:row-span-3 short:row-start-1">
                {touch ? (
                  <ul className="mt-6 grid gap-1.5 text-[14px] text-ink short:mt-0 short:gap-1 short:text-[12.5px] short:leading-[1.35] md:mt-0">
                    {TOUCH_HELP[game.slug].map((line) => (
                      <li key={line} className="flex gap-2">
                        <span aria-hidden className="mt-[0.45em] size-1.5 shrink-0 rounded-full bg-red" />
                        {line}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ControlsList game={game} className="mt-8 short:mt-0 md:mt-0" />
                )}
              </div>
              <div className="min-w-0 md:col-start-1 md:row-start-3 short:col-start-1 short:row-start-3">
                {hydrated && <StartBoard game={game} signedIn={!!user} />}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* phones held upright: suggest landscape (can be dismissed) */}
      {touch && portrait && !portraitOk && (
        <div className="absolute inset-0 z-40 grid place-items-center bg-paper px-8 text-center">
          <div>
            <div aria-hidden className="mx-auto mb-6 h-16 w-10 rotate-90 rounded-[10px] border-[3px] border-ink" />
            <p className="display-2 text-[2rem]">Telefonu yan çevir.</p>
            <p className="mt-3 text-[15px] leading-[1.5] text-muted-ink">Kontroller iki başparmakla, yatay ekranda çok daha rahat.</p>
            <button
              type="button"
              onClick={() => setPortraitOk(true)}
              className="mt-8 text-[15px] font-medium text-ink underline underline-offset-4"
            >
              Dikey devam et
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

function ControlsList({ game, className = "" }: { game: GameInfo; className?: string }) {
  return (
    <ul className={`grid gap-2 ${className}`}>
      {game.controls.map((c) => (
        <li key={c.label} className="flex flex-wrap items-start gap-x-3 gap-y-1 text-[14px] leading-[1.4] text-ink narrow:gap-x-2.5 narrow:text-[13px] narrow:leading-[1.35]">
          <Keys keys={c.keys} />
          <span className="min-w-0 flex-1 basis-[9.5rem] pt-0.5 text-muted-ink">{c.label}</span>
        </li>
      ))}
    </ul>
  );
}

function ControlsCard({ game, className = "" }: { game: GameInfo; className?: string }) {
  return (
    <div className={`max-h-[calc(100dvh-7.5rem)] overflow-y-auto rounded-[18px] border border-line bg-paper/95 p-4 ${className}`}>
      <p className="mb-3 text-[13px] leading-[1.45] text-muted-ink">{game.goal}</p>
      <ControlsList game={game} />
    </div>
  );
}

/** "Oyna"nın altında: this game's top 5 (top 3 on a landscape phone) + your rank. */
function StartBoard({ game, signedIn }: { game: GameInfo; signedIn: boolean }) {
  return (
    <section aria-label={`${game.title} liderlik tablosu`} className="mt-7 border-t border-line pt-4 short:mt-3 short:pt-2">
      <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
        <span className="font-bold uppercase tracking-[0.06em] text-ink">Liderlik</span>
        {signedIn ? (
          <span className="font-semibold text-red">
            <MyRank board={game.slug} />
          </span>
        ) : (
          <Link href={`/liderlik?oyun=${game.slug}`} className="font-medium text-muted-ink underline underline-offset-4">
            Tümü
          </Link>
        )}
      </div>
      <div className="short:[&_li:nth-child(n+4)]:hidden">
        <BoardList board={game.slug} limit={5} dense empty="Henüz kimse puan almadı. İlk sen ol." />
      </div>
      {signedIn && (
        <Link href={`/liderlik?oyun=${game.slug}`} className="mt-2 inline-flex min-h-9 items-center text-[13px] font-medium text-muted-ink underline underline-offset-4 short:hidden">
          Tüm tablo
        </Link>
      )}
    </section>
  );
}

function SessionPoints() {
  const credited = useSyncExternalStore(subscribeSession, sessionCreditedPoints, () => 0);
  const pending = useSyncExternalStore(subscribeSession, sessionPendingPoints, () => 0);
  if (credited <= 0 && pending <= 0) return null;
  return (
    <div className="mt-5 text-[15px] font-semibold text-ink short:mt-2 short:text-[13px]">
      {credited > 0 && <p>Bu turda <span className="text-red tabular-nums">+{credited.toLocaleString("tr-TR")}</span> puan, tablona eklendi.</p>}
      {pending > 0 && <p><span className="text-red tabular-nums">+{pending.toLocaleString("tr-TR")}</span> puan, tabloya eklenmeyi bekliyor.</p>}
    </div>
  );
}

/** "Play with the song" switch next to Başlat (remembered on the device; Başlat starts the song in the same tap). */
function SongToggle() {
  const songOn = useMusicStore((s) => s.songOn);
  const setSongOn = useMusicStore((s) => s.setSongOn);
  return (
    <label className="inline-flex min-h-11 cursor-pointer select-none items-center gap-2.5 text-[15px] font-medium text-ink short:text-[13.5px]">
      <input type="checkbox" checked={songOn} onChange={(e) => setSongOn(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden
        className="relative h-6 w-10 shrink-0 rounded-full bg-line transition-colors peer-checked:bg-red peer-focus-visible:ring-2 peer-focus-visible:ring-ink after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-paper after:shadow after:transition-transform peer-checked:after:translate-x-4"
      />
      <span>
        Şarkıyla oyna
        <span className="block text-[12px] font-normal text-muted-ink short:hidden">
          {MUSIC.artist}, {MUSIC.title} · YouTube
        </span>
      </span>
    </label>
  );
}
