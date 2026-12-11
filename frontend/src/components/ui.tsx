"use client";
import { useEffect, useState, useCallback, type ReactNode } from "react";
import { useToast } from "@astryxdesign/core/Toast";
import { explorer, short } from "@/lib/chain";
import { now } from "@/lib/game";

/** Deterministic 5x5 mirrored hairline identicon from an address: this is the player's avatar. */
export function Avatar({ address, size = 40, seeker = false }: { address: string; size?: number; seeker?: boolean }) {
  const hex = address.toLowerCase().replace("0x", "");
  const cells: boolean[] = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 3; x++) cells.push(parseInt(hex[(y * 3 + x) % hex.length], 16) % 2 === 0);
  const px = size / 5;
  const hue = parseInt(hex.slice(0, 2), 16);
  return (
    <svg className={`avatar${seeker ? " avatar--seeker" : ""}`} width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`Player ${short(address)}${seeker ? ", seeker" : ""}`}>
      <rect width={size} height={size} fill="var(--color-paper-3)" />
      {cells.map((on, i) => {
        if (!on) return null;
        const y = Math.floor(i / 3), x = i % 3;
        const fill = `oklch(${70 + (hue % 18)}% 0.05 ${(hue * 7) % 360})`;
        return (
          <g key={i} fill={seeker ? "var(--color-accent)" : fill}>
            <rect x={x * px} y={y * px} width={px} height={px} />
            {x < 2 && <rect x={(4 - x) * px} y={y * px} width={px} height={px} />}
          </g>
        );
      })}
      <rect x=".5" y=".5" width={size - 1} height={size - 1} fill="none" stroke="var(--color-rule)" />
    </svg>
  );
}

export function useNow(intervalMs = 1000) {
  const [t, setT] = useState(now());
  useEffect(() => { const i = setInterval(() => setT(now()), intervalMs); return () => clearInterval(i); }, [intervalMs]);
  return t;
}

/**
 * Clock for gating permissionless, time-locked actions. Sepolia's latest block can trail the browser clock by up to a slot (12s),
 * so offering a button at the exact deadline makes gas estimation revert with TooEarly. Lag by 13s so it only appears once it will pass.
 */
export function useGateNow() { return useNow() - 13; }

export function Countdown({ to, label }: { to: number; label: string }) {
  const t = useNow();
  const left = Math.max(0, to - t);
  const m = Math.floor(left / 60), s = left % 60;
  const total = left >= 3600 ? `${Math.floor(left / 3600)}h ${String(m % 60).padStart(2, "0")}m` : `${m}:${String(s).padStart(2, "0")}`;
  return (
    <div className="countdown" role="timer" aria-label={`${label}: ${left} seconds left`}>
      <span className="countdown__n figure tnum">{to === 0 ? "–" : total}</span>
      <span className="muted small">{left === 0 && to !== 0 ? `${label} passed` : label}</span>
    </div>
  );
}

export type Mark = { kind: "hit" | "miss" | "count" | "area" | "own" | "found"; label?: string };
export function Board({ boxes, cols, selected, onSelect, marks = {}, disabled, caption, area }: {
  boxes: number; cols: number; selected?: number | null; onSelect?: (b: number) => void;
  marks?: Record<number, Mark>; disabled?: boolean; caption?: ReactNode; area?: { x: number; y: number } | null;
}) {
  return (
    <figure className="board-wrap">
      <div className="board" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} role="grid" aria-label={`Board of ${boxes} boxes`}>
        {Array.from({ length: boxes }, (_, b) => {
          const m = marks[b];
          const inArea = area && [0, 1].some((dx) => [0, 1].some((dy) => area.x + dx === b % cols && area.y + dy === Math.floor(b / cols)));
          return (
            <button
              key={b} type="button" role="gridcell"
              className={`crate${selected === b ? " is-selected" : ""}${m ? ` is-${m.kind}` : ""}${inArea ? " is-area" : ""}`}
              disabled={disabled || !onSelect} onClick={() => onSelect?.(b)}
              aria-label={`Box ${b + 1}${m ? `, ${m.kind}${m.label ? " " + m.label : ""}` : ""}${selected === b ? ", selected" : ""}`}
              aria-pressed={selected === b}
            >
              <span className="crate__n tnum">{b + 1}</span>
              {m?.label && <span className="crate__mark tnum">{m.label}</span>}
            </button>
          );
        })}
      </div>
      {caption && <figcaption className="muted small">{caption}</figcaption>}
    </figure>
  );
}

const FRIENDLY: Record<string, string> = {
  WrongPhase: "The room is in a different phase now. Refresh and try again.",
  TooEarly: "Too early: the deadline for this step has not passed.",
  TooLate: "Too late: the deadline for this step has passed.",
  AlreadyJoined: "This wallet already joined the room.",
  AlreadyDone: "That action was already used.",
  WrongStake: "The stake you sent does not match the room's stake.",
  RoomFull: "The room is full.",
  NotSeeker: "Only the seeker can do that.",
  NotHider: "Only a hider can do that.",
  NotPlayer: "This wallet is not in the room.",
  BadArgument: "The contract rejected those arguments.",
  ModeDisabled: "This room's mode does not allow that.",
  NoAttemptsLeft: "No attempts left.",
  NothingToClaim: "Nothing to withdraw.",
  BadConfig: "The room settings are invalid.",
  InvalidKMSSignatures: "The decryption proof was rejected on-chain.",
};
export function explain(e: unknown): string {
  const err = e as { shortMessage?: string; message?: string; cause?: { data?: { errorName?: string } }; name?: string };
  const text = `${err.shortMessage ?? ""} ${err.message ?? ""}`;
  const name = err.cause?.data?.errorName ?? Object.keys(FRIENDLY).find((k) => text.includes(k + "()") || text.includes(`'${k}'`) || text.includes(`: ${k}`));
  if (name && FRIENDLY[name]) return FRIENDLY[name];
  if (/User rejected|denied transaction|rejected the request/i.test(text)) return "You rejected the request in your wallet.";
  if (/insufficient funds/i.test(text)) return "This wallet does not have enough Sepolia ETH for gas.";
  return (err.shortMessage ?? err.message ?? "Something went wrong").slice(0, 240);
}

/** Runs one user action: toast progress, re-read the room, toast the result with an Etherscan link. */
export function useAction(refresh: () => Promise<unknown>) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async <T extends { hash?: string } | void>(label: string, fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(label);
    try {
      const r = await fn();
      await refresh();
      const hash = (r as { hash?: string } | undefined)?.hash;
      toast({
        body: hash ? <span>{label} confirmed. <a href={explorer("tx", hash)} target="_blank" rel="noreferrer">View transaction</a></span> : <span>{label} done.</span>,
        isAutoHide: true, autoHideDuration: 5000, uniqueID: label,
      });
      return r;
    } catch (e) {
      toast({ body: explain(e), type: "error", isAutoHide: true, autoHideDuration: 9000, uniqueID: `err-${label}` });
      return undefined;
    } finally { setBusy(null); }
  }, [refresh, toast]);
  return { busy, run };
}

export function Stat({ label, children }: { label: string; children: ReactNode }) {
  return <div className="stat"><dt className="muted small">{label}</dt><dd>{children}</dd></div>;
}
