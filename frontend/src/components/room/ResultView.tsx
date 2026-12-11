"use client";
import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { roomAbi } from "@/lib/generated/contracts";
import { P } from "@/lib/game";
import { publicClient, short } from "@/lib/chain";
import { writeAndWait } from "@/lib/wallet";
import { Avatar, Board, Stat, type Mark } from "@/components/ui";
import type { Ctx } from "./shared";

interface Res { pos: number; found: boolean; foundAt: number }

export function ResultView({ ctx }: { ctx: Ctx }) {
  const { room, me, seat, act } = ctx;
  const [res, setRes] = useState<Record<number, Res>>({});
  const cancelled = room.phase === P.Cancelled;

  useEffect(() => {
    if (cancelled) return;
    let alive = true;
    const hiders = room.players.map((_, i) => i).filter((i) => i !== room.seekerSeat);
    publicClient.multicall({
      contracts: hiders.map((s) => ({ address: room.address, abi: roomAbi, functionName: "results", args: [room.round * 16 + s] })) as never,
      allowFailure: false,
    }).then((rows) => {
      if (!alive) return;
      const out: Record<number, Res> = {};
      (rows as unknown as unknown[][]).forEach((r, i) => { out[hiders[i]] = { pos: Number(r[0]), found: Boolean(r[1]), foundAt: Number(r[2]) }; });
      setRes(out);
    }).catch(() => {});
    return () => { alive = false; };
  }, [room.address, room.round, room.seekerSeat, room.players, cancelled]);

  const order = room.players.map((_, i) => i).sort((a, b) => room.scores[b] - room.scores[a] || a - b);
  const pot = room.cfg.stake * BigInt(room.players.length);
  const split = [5000n, 3000n, 2000n];
  const marks: Record<number, Mark> = {};
  Object.entries(res).forEach(([s, r]) => { marks[r.pos] = { kind: r.found ? "found" : "own", label: marks[r.pos] ? `${marks[r.pos].label}+#${s}` : `#${s}` }; });
  const final = room.phase === P.Finished;

  return (
    <section className="panel">
      <div className="panel__cols">
        <div className="panel__main">
          <h2 className="panel__h">{cancelled ? "Room cancelled" : final ? "Final standings" : `Round ${room.round + 1} revealed`}</h2>
          {cancelled ? (
            <p className="muted">This room was cancelled. Every stake is refundable.</p>
          ) : (
            <>
              <Board boxes={room.boxes} cols={room.cols} marks={marks} caption="Where every hider was at the end. Amber boxes held a hider who was found." />
              <table className="table">
                <caption className="sr-only">Hiders</caption>
                <thead><tr><th scope="col">Hider</th><th scope="col">Box</th><th scope="col">Result</th></tr></thead>
                <tbody>
                  {Object.entries(res).map(([s, r]) => (
                    <tr key={s}><td><span className="inline-id"><Avatar address={room.players[Number(s)]} size={22} /> #{s}</span></td><td className="tnum">{r.pos + 1}</td><td>{r.found ? `Found on attempt ${r.foundAt}` : "Never found"}</td></tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
          <div className="actions">
            {room.phase === P.Revealed && me && <button className="btn btn--primary" disabled={!!act.busy} onClick={() => act.run("Start next round", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "startNextRound" }))}>Start round {room.round + 2}</button>}
            {(final || cancelled) && room.claimable > 0n && <button className="btn btn--primary" disabled={!!act.busy} onClick={() => act.run("Withdraw", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "withdraw" }))}>Withdraw {formatEther(room.claimable)} ETH</button>}
            {(final || cancelled) && me && seat >= 0 && room.claimable === 0n && <span className="muted">Nothing left for this wallet to withdraw.</span>}
          </div>
        </div>
        <aside className="panel__side">
          <h3>Leaderboard</h3>
          <ol className="board-list">
            {order.map((i, rank) => (
              <li key={i} className={`board-list__row${i === seat ? " is-me" : ""}`}>
                <span className="tnum muted">{rank + 1}</span>
                <Avatar address={room.players[i]} size={28} seeker={false} />
                <span className="mono small">{short(room.players[i])}</span>
                <span className="tnum">{room.scores[i]}</span>
                {final && pot > 0n && rank < 3 && <span className="muted small">{formatEther((pot * split[rank]) / 10000n)} ETH</span>}
              </li>
            ))}
          </ol>
          <dl className="stats">
            <Stat label="Rounds played">{Math.min(room.round + (room.phase === P.Revealed || final ? 1 : 0), room.totalRounds)} of {room.totalRounds}</Stat>
            {pot > 0n && <Stat label="Pot">{formatEther(pot)} ETH</Stat>}
          </dl>
          {final && pot > 0n && <p className="muted small">Top three share the pot 50, 30 and 20 percent. Ties go to the lower seat.</p>}
        </aside>
      </div>
    </section>
  );
}
