"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

const AMBER = new THREE.Color("#e8a23a");
const INK = new THREE.Color("#ebe6dc");
const DIM = new THREE.Color("#5c5446");

/** Where the beam is on the floor, shared with the crates so they can react to it. */
type Beam = { x: number; z: number };

const SPACING = 1.25;

/**
 * All crates in a handful of draw calls: one instanced mesh for the bodies, one for the lids, one merged line set for the
 * outlines. Per-crate meshes cost ~230 draw calls, which crawls on weak or software-rendered graphics.
 */
function Crates({ cols, rows, beam, figureAt, lit }: { cols: number; rows: number; beam: React.RefObject<Beam>; figureAt: number; lit: boolean }) {
  const n = cols * rows;
  const body = useRef<THREE.InstancedMesh>(null!);
  const lids = useRef<THREE.InstancedMesh>(null!);
  const lines = useRef<THREE.LineSegments>(null!);
  const figure = useRef<THREE.Group>(null!);
  const open = useMemo(() => new Float32Array(n), [n]);
  const dummy = useMemo(() => new THREE.Object3D(), []);
  const tmp = useMemo(() => new THREE.Color(), []);

  const spots = useMemo(() => {
    const out: { x: number; z: number }[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ x: (c - (cols - 1) / 2) * SPACING, z: (r - (rows - 1) / 2) * SPACING });
    return out;
  }, [cols, rows]);

  const outline = useMemo(() => {
    const base = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.86, 0.7, 0.86));
    const bp = base.getAttribute("position");
    const per = bp.count;
    const pos = new Float32Array(n * per * 3);
    spots.forEach((s, i) => {
      for (let v = 0; v < per; v++) {
        pos[(i * per + v) * 3] = bp.getX(v) + s.x;
        pos[(i * per + v) * 3 + 1] = bp.getY(v) + 0.35;
        pos[(i * per + v) * 3 + 2] = bp.getZ(v) + s.z;
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(n * per * 3).fill(0.25), 3));
    return { geometry: g, per };
  }, [n, spots]);

  // bodies never move: write their matrices once
  useEffect(() => {
    spots.forEach((s, i) => {
      dummy.position.set(s.x, 0.35, s.z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      body.current.setMatrixAt(i, dummy.matrix);
    });
    body.current.instanceMatrix.needsUpdate = true;
  }, [spots, dummy]);

  useFrame((_, dt) => {
    const b = beam.current;
    const color = outline.geometry.getAttribute("color") as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) {
      const s = spots[i];
      const d = Math.hypot(b.x - s.x, b.z - s.z);
      const glow = THREE.MathUtils.smoothstep(1.9 - d, 0, 1.4);
      open[i] = THREE.MathUtils.damp(open[i], glow > 0.55 ? 1 : 0, 6, dt);
      const o = open[i];
      // lid hinges on the back edge: swing up and back as it opens
      dummy.position.set(s.x, 0.73 + o * 0.16 + 0.43 * Math.sin(1.5 * o), s.z - 0.43 + 0.43 * Math.cos(1.5 * o));
      dummy.rotation.set(-o * 1.5, 0, 0);
      dummy.updateMatrix();
      lids.current.setMatrixAt(i, dummy.matrix);

      tmp.copy(DIM).lerp(INK, glow * 0.9).lerp(AMBER, glow * glow * 0.5);
      for (let v = 0; v < outline.per; v++) color.setXYZ(i * outline.per + v, tmp.r, tmp.g, tmp.b);

      if (i === figureAt && figure.current) {
        figure.current.visible = o > 0.5;
        figure.current.position.set(s.x, 0.4 + o * 0.18, s.z);
      }
    }
    lids.current.instanceMatrix.needsUpdate = true;
    color.needsUpdate = true;
  });

  return (
    <>
      <instancedMesh ref={body} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry args={[0.84, 0.68, 0.84]} />
        {lit ? <meshStandardMaterial color="#14110e" roughness={0.9} metalness={0.05} /> : <meshBasicMaterial color="#14110e" />}
      </instancedMesh>
      <instancedMesh ref={lids} args={[undefined, undefined, n]} frustumCulled={false}>
        <boxGeometry args={[0.88, 0.05, 0.88]} />
        {lit ? <meshStandardMaterial color="#1b1712" roughness={0.9} /> : <meshBasicMaterial color="#1b1712" />}
      </instancedMesh>
      <lineSegments ref={lines} geometry={outline.geometry} frustumCulled={false}>
        <lineBasicMaterial vertexColors />
      </lineSegments>
      <group ref={figure} visible={false}>
        <mesh position={[0, 0.12, 0]}>
          <capsuleGeometry args={[0.1, 0.22, 4, 10]} />
          <meshBasicMaterial color={AMBER} />
        </mesh>
        <mesh position={[0, 0.42, 0]}>
          <sphereGeometry args={[0.09, 14, 14]} />
          <meshBasicMaterial color={AMBER} />
        </mesh>
      </group>
    </>
  );
}

