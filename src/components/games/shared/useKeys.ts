"use client";

import { useEffect, useRef } from "react";
import type { RefObject } from "react";
import { virtualKeys, releaseAllVirtual } from "./input";

const PREVENT = new Set([
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

/** Keyboard keys, merged with the on-screen touch controls' virtual keys. */
class InputKeys extends Set<string> {
  has(code: string): boolean {
    return super.has(code) || virtualKeys.has(code);
  }
}

/** Set of currently-pressed KeyboardEvent.code values in a ref (no re-renders). */
export function useKeys(enabled = true): RefObject<Set<string>> {
  const keys = useRef<Set<string>>(new InputKeys());

  useEffect(() => {
    if (!enabled) return;
    const input = keys.current;
    const down = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      if (PREVENT.has(e.code)) e.preventDefault();
      input.add(e.code);
    };
    const up = (e: KeyboardEvent) => {
      input.delete(e.code);
    };
    const clear = () => {
      input.clear();
      releaseAllVirtual();
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", clear);
      document.removeEventListener("visibilitychange", clear);
      input.clear();
    };
  }, [enabled]);

  return keys;
}

/** Edge-detect helper: returns true only on the frame a key goes down. */
export function makeEdge() {
  const prev = new Set<string>();
  return (keys: Set<string>, code: string) => {
    const now = keys.has(code);
    const was = prev.has(code);
    if (now) prev.add(code);
    else prev.delete(code);
    return now && !was;
  };
}
