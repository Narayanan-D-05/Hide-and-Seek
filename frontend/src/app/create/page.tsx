"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { parseEther, parseEventLogs } from "viem";
import { factoryAbi, FACTORY_ADDRESS } from "@/lib/generated/contracts";
import { writeAndWait, useWallet } from "@/lib/wallet";
import { useAction } from "@/components/ui";
import { preview } from "@/lib/rules";

export default function Create() {
  const router = useRouter();
  const { address } = useWallet();
  const [f, setF] = useState({
    minPlayers: 3, maxPlayers: 5, boxMultiplier: 3, attemptMode: 0, fixedAttempts: 8, ratioPct: 60, mode: 2, seekerMode: 0,
    proximityHints: true, proximityEvery: 3, allowStacking: true, moveEvery: 3, adjacentMovesOnly: true, rounds: 1,
    joinMinutes: 30, hideMinutes: 10, turnMinutes: 10, moveSeconds: 120, stake: "0.001",
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const num = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => set(k, Number(e.target.value) as never);
  const { busy, run } = useAction(async () => {});

  const invalid = useMemo(() => {
    if (f.minPlayers < 3 || f.maxPlayers > 16 || f.minPlayers > f.maxPlayers) return "Players must be between 3 and 16, with min no larger than max.";
    if (f.boxMultiplier < 2) return "Box multiplier must be at least 2.";
    if (f.attemptMode === 1 && f.fixedAttempts < 1) return "Fixed attempts must be at least 1.";
    if (f.attemptMode === 2 && (f.ratioPct < 1 || f.ratioPct > 100)) return "Attempt ratio must be 1 to 100 percent.";
    if (f.proximityHints && f.proximityEvery < 1) return "Proximity interval must be at least 1.";
    if (f.moveEvery > 0 && f.moveSeconds < 1) return "A move window needs at least one second.";
    if (f.rounds < 1) return "At least one round.";
    // the room can be cancelled by anyone after 2 days without activity: keep every single wait well under that
    if (f.hideMinutes < 1 || f.hideMinutes > 1440 || f.turnMinutes < 1 || f.turnMinutes > 1440) return "Hiding time and the seeker turn limit must be 1 to 1440 minutes (a room with no activity for 2 days can be cancelled by anyone).";
    if (f.moveEvery > 0 && f.moveSeconds > 86400) return "A move window can last at most 24 hours.";
    try { if (parseEther(f.stake || "0") < 0n) return "Stake cannot be negative."; } catch { return "Stake is not a number."; }
    return null;
  }, [f]);
  const lo = preview(f.minPlayers, f.boxMultiplier, f.attemptMode, f.fixedAttempts, f.ratioPct);
  const hi = preview(f.maxPlayers, f.boxMultiplier, f.attemptMode, f.fixedAttempts, f.ratioPct);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const stake = parseEther(f.stake || "0");
    const cfg = {
      minPlayers: f.minPlayers, maxPlayers: f.maxPlayers, boxMultiplier: f.boxMultiplier, attemptMode: f.attemptMode, fixedAttempts: f.fixedAttempts,
      ratioBps: f.ratioPct * 100, mode: f.mode, seekerMode: f.seekerMode, proximityHints: f.proximityHints, proximityEvery: f.proximityEvery,
      allowStacking: f.allowStacking, moveEvery: f.moveEvery, adjacentMovesOnly: f.adjacentMovesOnly, rounds: f.rounds,
      joinDeadline: BigInt(Math.floor(Date.now() / 1000) + f.joinMinutes * 60), hideDuration: f.hideMinutes * 60, turnTimeout: f.turnMinutes * 60, moveWindow: f.moveSeconds, stake,
    };
    const r = await run("Create room", () => writeAndWait({ address: FACTORY_ADDRESS, abi: factoryAbi, functionName: "createRoom", args: [cfg], value: stake }));
    if (r) {
      const ev = parseEventLogs({ abi: factoryAbi, logs: r.receipt.logs, eventName: "RoomDeployed" })[0];
      if (ev) router.push(`/room/${ev.args.room}`);
    }
  }

  return (
    <div className="container page">
      <header className="page__head">
        <h1 className="page__title">Create a room</h1>
        <p className="muted">You take seat 0 and pay the stake. Settings lock afterwards.</p>
      </header>
      <form className="create" onSubmit={submit}>
        <fieldset className="create__group">
          <legend><h3>Players</h3></legend>
          <label className="field"><span>Minimum players (3 to 16)</span><input className="input" type="number" min={3} max={16} value={f.minPlayers} onChange={num("minPlayers")} /></label>
          <label className="field"><span>Maximum players (up to 16)</span><input className="input" type="number" min={3} max={16} value={f.maxPlayers} onChange={num("maxPlayers")} /></label>
          <label className="field"><span>Stake per player (ETH, 0 for none)</span><input className="input" inputMode="decimal" value={f.stake} onChange={(e) => set("stake", e.target.value)} /></label>
          <label className="field"><span>Rounds (the seeker rotates)</span><input className="input" type="number" min={1} max={16} value={f.rounds} onChange={num("rounds")} /></label>
          <label className="field"><span>Seeker</span>
            <select className="select" value={f.seekerMode} onChange={num("seekerMode")}><option value={0}>Rotation, seat 0 first</option><option value={1}>Random, drawn with encrypted randomness</option></select></label>
        </fieldset>
        <fieldset className="create__group">
          <legend><h3>Board and attempts</h3></legend>
          <label className="field"><span>Boxes per hider (2 or more)</span><input className="input" type="number" min={2} max={20} value={f.boxMultiplier} onChange={num("boxMultiplier")} /></label>
          <label className="field"><span>Attempts</span>
            <select className="select" value={f.attemptMode} onChange={num("attemptMode")}><option value={0}>Formula: hiders + half the spare boxes</option><option value={1}>Fixed number</option><option value={2}>Ratio of boxes</option></select></label>
          {f.attemptMode === 1 && <label className="field"><span>Fixed attempts</span><input className="input" type="number" min={1} max={250} value={f.fixedAttempts} onChange={num("fixedAttempts")} /></label>}
          {f.attemptMode === 2 && <label className="field"><span>Share of boxes, percent</span><input className="input" type="number" min={1} max={100} value={f.ratioPct} onChange={num("ratioPct")} /></label>}
          <dl className="preview" aria-live="polite">
            <div><dt className="muted small">With {f.minPlayers} players</dt><dd className="tnum">{lo.boxes} boxes, {lo.attempts} attempts</dd></div>
            <div><dt className="muted small">With {f.maxPlayers} players</dt><dd className="tnum">{hi.boxes} boxes, {hi.attempts} attempts</dd></div>
          </dl>
        </fieldset>
        <fieldset className="create__group">
          <legend><h3>Rules</h3></legend>
          <label className="field"><span>Search mode</span>
            <select className="select" value={f.mode} onChange={num("mode")}><option value={0}>Targeted: name a hider and a box</option><option value={1}>Open box: count and tag everyone in a box</option><option value={2}>Hybrid: open boxes for counts, then targeted guesses</option></select></label>
          <label className="check"><input type="checkbox" checked={f.proximityHints} onChange={(e) => set("proximityHints", e.target.checked)} /> Proximity hint on every Nth attempt</label>
          {f.proximityHints && <label className="field"><span>Hint every N attempts</span><input className="input" type="number" min={1} max={20} value={f.proximityEvery} onChange={num("proximityEvery")} /></label>}
          <label className="check"><input type="checkbox" checked={f.allowStacking} onChange={(e) => set("allowStacking", e.target.checked)} /> Hiders may share a box</label>
          <label className="field"><span>Move window after every N attempts (0 for none)</span><input className="input" type="number" min={0} max={50} value={f.moveEvery} onChange={num("moveEvery")} /></label>
          {f.moveEvery > 0 && <label className="check"><input type="checkbox" checked={f.adjacentMovesOnly} onChange={(e) => set("adjacentMovesOnly", e.target.checked)} /> Moves to adjacent boxes only</label>}
        </fieldset>
        <fieldset className="create__group">
          <legend><h3>Clocks</h3></legend>
          <label className="field"><span>Joining stays open (minutes)</span><input className="input" type="number" min={1} value={f.joinMinutes} onChange={num("joinMinutes")} /></label>
          <label className="field"><span>Hiding time (minutes)</span><input className="input" type="number" min={1} max={1440} value={f.hideMinutes} onChange={num("hideMinutes")} /></label>
          <label className="field"><span>Seeker turn limit (minutes)</span><input className="input" type="number" min={1} max={1440} value={f.turnMinutes} onChange={num("turnMinutes")} /></label>
          {f.moveEvery > 0 && <label className="field"><span>Move window (seconds)</span><input className="input" type="number" min={10} value={f.moveSeconds} onChange={num("moveSeconds")} /></label>}
        </fieldset>
        <div className="create__submit">
          {invalid && <p className="notice notice--bad" role="alert">{invalid}</p>}
          {!address && <p className="muted">Connect a wallet to create the room.</p>}
          <button className="btn btn--primary" type="submit" disabled={!!invalid || !address || !!busy}>{busy ? "Creating…" : "Create room"}</button>
        </div>
      </form>
    </div>
  );
}
