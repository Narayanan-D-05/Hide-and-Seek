"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Address, Hex } from "viem";
import { publicClient } from "./chain";
import { roomAbi, factoryAbi, FACTORY_ADDRESS } from "./generated/contracts";

export const PHASES = ["Joining", "Seeker draw", "Hiding", "Seeking", "Move window", "Awaiting reveal", "Revealed", "Finished", "Cancelled"] as const;
export const P = { Joining: 0, SeekerSelect: 1, Hiding: 2, Seeking: 3, Moving: 4, AwaitingReveal: 5, Revealed: 6, Finished: 7, Cancelled: 8 } as const;
export const MODES = ["Targeted", "Open box", "Hybrid"] as const;
export const KIND = ["Targeted", "Open box", "X-ray", "Skipped"] as const;

export interface Cfg {
  minPlayers: number; maxPlayers: number; boxMultiplier: number; attemptMode: number; fixedAttempts: number; ratioBps: number;
  mode: number; seekerMode: number; proximityHints: boolean; proximityEvery: number; allowStacking: boolean; moveEvery: number;
  adjacentMovesOnly: boolean; rounds: number; joinDeadline: number; hideDuration: number; turnTimeout: number; moveWindow: number; stake: bigint;
}
export interface RoomData {
  address: Address; phase: number; cfg: Cfg; host: Address; players: Address[];
  boxes: number; cols: number; rows: number; attempts: number; attemptsUsed: number; round: number; totalRounds: number; seekerSeat: number;
  hideDeadline: number; turnDeadline: number; moveDeadline: number; stallDeadline: number; moveWindowId: number; hiddenCount: number;
  xrayUsed: boolean; seekerRequested: boolean; scores: number[]; hidden: boolean[]; smokeUsed: boolean[]; movedInWindow: number[]; claimable: bigint;
}
export interface SearchRec { idx: number; kind: number; hider: number; box: number; at: number; hit: Hex; count: Hex; prox: Hex; hinted: boolean }

const CFG_KEYS = ["minPlayers", "maxPlayers", "boxMultiplier", "attemptMode", "fixedAttempts", "ratioBps", "mode", "seekerMode", "proximityHints", "proximityEvery", "allowStacking", "moveEvery", "adjacentMovesOnly", "rounds", "joinDeadline", "hideDuration", "turnTimeout", "moveWindow", "stake"] as const;
const SCALARS = ["phase", "host", "boxes", "cols", "attempts", "attemptsUsed", "round", "totalRounds", "seekerSeat", "hideDeadline", "turnDeadline", "moveDeadline", "stallDeadline", "moveWindowId", "hiddenCount", "xrayUsed", "seekerRequested", "playerCount", "cfg"] as const;

export async function readRoom(address: Address, me?: Address): Promise<RoomData> {
  const a = { address, abi: roomAbi } as const;
  const first = await publicClient.multicall({ contracts: SCALARS.map((functionName) => ({ ...a, functionName })) as never, allowFailure: false }) as unknown[];
  const g = Object.fromEntries(SCALARS.map((k, i) => [k, first[i]])) as Record<string, never>;
  const n = Number(g.playerCount);
  const idx = Array.from({ length: n }, (_, i) => i);
  const per = await publicClient.multicall({
    contracts: [
      ...idx.map((i) => ({ ...a, functionName: "players", args: [BigInt(i)] })),
      ...idx.map((i) => ({ ...a, functionName: "score", args: [i] })),
      ...idx.map((i) => ({ ...a, functionName: "hidden", args: [i] })),
      ...idx.map((i) => ({ ...a, functionName: "smokeUsed", args: [i] })),
      ...idx.map((i) => ({ ...a, functionName: "movedInWindow", args: [i] })),
      ...(me ? [{ ...a, functionName: "claimable", args: [me] }] : []),
    ] as never,
    allowFailure: false,
  }) as unknown[];
  const slice = (k: number) => per.slice(k * n, (k + 1) * n);
  const cfgArr = g.cfg as unknown as unknown[];
  const cfg = Object.fromEntries(CFG_KEYS.map((k, i) => [k, cfgArr[i]])) as unknown as Cfg;
  for (const k of CFG_KEYS) if (k !== "stake" && typeof cfg[k] === "bigint") (cfg as unknown as Record<string, number>)[k] = Number(cfg[k]);
  const boxes = Number(g.boxes), cols = Number(g.cols);
  return {
    address, phase: Number(g.phase), cfg, host: g.host as Address, players: slice(0) as Address[],
    boxes, cols, rows: cols ? Math.ceil(boxes / cols) : 0,
    attempts: Number(g.attempts), attemptsUsed: Number(g.attemptsUsed), round: Number(g.round), totalRounds: Number(g.totalRounds), seekerSeat: Number(g.seekerSeat),
    hideDeadline: Number(g.hideDeadline), turnDeadline: Number(g.turnDeadline), moveDeadline: Number(g.moveDeadline), stallDeadline: Number(g.stallDeadline),
    moveWindowId: Number(g.moveWindowId), hiddenCount: Number(g.hiddenCount), xrayUsed: Boolean(g.xrayUsed), seekerRequested: Boolean(g.seekerRequested),
    scores: slice(1).map(Number), hidden: slice(2) as boolean[], smokeUsed: slice(3) as boolean[], movedInWindow: slice(4).map(Number),
    claimable: me ? (per[per.length - 1] as bigint) : 0n,
  };
}