function Rig({ cols, rows, small, fx }: { cols: number; rows: number; small: boolean; fx: boolean }) {
  const beam = useRef<Beam>({ x: 0, z: 0 });
  const spot = useRef<THREE.SpotLight>(null);
  const pool = useRef<THREE.Mesh>(null!);
  const cone = useRef<THREE.Mesh>(null!);
  const pointer = useRef({ x: 0, y: 0 });
  const scroll = useRef(0);
  const { camera, scene } = useThree();
  const [figureAt, setFigureAt] = useState(() => Math.floor(cols * rows * 0.5));

  useEffect(() => {
    scene.fog = fx ? new THREE.FogExp2(0x100e0c, 0.045) : null;
    const move = (e: PointerEvent) => { pointer.current.x = (e.clientX / innerWidth) * 2 - 1; pointer.current.y = (e.clientY / innerHeight) * 2 - 1; };
    const sc = () => { const h = document.documentElement.scrollHeight - innerHeight; scroll.current = h > 0 ? scrollY / h : 0; };
    addEventListener("pointermove", move, { passive: true });
    addEventListener("scroll", sc, { passive: true });
    sc();
    return () => { removeEventListener("pointermove", move); removeEventListener("scroll", sc); };
  }, [scene, fx]);

  // the figure moves to a new crate every few seconds, the way a hider would
  useEffect(() => {
    const t = setInterval(() => setFigureAt(Math.floor(Math.random() * cols * rows)), 5200);
    return () => clearInterval(t);
  }, [cols, rows]);

  const target = useMemo(() => new THREE.Object3D(), []);
  const look = useMemo(() => new THREE.Vector3(), []);
  const tp = useMemo(() => new THREE.Vector3(), []);
  const keys = useMemo(
    () => [
      { p: new THREE.Vector3(0, 4.6, 10.5), l: new THREE.Vector3(0, 0.3, 0) },
      { p: new THREE.Vector3(-5.5, 3.4, 7.2), l: new THREE.Vector3(1, 0.2, 0) },
      { p: new THREE.Vector3(5.5, 3.0, 6.0), l: new THREE.Vector3(-1, 0.2, 0.5) },
      { p: new THREE.Vector3(0, 11, 2.2), l: new THREE.Vector3(0, 0, 0.3) },
    ],
    [],
  );
  const cur = useMemo(() => new THREE.Vector3(0, 4.6, 10.5), []);

  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime;
    const w = (cols - 1) / 2 * SPACING / 1.25, d = (rows - 1) / 2 * SPACING / 1.25;
    // beam wanders on its own and leans toward the pointer
    // on wide screens the headline covers the left, so the beam works the open right side
    const lean = small ? 0 : w * 0.45;
    const bx = lean + Math.sin(t * 0.55) * w * 0.7 + pointer.current.x * w * 0.5;
    const bz = Math.cos(t * 0.43) * d * 0.75 * 1.25 + pointer.current.y * d * 0.5 * 1.25;
    beam.current.x = THREE.MathUtils.damp(beam.current.x, bx, 3.2, dt);
    beam.current.z = THREE.MathUtils.damp(beam.current.z, bz, 3.2, dt);
    target.position.set(beam.current.x, 0, beam.current.z);
    target.updateMatrixWorld();
    if (spot.current) {
      spot.current.target = target;
      spot.current.position.set(beam.current.x * 0.35, 8, beam.current.z * 0.35 - 2);
    }
    pool.current.position.set(beam.current.x, 0.015, beam.current.z);
    cone.current.position.set(beam.current.x * 0.68, 4, beam.current.z * 0.68 - 1);
    cone.current.lookAt(beam.current.x, 0, beam.current.z);
    cone.current.rotateX(Math.PI / 2);

    // scroll moves the camera between four vantage points, with a slow idle sway so something is always moving
    const s = THREE.MathUtils.clamp(scroll.current, 0, 1) * (keys.length - 1);
    const i = Math.min(Math.floor(s), keys.length - 2);
    const f = s - i;
    const a = keys[i], b = keys[i + 1];
    const e = f * f * (3 - 2 * f);
    tp.copy(a.p).lerp(b.p, e);
    tp.x += pointer.current.x * 0.5 + Math.sin(t * 0.35) * 0.35;
    tp.y += -pointer.current.y * 0.25 + Math.sin(t * 0.27) * 0.12;
    cur.lerp(tp, 1 - Math.exp(-3 * dt));
    camera.position.copy(cur);
    look.copy(a.l).lerp(b.l, e);
    camera.lookAt(look);
  });

  return (
    <>
      {fx && <ambientLight intensity={0.35} color="#8a7f6c" />}
      {fx && <spotLight ref={spot} color="#e8a23a" intensity={small ? 420 : 640} angle={0.34} penumbra={0.9} distance={26} decay={1.6} />}
      <mesh rotation-x={-Math.PI / 2}>
        <planeGeometry args={[60, 40]} />
        {fx ? <meshStandardMaterial color="#0d0b09" roughness={1} /> : <meshBasicMaterial color="#0d0b09" />}
      </mesh>
      <gridHelper args={[48, 48, "#2a2620", "#1c1915"]} position={[0, 0.002, 0]} />
      <Crates cols={cols} rows={rows} beam={beam} figureAt={figureAt} lit={fx} />
      <mesh ref={pool} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[2.4, 40]} />
        <meshBasicMaterial color="#e8a23a" transparent opacity={0.12} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <mesh ref={cone} visible={fx}>
        <coneGeometry args={[2.1, 8.6, 32, 1, true]} />
        <meshBasicMaterial color="#e8a23a" transparent opacity={0.045} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}

