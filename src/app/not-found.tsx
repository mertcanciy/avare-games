import type { Metadata } from "next";
import Link from "next/link";
import { Pill, SiteNav } from "@/components/site/Chrome";
import { NavAccount, NavLeaderboard } from "@/components/site/Account";

export const metadata: Metadata = {
  title: "Sayfa bulunamadı · Avare",
  description: "Aradığın sayfa ya da oyun bulunamadı.",
};

export default function NotFound() {
  return (
    <>
      <SiteNav>
        <Link
          href="/games"
          className="inline-flex min-h-10 items-center whitespace-nowrap hover:text-ink transition-colors"
        >
          Oyunlar
        </Link>
        <NavLeaderboard />
        <NavAccount />
      </SiteNav>

      <main className="mx-auto flex min-h-[calc(100svh-var(--nav-h))] max-w-[1280px] flex-col justify-center px-5 pb-24 pt-12 sm:px-10 narrow:px-4 narrow:pb-20 narrow:pt-8 short:min-h-0 short:py-10">
        <p aria-hidden className="display text-[clamp(5rem,14vw,10rem)] text-red narrow:text-[26vw]">
          404
        </p>
        <h1 className="display-2 mt-4 max-w-[18ch] text-[clamp(2.4rem,5.4vw,4.5rem)] narrow:mt-3 narrow:text-[clamp(2rem,10vw,2.6rem)] short:text-[clamp(2rem,10dvh,3rem)]">
          Bu sayfa bulunamadı.
        </h1>
        <p className="mt-5 max-w-[30rem] text-[17px] leading-[1.55] text-muted-ink narrow:mt-4 narrow:text-[16px]">
          Aradığın sayfa ya da oyun burada yok. Oyunlara dönüp şehirde devam edebilirsin.
        </p>
        <div className="mt-9 flex flex-wrap items-center gap-3 narrow:mt-7">
          <Pill href="/games" play>
            Oyunlara dön
          </Pill>
          <Link href="/" className="ghost">
            Ana sayfa
          </Link>
        </div>
      </main>
    </>
  );
}
