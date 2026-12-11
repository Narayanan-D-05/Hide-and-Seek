"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

const AMBER = new THREE.Color("#e8a23a");
const INK = new THREE.Color("#ebe6dc");
const DIM = new THREE.Color("#3b362d");

/** Where the beam is on the floor, shared with the crates so they can react to it. */
type Beam = { x: number; z: number };

function Crate({ x, z, beam, holdsFigure, index }: { x: number; z: number; beam: React.RefObject<Beam>; holdsFigure: boolean; index: number }) {
  const lid = useRef<THREE.Group>(null!);
  const edges = useRef<THREE.LineBasicMaterial>(null!);
  const figure = useRef<THREE.Group>(null!);
  const geo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.86, 0.7, 0.86)), []);
  const lidGeo = useMemo(() => new THREE.EdgesGeometry(new THREE.BoxGeometry(0.9, 0.06, 0.9)), []);
  const open = useRef(0);

  useFrame((_, dt) => {
    const b = beam.current;
    const d = Math.hypot(b.x - x, b.z - z);
    const lit = THREE.MathUtils.smoothstep(1.9 - d, 0, 1.4);
    const target = lit > 0.55 ? 1 : 0;
    open.current = THREE.MathUtils.damp(open.current, target, 6, dt);
    lid.current.rotation.x = -open.current * 1.25;
    lid.current.position.y = 0.38 + open.current * 0.12;
    edges.current.color.copy(DIM).lerp(INK, lit * 0.9).lerp(AMBER, lit * lit * 0.5);
    if (figure.current) {
      figure.current.visible = open.current > 0.5;
      figure.current.position.y = 0.05 + open.current * 0.18;
    }
  });

  return (
    <group position={[x, 0.35 + ((index * 7) % 3) * 0.0, z]}>
      <mesh>
        <boxGeometry args={[0.84, 0.68, 0.84]} />
        <meshStandardMaterial color="#14110e" roughness={0.9} metalness={0.05} />
      </mesh>
      <lineSegments geometry={geo}>
        <lineBasicMaterial ref={edges} color={DIM} />
      </lineSegments>
      <group ref={lid} position={[0, 0.38, -0.43]}>
        <group position={[0, 0, 0.43]}>
          <mesh>
            <boxGeometry args={[0.88, 0.05, 0.88]} />
            <meshStandardMaterial color="#1b1712" roughness={0.9} />
          </mesh>
          <lineSegments geometry={lidGeo}>
            <lineBasicMaterial color={INK} transparent opacity={0.5} />
          </lineSegments>
        </group>
      </group>
      {holdsFigure && (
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
      )}
    </group>
  );
}

