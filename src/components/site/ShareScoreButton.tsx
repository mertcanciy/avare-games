"use client";

import { useEffect, useState } from "react";
import { Share2 } from "lucide-react";
import { loadScoreImageFonts, shareScoreImage } from "@/lib/scoreImage";

export default function ShareScoreButton({
  board, title, player, score, rank,
}: Parameters<typeof shareScoreImage>[0]) {
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState(false);
  const [loadedSample, setLoadedSample] = useState<string>();
  const sample = `${title} ${player}`;

  useEffect(() => {
    let active = true;
    void loadScoreImageFonts(sample).catch(() => {}).then(() => {
      if (active) setLoadedSample(sample);
    });
    return () => { active = false; };
  }, [sample]);

  async function share() {
    setSharing(true);
    setError(false);
    try {
      await shareScoreImage({ board, title, player, score, rank });
    } catch {
      setError(true);
    } finally {
      setSharing(false);
    }
  }

  return (
    <div>
      <button
        type="button"
        disabled={sharing || loadedSample !== sample}
        onClick={share}
        className="inline-flex min-h-11 items-center gap-2 text-[15px] font-medium text-ink underline underline-offset-4 disabled:opacity-60 short:text-[13.5px]"
      >
        <Share2 aria-hidden="true" className="size-4" />
        Skorumu paylaş
      </button>
      {error && <p role="status" className="text-[13px] text-red-deep">Skor görseli hazırlanamadı.</p>}
    </div>
  );
}
