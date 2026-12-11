"use client";
import { useEffect, useMemo, useState } from "react";
import type { Address, Hex } from "viem";
import { formatEther } from "viem";
import { roomAbi } from "@/lib/generated/contracts";
import { P, PHASES, MODES, useRoom, seatOf, now, readHiderHandles } from "@/lib/game";
import { explorer, publicClient, readUntil, short } from "@/lib/chain";
import { useWallet, writeAndWait } from "@/lib/wallet";
import { encryptU8, publicDecrypt, userDecrypt } from "@/lib/fhe";
import { Avatar, Board, Countdown, Stat, useAction, useGateNow, useNow, type Mark } from "@/components/ui";
import type { Ctx } from "./shared";
import { SeekingView } from "./SeekingView";
import { ResultView } from "./ResultView";

export function RoomView({ address }: { address: Address }) {
  const me = useWallet((s) => s.address);
  const { room, error, refresh } = useRoom(address, me);
  const act = useAction(refresh);

  if (error && !room) return <div className="container page"><p className="notice notice--bad" role="alert">Could not read this room: {error}</p></div>;
  if (!room) return <div className="container page"><p className="muted">Reading the room from Sepolia…</p></div>;

  const seat = seatOf(room, me);
  const ctx: Ctx = { room, me, seat, isSeeker: seat >= 0 && seat === room.seekerSeat && room.phase >= P.Hiding, isHider: seat >= 0 && !(seat === room.seekerSeat && room.phase >= P.Hiding), act, refresh };
  return (
    <div className="container page room">
      <RoomHeader ctx={ctx} />
      <div className="room__body">
        {room.phase === P.Joining && <JoiningView ctx={ctx} />}
        {room.phase === P.SeekerSelect && <SeekerDrawView ctx={ctx} />}
        {room.phase === P.Hiding && <HidingView ctx={ctx} />}
        {(room.phase === P.Seeking || room.phase === P.Moving) && <SeekingView ctx={ctx} />}
        {room.phase === P.AwaitingReveal && <RevealView ctx={ctx} />}
        {(room.phase === P.Revealed || room.phase === P.Finished || room.phase === P.Cancelled) && <ResultView ctx={ctx} />}
        <StallGuard ctx={ctx} />
      </div>
    </div>
  );
}

