"use client";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const PREF = "hs.playAnimation";
const Scene3D = dynamic(() => import("./Scene3D"), { ssr: false });

/** Fixed 3D backdrop. Static poster for reduced motion or no WebGL; the canvas is never in the tab order. */
export function SceneLayer() {
  const [mode, setMode] = useState<"poster" | "3d">("poster");
  const [reduced, setReduced] = useState(false);
  const [webgl, setWebgl] = useState(false);
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(reduce);
    const gl = (() => { try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; } })();
    setWebgl(gl);
    // reduced motion keeps the still poster unless this visitor asked for the animation before
    let opted = false;
    try { opted = localStorage.getItem(PREF) === "1"; } catch {}
    setMode(gl && (!reduce || opted) ? "3d" : "poster");
  }, []);
  const toggle = () => {
    const next = mode === "3d" ? "poster" : "3d";
    try { localStorage.setItem(PREF, next === "3d" ? "1" : "0"); } catch {}
    setMode(next);
  };
  return (
    <>
    <div className="scene" aria-hidden="true">
      <div className="scene__poster" />
      {mode === "3d" && <Scene3D />}
      <div className="scene__scrim" />
    </div>
    {reduced && webgl && (
      <button type="button" className="btn btn--sm btn--quiet scene__play" aria-pressed={mode === "3d"} onClick={toggle}>
          {mode === "3d" ? "Pause animation" : "Play animation"}
        </button>
    )}
    </>
  );
}
