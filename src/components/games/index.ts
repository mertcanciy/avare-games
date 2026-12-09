"use client";

import dynamic from "next/dynamic";
import { GameSlug } from "@/lib/games";
import type { PlaneId, PreviewCamera } from "./f16/planes";
import type { RouteId } from "./f16/routes";

export const GAME_COMPONENTS: Record<
  GameSlug,
  React.ComponentType<{ started: boolean }>
> & { f16: React.ComponentType<F16GameProps> } = {
  spiderman: dynamic(() => import("./Spiderman"), {
    ssr: false,
    loading: () => null,
  }),
  drift: dynamic(() => import("./Drift"), {
    ssr: false,
    loading: () => null,
  }),
  f16: dynamic(() => import("./F16"), {
    ssr: false,
    loading: () => null,
  }),
  traffic: dynamic(() => import("./Traffic"), {
    ssr: false,
    loading: () => null,
  }),
};

type F16GameProps = {
  started: boolean;
  planeId?: PlaneId;
  routeId?: RouteId;
  previewCamera?: PreviewCamera;
  onRouteMenu?: () => void;
};