function RoomHeader({ ctx }: { ctx: Ctx }) {
  const { room, seat } = ctx;
  const link = typeof window !== "undefined" ? window.location.href : "";
  const [copied, setCopied] = useState(false);
  return (
    <header className="room__head">
      <div className="room__titlerow">
        <div>
          <h1 className="page__title">Room</h1>
          <p className="mono room__addr">{room.address}</p>
          <p className="muted">
            <a href={explorer("address", room.address)} target="_blank" rel="noreferrer">Etherscan</a>
            {" "}· {MODES[room.cfg.mode]} · {room.cfg.stake > 0n ? `${formatEther(room.cfg.stake)} ETH stake` : "no stake"}
            {room.phase >= P.Hiding && ` · round ${Math.min(room.round + 1, room.totalRounds)} of ${room.totalRounds}`}
          </p>
        </div>
        <button className="btn btn--sm" onClick={() => { navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>{copied ? "Link copied" : "Copy invite link"}</button>
      </div>
      <ol className="phases" aria-label="Room phase">
        {PHASES.slice(0, 8).filter((_, i) => i !== P.Moving || room.cfg.moveEvery > 0).map((name) => {
          const i = PHASES.indexOf(name);
          const on = room.phase === i || (room.phase === P.Moving && i === P.Seeking);
          return <li key={name} className={`phase${on ? " is-on" : ""}${room.phase > i ? " is-done" : ""}`} aria-current={on ? "step" : undefined}>{name}</li>;
        })}
        {room.phase === P.Cancelled && <li className="phase is-on">Cancelled</li>}
      </ol>
      <ul className="seats" aria-label="Players">
        {room.players.map((p, i) => {
          const seeker = room.phase >= P.Hiding && i === room.seekerSeat && room.phase < P.Revealed ? true : room.phase >= P.Hiding && i === room.seekerSeat;
          return (
            <li key={p} className={`seat${i === seat ? " is-me" : ""}`}>
              <Avatar address={p} seeker={seeker} />
              <span className="seat__id"><span className="mono">{short(p)}</span>{i === seat && <span className="muted small"> you</span>}</span>
              <span className="muted small">{seeker ? "Seeker" : i === 0 ? "Host" : `Seat ${i}`}{room.phase === P.Hiding && !seeker && (room.hidden[i] ? " · hidden" : " · waiting")}</span>
              {room.phase >= P.Revealed && <span className="tnum small">{room.scores[i]} pts</span>}
            </li>
          );
        })}
      </ul>
    </header>
  );
}

function NeedWallet() { return <p className="notice">Connect a wallet to take part.</p>; }

function JoiningView({ ctx }: { ctx: Ctx }) {
  const { room, me, seat, act } = ctx;
  const t = useGateNow();
  const tReal = useNow();
  const full = room.players.length >= room.cfg.maxPlayers;
  const past = t >= room.cfg.joinDeadline;
  const enough = room.players.length >= room.cfg.minPlayers;
  const canClose = enough && (full || past);
  return (
    <section className="panel">
      <div className="panel__cols">
        <div className="panel__main">
          <h2 className="panel__h">Lobby</h2>
          <p className="muted">{room.players.length} of {room.cfg.maxPlayers} players. At least {room.cfg.minPlayers} are needed.</p>
          <div className="actions">
            {!me && <NeedWallet />}
            {me && seat < 0 && !full && tReal < room.cfg.joinDeadline && (
              <button className="btn btn--primary" disabled={!!act.busy} onClick={() => act.run("Join room", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "join", value: room.cfg.stake }))}>
                {act.busy === "Join room" ? "Joining…" : `Join${room.cfg.stake > 0n ? ` for ${formatEther(room.cfg.stake)} ETH` : ""}`}
              </button>
            )}
            {seat >= 0 && <p className="notice">You are in as seat {seat}.</p>}
            {canClose && (
              <button className="btn btn--primary" disabled={!!act.busy} onClick={() => act.run("Close joining", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "closeJoining" }))}>Close joining and start</button>
            )}
            {past && !enough && (
              <button className="btn" disabled={!!act.busy} onClick={() => act.run("Cancel room", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "cancelUnderfilled" }))}>Cancel and refund stakes</button>
            )}
          </div>
          {!canClose && !past && <p className="muted small">Anyone can start the game once the room is full, or after the timer ends with enough players.</p>}
        </div>
        <aside className="panel__side">
          <Countdown to={room.cfg.joinDeadline} label="Joining closes" />
          <dl className="stats">
            <Stat label="Boxes per hider">{room.cfg.boxMultiplier}</Stat>
            <Stat label="Rounds">{room.cfg.rounds}</Stat>
            <Stat label="Hiders may share a box">{room.cfg.allowStacking ? "Yes" : "No"}</Stat>
            <Stat label="Move windows">{room.cfg.moveEvery ? `Every ${room.cfg.moveEvery} attempts` : "Off"}</Stat>
            <Stat label="Proximity hints">{room.cfg.proximityHints ? `Every ${room.cfg.proximityEvery} attempts` : "Off"}</Stat>
            <Stat label="Seeker">{room.cfg.seekerMode === 0 ? "Rotation" : "Random draw"}</Stat>
          </dl>
        </aside>
      </div>
    </section>
  );
}