/** Tiers, best first. The watcher steps down when the machine cannot hold ~24 fps (weak or software-rendered graphics). */
const TIERS = [
  { dpr: 1.6, cols: 9, rows: 5, fx: true, aa: true },
  { dpr: 1, cols: 9, rows: 5, fx: true, aa: false },
  { dpr: 0.75, cols: 8, rows: 5, fx: false, aa: false },
  { dpr: 0.5, cols: 7, rows: 4, fx: false, aa: false },
] as const;

function FpsWatcher({ tier, onSlow }: { tier: number; onSlow: (steps: number) => void }) {
  const acc = useRef({ n: 0, t: 0, warm: 0 });
  useFrame((_, dt) => {
    if (!document.hasFocus()) return;               // a throttled background window says nothing about the machine
    const a = acc.current;
    if (a.warm < 2) { a.warm++; return; }           // skip the first frames (shader compile)
    // Gaps of 400ms+ are the browser throttling a covered or background window, not a slow GPU: don't count them,
    // or a fast machine would be downgraded for having the page behind another window.
    if (dt > 0.4) return;
    a.n++; a.t += dt;
    if (a.n >= 8) {
      const avg = a.t / a.n;
      a.n = 0; a.t = 0; a.warm = 1;
      if (avg > 1 / 24 && tier < TIERS.length - 1) onSlow(avg > 0.15 ? 2 : 1);
    }
  });
  return null;
}

export default function Scene3D() {
  const [live, setLive] = useState(true);
  const [small, setSmall] = useState(false);
  const [tier, setTier] = useState(0);
  useEffect(() => {
    const vis = () => setLive(!document.hidden);
    const sz = () => setSmall(innerWidth < 760);
    document.addEventListener("visibilitychange", vis);
    addEventListener("resize", sz);
    sz();
    return () => { document.removeEventListener("visibilitychange", vis); removeEventListener("resize", sz); };
  }, []);
  const q = TIERS[Math.min(small ? Math.max(tier, 1) : tier, TIERS.length - 1)];
  const cols = small ? Math.min(q.cols, 6) : q.cols, rows = small ? Math.min(q.rows, 4) : q.rows;
  return (
    <Canvas
      className="scene__canvas"
      dpr={q.dpr}
      frameloop={live ? "always" : "never"}
      camera={{ position: [0, 4.6, 10.5], fov: small ? 52 : 38, near: 0.1, far: 60 }}
      gl={{ antialias: q.aa && !small, powerPreference: "high-performance" }}
      aria-hidden
    >
      <color attach="background" args={["#100e0c"]} />
      <FpsWatcher tier={tier} onSlow={(n) => setTier((t) => Math.min(t + n, TIERS.length - 1))} />
      <Rig key={`${cols}x${rows}-${q.fx}`} cols={cols} rows={rows} small={small} fx={q.fx} />
    </Canvas>
  );
}
