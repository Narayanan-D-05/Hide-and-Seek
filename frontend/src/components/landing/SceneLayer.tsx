"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const Scene3D = dynamic(() => import("./Scene3D"), { ssr: false });

/** Fixed 3D backdrop. Static poster for reduced motion or no WebGL; the canvas is never in the tab order. */
export function SceneLayer() {
  const [mode, setMode] = useState<"poster" | "3d">("poster");
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })();
    setMode(!reduce && gl ? "3d" : "poster");
  }, []);
  return (
    <div className="scene" aria-hidden="true">
      <div className="scene__poster" />
      {mode === "3d" && <Scene3D />}
      <div className="scene__scrim" />
    </div>
  );
}