export async function readSearches(address: Address, round: number, count: number): Promise<SearchRec[]> {
  if (count === 0) return [];
  const rows = await publicClient.multicall({
    contracts: Array.from({ length: count }, (_, i) => ({ address, abi: roomAbi, functionName: "getSearch", args: [round, i] })) as never,
    allowFailure: false,
  }) as unknown as unknown[][];
  return rows.map((r, idx) => ({ idx, kind: Number(r[0]), hider: Number(r[1]), box: Number(r[2]), at: Number(r[3]), hit: r[4] as Hex, count: r[5] as Hex, prox: r[6] as Hex, hinted: Boolean(r[7]) }));
}

export async function readHiderHandles(address: Address, seat: number) {
  const [pos, found] = (await publicClient.readContract({ address, abi: roomAbi, functionName: "getHiderHandles", args: [seat] })) as [Hex, Hex];
  return { pos, found };
}

/** Poll a room; `refresh()` re-reads immediately (call it after each transaction). */
export function useRoom(address: Address, me?: Address) {
  const [room, setRoom] = useState<RoomData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    try { const r = await readRoom(address, me); if (alive.current) { setRoom(r); setError(null); } return r; }
    catch (e) { if (alive.current) setError((e as Error).message); return null; }
  }, [address, me]);
  useEffect(() => {
    alive.current = true;
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 7000);
    return () => { alive.current = false; clearInterval(t); };
  }, [refresh]);
  return { room, error, refresh };
}

export async function listRooms(limit = 24) {
  const total = Number(await publicClient.readContract({ address: FACTORY_ADDRESS, abi: factoryAbi, functionName: "roomCount" }));
  const from = Math.max(0, total - limit);
  const addrs = (await publicClient.readContract({ address: FACTORY_ADDRESS, abi: factoryAbi, functionName: "rooms", args: [BigInt(from), BigInt(total - from)] })) as Address[];
  const rows = await publicClient.multicall({
    contracts: addrs.flatMap((address) => [
      { address, abi: roomAbi, functionName: "phase" }, { address, abi: roomAbi, functionName: "playerCount" },
      { address, abi: roomAbi, functionName: "cfg" }, { address, abi: roomAbi, functionName: "host" },
    ]) as never,
    allowFailure: false,
  }) as unknown[];
  return { total, rooms: addrs.map((address, i) => {
    const cfg = rows[i * 4 + 2] as unknown[];
    return { address, phase: Number(rows[i * 4]), players: Number(rows[i * 4 + 1]), max: Number(cfg[1]), min: Number(cfg[0]), stake: cfg[18] as bigint, joinDeadline: Number(cfg[14]), host: rows[i * 4 + 3] as Address };
  }).reverse() };
}

export const now = () => Math.floor(Date.now() / 1000);
export const seatOf = (room: RoomData, me?: Address) => (me ? room.players.findIndex((p) => p.toLowerCase() === me.toLowerCase()) : -1);
