"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import qrcode from "qrcode-generator";
import { BoardTabs, fmt, useBoard } from "@/components/site/Leaderboard";
import type { Board } from "@/lib/scores";

function SiteQr({ url }: { url: string }) {
  const { size, path } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(url);
    qr.make();
    const modules = qr.getModuleCount();
    let path = "";
    for (let y = 0; y < modules; y++) {
      for (let x = 0; x < modules; x++) {
        if (qr.isDark(y, x)) path += `M${x} ${y}h1v1h-1z`;
      }
    }
    return { size: modules + 8, path };
  }, [url]);

  return (
    <a href={url} className="grid justify-items-center gap-3 rounded-2xl border border-line bg-paper p-4 text-center">
      <svg aria-hidden="true" viewBox={`-4 -4 ${size} ${size}`} className="w-32 xl:w-52" shapeRendering="crispEdges">
        <path d={path} />
      </svg>
      <span className="max-w-full text-base font-bold [overflow-wrap:anywhere] xl:text-2xl">{url}</span>
    </a>
  );
}

const noop = () => () => {};

export default function StageLeaderboard({ initial }: { initial: Board }) {
  const [board, setBoard] = useState(initial);
  const { data, error } = useBoard(board, 10, true);
  const siteUrl = useSyncExternalStore(noop, () => window.location.origin, () => null);

  return (
    <main className="mx-auto grid max-w-[1920px] gap-8 px-5 py-8 sm:px-10 xl:grid-cols-[minmax(0,1fr)_20rem] xl:gap-12 xl:px-16 xl:py-10">
      <section className="min-w-0">
        <h1 className="display-2 mb-5 text-[clamp(3rem,4.3vw,5.25rem)]">Liderlik tablosu.</h1>
        <BoardTabs value={board} onChange={setBoard} stage />
        {error || !data?.rows.length ? (
          <p role="status" className="mt-6 text-2xl font-semibold text-muted-ink">
            {error ? "Tablo şu an yüklenemedi." : data ? "Henüz kimse puan almadı." : "Tablo yükleniyor…"}
          </p>
        ) : (
          <ol className="mt-4 grid border-t border-line">
            {data.rows.map((row, i) => (
              <li
                key={row.name}
                className={`grid min-h-12 grid-cols-[2ch_minmax(0,1fr)_auto] items-center gap-x-3 border-b border-line py-1 text-[clamp(1rem,2.35vw,2.8rem)] font-bold leading-tight tabular-nums sm:gap-x-6 xl:min-h-[76px] xl:px-5 ${
                  i % 2 === 0 ? "bg-soft" : ""
                }`}
              >
                <span className={row.rank <= 3 ? "text-red-deep" : "text-muted-ink"}>{row.rank}</span>
                <span className="[overflow-wrap:anywhere]">{row.name}</span>
                <span>{fmt(row.score)}</span>
              </li>
            ))}
          </ol>
        )}
      </section>
      <aside className="min-w-0 justify-self-start xl:w-full">
        {siteUrl && <SiteQr url={siteUrl} />}
      </aside>
    </main>
  );
}
