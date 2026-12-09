"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { SiteNav, Pill } from "@/components/site/Chrome";
import { NavAccount, NavLeaderboard } from "@/components/site/Account";
import { LeaderboardPanel } from "@/components/site/Leaderboard";
import { isGameSlug } from "@/lib/scores";
import { useHydrated, useLoginDialog, useUserStore } from "@/lib/store";

function LinkedLeaderboardPanel() {
  const game = useSearchParams().get("oyun");
  const board = isGameSlug(game) ? game : "all";
  return <LeaderboardPanel key={board} initial={board} limit={100} />;
}

export default function LeaderboardPage() {
  const hydrated = useHydrated();
  const user = useUserStore((s) => s.user);
  const showLogin = useLoginDialog((s) => s.show);

  return (
    <>
      <SiteNav>
        <NavLeaderboard />
        <NavAccount />
      </SiteNav>
      <main className="mx-auto max-w-[860px] px-5 pb-40 pt-16 sm:px-10 sm:pt-24 narrow:pb-32 narrow:pt-10">
        <h1 className="display-2 text-[clamp(2.8rem,6vw,5rem)]">Liderlik tablosu.</h1>
        <p className="mt-5 max-w-[34rem] text-[17px] leading-[1.55] text-muted-ink narrow:text-[16px]">
          Her oyundan çıktığında o turda kazandığın puan hanene eklenir. Genel tablo dört oyunun toplamı.
        </p>
        {hydrated && !user && (
          <div className="mt-8">
            <Pill
              play
              onClick={() => showLogin("/games")}
            >
              Oyna, tabloya gir
            </Pill>
          </div>
        )}
        <div className="mt-12 narrow:mt-9">
          <Suspense fallback={null}>
            <LinkedLeaderboardPanel />
          </Suspense>
        </div>
      </main>
    </>
  );
}