function SeekerDrawView({ ctx }: { ctx: Ctx }) {
  const { room, me, act } = ctx;
  const [spin, setSpin] = useState(0);
  useEffect(() => { const i = setInterval(() => setSpin((s) => (s + 1) % room.players.length), 260); return () => clearInterval(i); }, [room.players.length]);
  const request = () => act.run("Request seeker draw", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "requestSeeker" }));
  const reveal = () => act.run("Reveal the seeker", async () => {
    const handle = await readUntil(() => publicClient.readContract({ address: room.address, abi: roomAbi, functionName: "seekerHandle" }) as Promise<Hex>, (h) => !/^0x0+$/.test(h));
    const pd = await publicDecrypt([handle]);
    return writeAndWait({ address: room.address, abi: roomAbi, functionName: "submitSeeker", args: [pd.cleartexts, pd.proof] });
  });
  return (
    <section className="panel">
      <h2 className="panel__h">Who is it?</h2>
      <div className="draw" aria-live="polite">
        {room.players.map((p, i) => <div key={p} className={`draw__cell${spin === i && room.seekerRequested ? " is-lit" : ""}`}><Avatar address={p} size={56} /><span className="small mono">{short(p)}</span></div>)}
      </div>
      <p className="muted">The seeker is drawn with encrypted on-chain randomness. Zama’s key service decrypts the result and the contract verifies its signature.</p>
      <div className="actions">
        {!me && <NeedWallet />}
        {me && !room.seekerRequested && <button className="btn btn--primary" disabled={!!act.busy} onClick={request}>Draw the seeker</button>}
        {me && room.seekerRequested && <button className="btn btn--primary" disabled={!!act.busy} onClick={reveal}>{act.busy ? "Waiting for the key service…" : "Reveal the seeker"}</button>}
      </div>
    </section>
  );
}

export function useOwnBox(ctx: Ctx, deps: unknown[]) {
  const { room, seat, me } = ctx;
  const [pos, setPos] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const verify = async () => {
    if (!me || seat < 0) return;
    setLoading(true); setErr(null);
    try {
      const { pos: h } = await readUntil(() => readHiderHandles(room.address, seat), (x) => !/^0x0+$/.test(x.pos));
      const res = await userDecrypt(room.address, [h]);
      const v = res[h.toLowerCase()] ?? res[h];
      setPos(Number(v));
    } catch (e) { setErr((e as Error).message.slice(0, 160)); } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setPos(null); }, [room.round, ...deps]);
  return { pos, err, loading, verify };
}