function Rig({ cols, rows, small }: { cols: number; rows: number; small: boolean }) {
  const beam = useRef<Beam>({ x: 0, z: 0 });
  const spot = useRef<THREE.SpotLight>(null!);
  const pool = useRef<THREE.Mesh>(null!);
  const cone = useRef<THREE.Mesh>(null!);
  const pointer = useRef({ x: 0, y: 0 });
  const scroll = useRef(0);
  const { camera, gl, scene } = useThree();
  const [figureAt, setFigureAt] = useState(() => Math.floor(cols * rows * 0.5));

  useEffect(() => {
    scene.fog = new THREE.FogExp2(0x100e0c, 0.045);
    const move = (e: PointerEvent) => { pointer.current.x = (e.clientX / innerWidth) * 2 - 1; pointer.current.y = (e.clientY / innerHeight) * 2 - 1; };
    const sc = () => { const h = document.documentElement.scrollHeight - innerHeight; scroll.current = h > 0 ? scrollY / h : 0; };
    addEventListener("pointermove", move, { passive: true });
    addEventListener("scroll", sc, { passive: true });
    sc();
    return () => { removeEventListener("pointermove", move); removeEventListener("scroll", sc); };
  }, [scene]);

  // the figure moves to a new crate every few seconds, the way a hider would
  useEffect(() => {
    const t = setInterval(() => setFigureAt(Math.floor(Math.random() * cols * rows)), 5200);
    return () => clearInterval(t);
  }, [cols, rows]);

  const target = useMemo(() => new THREE.Object3D(), []);
  const look = useMemo(() => new THREE.Vector3(), []);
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
    const w = (cols - 1) / 2, d = (rows - 1) / 2;
    // beam wanders on its own and leans toward the pointer
    const bx = Math.sin(t * 0.37) * w * 0.8 + pointer.current.x * w * 0.6;
    const bz = Math.cos(t * 0.29) * d * 0.7 + pointer.current.y * d * 0.5;
    beam.current.x = THREE.MathUtils.damp(beam.current.x, bx, 2.2, dt);
    beam.current.z = THREE.MathUtils.damp(beam.current.z, bz, 2.2, dt);
    target.position.set(beam.current.x, 0, beam.current.z);
    target.updateMatrixWorld();
    spot.current.target = target;
    spot.current.position.set(beam.current.x * 0.35, 8, beam.current.z * 0.35 - 2);
    pool.current.position.set(beam.current.x, 0.015, beam.current.z);
    cone.current.position.set((beam.current.x + spot.current.position.x) / 2, 4, (beam.current.z + spot.current.position.z) / 2);
    cone.current.lookAt(beam.current.x, 0, beam.current.z);
    cone.current.rotateX(Math.PI / 2);

    // scroll moves the camera between four vantage points
    const s = THREE.MathUtils.clamp(scroll.current, 0, 1) * (keys.length - 1);
    const i = Math.min(Math.floor(s), keys.length - 2);
    const f = s - i;
    const a = keys[i], b = keys[i + 1];
    const e = f * f * (3 - 2 * f);
    const tp = a.p.clone().lerp(b.p, e);
    tp.x += pointer.current.x * 0.5; tp.y += -pointer.current.y * 0.25;
    cur.lerp(tp, 1 - Math.exp(-3 * dt));
    camera.position.copy(cur);
    look.copy(a.l).lerp(b.l, e);
    camera.lookAt(look);
  });

  const crates = useMemo(() => {
    const out: { x: number; z: number; i: number }[] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push({ x: (c - (cols - 1) / 2) * 1.25, z: (r - (rows - 1) / 2) * 1.25, i: r * cols + c });
    return out;
  }, [cols, rows]);

  return (
    <>
      <ambientLight intensity={0.35} color="#8a7f6c" />
      <spotLight ref={spot} color="#e8a23a" intensity={small ? 420 : 640} angle={0.34} penumbra={0.9} distance={26} decay={1.6} />
      <mesh rotation-x={-Math.PI / 2} position={[0, 0, 0]}>
        <planeGeometry args={[60, 40]} />
        <meshStandardMaterial color="#0d0b09" roughness={1} />
      </mesh>
      <gridHelper args={[48, 96, "#2a2620", "#1c1915"]} position={[0, 0.002, 0]} />
      {crates.map((c) => (
        <Crate key={c.i} x={c.x * 1.0} z={c.z * 1.0} index={c.i} beam={beam} holdsFigure={c.i === figureAt} />
      ))}
      <mesh ref={pool} rotation-x={-Math.PI / 2}>
        <circleGeometry args={[2.4, 48]} />
        <meshBasicMaterial color="#e8a23a" transparent opacity={0.1} blending={THREE.AdditiveBlending} depthWrite={false} />
      </mesh>
      <mesh ref={cone}>
        <coneGeometry args={[2.1, 8.6, 40, 1, true]} />
        <meshBasicMaterial color="#e8a23a" transparent opacity={0.045} blending={THREE.AdditiveBlending} depthWrite={false} side={THREE.DoubleSide} />
      </mesh>
    </>
  );
}

export default function Scene3D() {
  const [live, setLive] = useState(true);
  const [small, setSmall] = useState(false);
  useEffect(() => {
    const vis = () => setLive(!document.hidden);
    const sz = () => setSmall(innerWidth < 760);
    document.addEventListener("visibilitychange", vis);
    addEventListener("resize", sz);
    sz();
    return () => { document.removeEventListener("visibilitychange", vis); removeEventListener("resize", sz); };
  }, []);
  const cols = small ? 6 : 9, rows = small ? 4 : 5;
  return (
    <Canvas
      className="scene__canvas"
      dpr={[1, small ? 1.25 : 1.6]}
      frameloop={live ? "always" : "never"}
      camera={{ position: [0, 4.6, 10.5], fov: small ? 52 : 38, near: 0.1, far: 60 }}
      gl={{ antialias: !small, powerPreference: "high-performance" }}
      aria-hidden
    >
      <color attach="background" args={["#100e0c"]} />
      <Rig cols={cols} rows={rows} small={small} />
    </Canvas>
  );
}
