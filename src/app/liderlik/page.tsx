import type { Metadata } from "next";
import { isGameSlug } from "@/lib/scores";
import LeaderboardPage from "./LeaderboardPage";
import StageLeaderboard from "./StageLeaderboard";

export const metadata: Metadata = {
  title: "Liderlik tablosu · Avare",
  description: "Avare oyunlarının genel ve oyun bazında liderlik tablosu.",
};

export default async function Page({ searchParams }: PageProps<"/liderlik">) {
  const { sahne, oyun } = await searchParams;
  const game = Array.isArray(oyun) ? oyun[0] : oyun;
  const initial = isGameSlug(game) ? game : "all";
  const stage = (Array.isArray(sahne) ? sahne[0] : sahne) === "1";

  return stage ? <StageLeaderboard key={initial} initial={initial} /> : <LeaderboardPage initial={initial} />;
}