function HidingView({ ctx }: { ctx: Ctx }) {
  const { room, seat, isSeeker, me, act } = ctx;
  const [pick, setPick] = useState<number | null>(null);
  const t = useGateNow();
  const tReal = useNow();
  const own = useOwnBox(ctx, [room.hidden[seat]]);
  const hidden = seat >= 0 && room.hidden[seat];
  const late = t >= room.hideDeadline;
  const tooLateToHide = tReal >= room.hideDeadline;
  const stallers = room.players.map((_, i) => i).filter((i) => i !== room.seekerSeat && !room.hidden[i]);
  const hiders = room.players.length - 1;

  const hide = () => act.run("Hide", async () => {
    const { handle, proof } = await encryptU8(room.address, pick!);
    // with stacking off, each earlier hider adds ~253k gas (measured on Sepolia: 2.15M for the first, 5.64M for the 15th).
    // Hides sent at the same time estimate against fewer hiders than will have hidden when they land, so pad for the rest.
    const extraGas = room.cfg.allowStacking ? 0n : 260_000n * BigInt(Math.max(0, room.players.length - 2 - room.hiddenCount));
    const r = await writeAndWait({ address: room.address, abi: roomAbi, functionName: "hide", args: [handle, proof], extraGas });
    return r;
  }).then((r) => { if (r) own.verify(); });

  const marks: Record<number, Mark> = own.pos !== null ? { [own.pos]: { kind: "own", label: "you" } } : {};
  return (
    <section className="panel">
      <div className="panel__cols">
        <div className="panel__main">
          <h2 className="panel__h">{isSeeker ? "The hiders are choosing" : hidden ? "You are hidden" : "Pick your box"}</h2>
          <p className="muted">{isSeeker ? "Close your eyes. You cannot see where anyone hides, and neither can the chain." : "Your choice is encrypted in this browser before it is sent. Nobody can read it, including the seeker."}</p>
          {!me && <NeedWallet />}
          {seat < 0 && me && <p className="notice">This wallet is not in the room. You can watch.</p>}
          <Board boxes={room.boxes} cols={room.cols} selected={pick} marks={marks}
            onSelect={!isSeeker && !hidden && seat >= 0 && !tooLateToHide ? setPick : undefined}
            caption={isSeeker || seat < 0 ? `${room.boxes} boxes` : hidden ? (own.pos !== null ? `You are in box ${own.pos + 1}.` : "Verify to see your final box.") : pick !== null ? `Box ${pick + 1} selected.` : "Tap a box."} />
          <div className="actions">
            {!isSeeker && !hidden && seat >= 0 && <button className="btn btn--primary" disabled={pick === null || !!act.busy || tooLateToHide} onClick={hide}>{act.busy === "Hide" ? "Encrypting and hiding…" : "Hide here"}</button>}
            {hidden && <button className="btn" disabled={own.loading} onClick={own.verify}>{own.loading ? "Decrypting…" : "Verify my box"}</button>}
            {late && stallers.length > 0 && (
              <button className="btn" disabled={!!act.busy} onClick={() => act.run("Auto-hide", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "autoHide", args: [stallers], extraGas: room.cfg.allowStacking ? 0n : 260_000n * BigInt(room.players.length) }))}>
                Auto-hide {stallers.length} late {stallers.length === 1 ? "hider" : "hiders"}
              </button>
            )}
          </div>
          {own.err && <p className="notice notice--bad" role="alert">{own.err}</p>}
          {!room.cfg.allowStacking && <p className="muted small">Stacking is off: if your box is taken, the contract moves you to a free one. Verify to see where you ended up.</p>}
        </div>
        <aside className="panel__side">
          <Countdown to={room.hideDeadline} label="Hiding closes" />
          <dl className="stats">
            <Stat label="Hidden">{room.hiddenCount} of {hiders}</Stat>
            <Stat label="Boxes">{room.boxes}</Stat>
            <Stat label="Seeker attempts">{room.attempts}</Stat>
          </dl>
        </aside>
      </div>
    </section>
  );
}

function RevealView({ ctx }: { ctx: Ctx }) {
  const { room, me, act } = ctx;
  const go = () => act.run("Reveal the round", async () => {
    const handles = (await publicClient.readContract({ address: room.address, abi: roomAbi, functionName: "revealHandles" })) as Hex[];
    const pd = await publicDecrypt(handles);
    return writeAndWait({ address: room.address, abi: roomAbi, functionName: "submitReveal", args: [pd.cleartexts, pd.proof] });
  });
  return (
    <section className="panel">
      <h2 className="panel__h">Round over</h2>
      <p className="muted">The seeker used {room.attemptsUsed} of {room.attempts} attempts. Every position and found flag is now publicly decryptable. Anyone can ask Zama’s key service for the decryption and submit its signed proof to the room.</p>
      <div className="actions">
        {!me ? <NeedWallet /> : <button className="btn btn--primary" disabled={!!act.busy} onClick={go}>{act.busy ? "Decrypting and submitting…" : "Reveal and score the round"}</button>}
      </div>
    </section>
  );
}

function StallGuard({ ctx }: { ctx: Ctx }) {
  const { room, act } = ctx;
  const t = useGateNow();
  if (room.phase < P.SeekerSelect || room.phase > P.Revealed || t < room.stallDeadline) return null;
  return (
    <div className="notice notice--bad">
      <p>Nothing has happened in this room for two days. Anyone can cancel it and refund every stake.</p>
      <button className="btn btn--sm" disabled={!!act.busy} onClick={() => act.run("Cancel stalled room", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "cancelStalled" }))}>Cancel and refund</button>
    </div>
  );
}

export { now };
