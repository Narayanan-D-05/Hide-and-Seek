"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Hex } from "viem";
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { roomAbi } from "@/lib/generated/contracts";
import { P, KIND, readSearches, readHiderHandles, type SearchRec } from "@/lib/game";
import { readUntil, short } from "@/lib/chain";
import { encryptU8 } from "@/lib/fhe";
import { userDecrypt } from "@/lib/fhe";
import { writeAndWait } from "@/lib/wallet";
import { Avatar, Board, Countdown, Stat, useGateNow, useNow, type Mark } from "@/components/ui";
import { useOwnBox } from "./RoomView";
import { lc, ZERO, type Ctx } from "./shared";

type Clear = Record<string, bigint | boolean>;

/** Decrypts every result handle this wallet is allowed to read. One wallet signature per room per session. */
function useDecrypted(ctx: Ctx, recs: SearchRec[], wanted: (r: SearchRec) => Hex[]) {
  const { room, me } = ctx;
  const [clear, setClear] = useState<Clear>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tried = useRef(new Set<string>());
  const need = useMemo(() => recs.flatMap(wanted).filter((h) => !ZERO.test(h)).map(lc), [recs, wanted]);
  const pending = need.filter((h) => !(h in clear));

  const run = async () => {
    const todo = pending as Hex[];
    if (!me || !todo.length) return;
    setBusy(true); setErr(null);
    try {
      const res = await userDecrypt(room.address, todo);
      const norm: Clear = {};
      for (const [k, v] of Object.entries(res)) norm[lc(k)] = v;
      setClear((c) => ({ ...c, ...norm }));
    } catch (e) { setErr((e as Error).message.slice(0, 200)); } finally { setBusy(false); }
  };
  useEffect(() => {
    const fresh = pending.filter((h) => !tried.current.has(h));
    if (fresh.length && !busy) { fresh.forEach((h) => tried.current.add(h)); run(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending.join(",")]);
  const retry = () => { pending.forEach((h) => tried.current.delete(h)); run(); };
  return { clear, err, busy, pending: pending.length, retry };
}

export function SeekingView({ ctx }: { ctx: Ctx }) {
  const { room, seat, isSeeker, isHider, me, act } = ctx;
  const [recs, setRecs] = useState<SearchRec[]>([]);
  const [pickBox, setPickBox] = useState<number | null>(null);
  const [pickHider, setPickHider] = useState<number | null>(null);
  const [endOpen, setEndOpen] = useState(false);
  const [myFound, setMyFound] = useState<boolean | null>(null);
  const t = useNow();
  const gate = useGateNow();
  const moving = room.phase === P.Moving;
  const hiders = room.players.map((_, i) => i).filter((i) => i !== room.seekerSeat);
  const own = useOwnBox(ctx, [room.moveWindowId, room.attemptsUsed]);

  useEffect(() => {
    let alive = true;
    readSearches(room.address, room.round, room.attemptsUsed).then((r) => alive && setRecs(r)).catch(() => {});
    return () => { alive = false; };
  }, [room.address, room.round, room.attemptsUsed]);

  const wanted = useMemo(() => (r: SearchRec): Hex[] => {
    if (isSeeker) return r.kind === 0 ? [r.hit, ...(r.hinted ? [r.prox] : [])] : r.kind === 3 ? [] : [r.count, ...(r.hinted ? [r.prox] : [])];
    if (isHider && r.kind === 0 && r.hider === seat) return [r.hit];
    return [];
  }, [isSeeker, isHider, seat]);
  const dec = useDecrypted(ctx, recs, wanted);
  const val = (h: Hex) => dec.clear[lc(h)];

  // a hider checks whether they have been caught
  useEffect(() => {
    if (!isHider || !me || seat < 0) return;
    let alive = true;
    readUntil(() => readHiderHandles(room.address, seat), (x) => !ZERO.test(x.found), 4, 1500)
      .then(({ found }) => userDecrypt(room.address, [found]).then((r) => alive && setMyFound(Boolean(r[lc(found)] ?? r[found]))))
      .catch(() => {});
    return () => { alive = false; };
  }, [isHider, me, seat, room.address, room.attemptsUsed, room.phase]);

  const marks: Record<number, Mark> = {};
  if (isSeeker) {
    for (const r of recs) {
      if (r.kind === 0) { const v = val(r.hit); if (v === undefined) continue; if (v === true) marks[r.box] = { kind: "hit", label: `#${r.hider}` }; else if (marks[r.box]?.kind !== "hit") marks[r.box] = { kind: "miss", label: `#${r.hider}` }; }
      else if (r.kind === 1) { const v = val(r.count); if (v !== undefined && marks[r.box]?.kind !== "hit") marks[r.box] = { kind: "count", label: String(v) }; }
    }
  } else if (own.pos !== null) marks[own.pos] = { kind: "own", label: "you" };

  // seeker's own tally (only what this wallet has decrypted)
  const hitHiders = new Set(recs.filter((r) => r.kind === 0 && val(r.hit) === true).map((r) => r.hider));
  const tagged = room.cfg.mode === 1 ? recs.filter((r) => r.kind === 1).reduce((n, r) => n + Number(val(r.count) ?? 0), 0) : 0;
  const foundSoFar = hitHiders.size + tagged;

  const xrayArea = pickBox !== null && !room.xrayUsed ? { x: pickBox % room.cols, y: Math.floor(pickBox / room.cols) } : null;
  const left = room.attempts - room.attemptsUsed;
  const turnOver = gate > room.turnDeadline;

  const search = () => act.run("Search", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "search", args: [pickHider!, pickBox!] })).then(() => setPickBox(null));
  const open = () => act.run("Open box", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "openBox", args: [pickBox!] })).then(() => setPickBox(null));
  const xray = () => act.run("X-ray", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "xray", args: [pickBox! % room.cols, Math.floor(pickBox! / room.cols)] })).then(() => setPickBox(null));
  const endRound = () => act.run("End round", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "endSeeking" }));
  const move = () => act.run("Move", async () => {
    const { handle, proof } = await encryptU8(room.address, pickBox!);
    return writeAndWait({ address: room.address, abi: roomAbi, functionName: "move", args: [handle, proof] });
  }).then((r) => { if (r) { setPickBox(null); own.verify(); } });

  const canMove = moving && isHider && room.movedInWindow[seat] !== room.moveWindowId && t < room.moveDeadline;
  const mode = room.cfg.mode;

  return (
    <section className="panel">
      <div className="panel__cols">
        <div className="panel__main">
          <h2 className="panel__h">{moving ? "Move window" : isSeeker ? "Your search" : "The search"}</h2>
          <p className="muted">
            {moving ? (isHider ? "Hiders may slip to a new box now. Found hiders stay where they are." : "The seeker waits while hiders move.")
              : isSeeker ? "Pick a box, then a method. Answers are encrypted: only you can read them." : "The seeker is searching. Guesses are public; the answers are not."}
          </p>

          <Board boxes={room.boxes} cols={room.cols} selected={pickBox} marks={marks} area={isSeeker && !moving ? xrayArea : null}
            onSelect={(isSeeker && !moving && left > 0) || canMove ? setPickBox : undefined}
            caption={pickBox !== null ? `Box ${pickBox + 1} selected.` : moving && isHider ? "Pick a box to move to." : undefined} />

          {isSeeker && !moving && (
            <div className="tools">
              {mode !== 1 && (
                <div className="tools__row">
                  <span className="muted small">Hider</span>
                  <div className="hider-pick" role="radiogroup" aria-label="Which hider">
                    {hiders.map((h) => (
                      <button key={h} type="button" role="radio" aria-checked={pickHider === h} className={`hider-pick__b${pickHider === h ? " is-on" : ""}${hitHiders.has(h) ? " is-found" : ""}`} onClick={() => setPickHider(h)}>
                        <Avatar address={room.players[h]} size={32} /><span className="small tnum">#{h}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="actions">
                {mode !== 1 && <button className="btn btn--primary" disabled={pickBox === null || pickHider === null || !!act.busy || left <= 0} onClick={search}>{act.busy === "Search" ? "Searching…" : `Search${pickHider !== null ? ` #${pickHider}` : ""}${pickBox !== null ? ` in box ${pickBox + 1}` : ""}`}</button>}
                {mode !== 0 && <button className={`btn${mode === 1 ? " btn--primary" : ""}`} disabled={pickBox === null || !!act.busy || left <= 0} onClick={open}>{act.busy === "Open box" ? "Opening…" : "Open box"}</button>}
                {!room.xrayUsed && <button className="btn" disabled={pickBox === null || !!act.busy || left <= 0} onClick={xray} title="Count unfound hiders in the 2 by 2 area whose top-left is the selected box. Costs one attempt. Once per round.">X-ray 2×2</button>}
                <button className="btn btn--quiet" disabled={!!act.busy} onClick={() => setEndOpen(true)}>End round</button>
              </div>
              <p className="muted small">You have found {foundSoFar} of {hiders.length} hiders{dec.pending ? " (decrypting more results)" : ""}. Ending early skips the unused-attempt bonus.</p>
            </div>
          )}

          {canMove && (
            <div className="actions">
              <button className="btn btn--primary" disabled={pickBox === null || !!act.busy} onClick={move}>{act.busy === "Move" ? "Encrypting and moving…" : `Move${pickBox !== null ? ` to box ${pickBox + 1}` : ""}`}</button>
              <button className="btn" disabled={own.loading} onClick={own.verify}>{own.loading ? "Decrypting…" : "Show my box"}</button>
              {room.cfg.adjacentMovesOnly && <span className="muted small">Adjacent boxes only. An illegal move silently fails.</span>}
            </div>
          )}
          {moving && isHider && !canMove && <p className="notice">{room.movedInWindow[seat] === room.moveWindowId ? "You moved in this window." : "The window has closed."}</p>}
          {moving && gate >= room.moveDeadline && (
            <div className="actions"><button className="btn" disabled={!!act.busy} onClick={() => act.run("Close move window", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "closeMoveWindow" }))}>Close the move window</button></div>
          )}
          {!moving && turnOver && left > 0 && (
            <div className="actions"><button className="btn" disabled={!!act.busy} onClick={() => act.run("Skip turn", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "skipTurn" }))}>Skip idle turn</button></div>
          )}

          {isHider && (
            <div className="status">
              <p className={`status__line${myFound ? " is-bad" : ""}`}>{myFound === null ? "Checking whether you were found…" : myFound ? "You were found. Your score is frozen at what you survived." : "You are still hidden."}</p>
              <div className="actions">
                {!moving && <button className="btn btn--sm" disabled={own.loading} onClick={own.verify}>{own.loading ? "Decrypting…" : own.pos !== null ? `You are in box ${own.pos + 1}` : "Verify my box"}</button>}
                {room.cfg.proximityHints && !room.smokeUsed[seat] && (
                  <button className="btn btn--sm" disabled={!!act.busy} onClick={() => act.run("Smoke", () => writeAndWait({ address: room.address, abi: roomAbi, functionName: "useSmoke" }))} title="Hide from the next proximity hint. Once per round.">Throw smoke</button>
                )}
                {room.cfg.proximityHints && room.smokeUsed[seat] && <span className="muted small">Smoke used this round.</span>}
              </div>
            </div>
          )}
          {dec.err && (
            <p className="notice notice--bad" role="alert">Could not decrypt: {dec.err} <button className="btn btn--sm" onClick={dec.retry}>Retry</button></p>
          )}
        </div>

        <aside className="panel__side">
          <Countdown to={moving ? room.moveDeadline : room.turnDeadline} label={moving ? "Window closes" : "Seeker's turn ends"} />
          <div className="meter" aria-label={`${room.attemptsUsed} of ${room.attempts} attempts used`}>
            <div className="meter__bar" style={{ transform: `scaleX(${room.attempts ? room.attemptsUsed / room.attempts : 0})` }} />
          </div>
          <dl className="stats">
            <Stat label="Attempts">{room.attemptsUsed} of {room.attempts}</Stat>
            <Stat label="Seeker"><span className="mono">{short(room.players[room.seekerSeat])}</span></Stat>
            {room.cfg.proximityHints && <Stat label="Proximity hint">every {room.cfg.proximityEvery} attempts</Stat>}
            {room.cfg.moveEvery > 0 && <Stat label="Next move window">{room.attemptsUsed > 0 && room.attemptsUsed % room.cfg.moveEvery === 0 ? "now" : `after ${room.cfg.moveEvery - (room.attemptsUsed % room.cfg.moveEvery)} attempts`}</Stat>}
          </dl>
          <SearchLog ctx={ctx} recs={recs} val={val} />
        </aside>
      </div>
      <AlertDialog
        isOpen={endOpen} onOpenChange={setEndOpen} title="End the round now?"
        description={`You have found ${foundSoFar} of ${hiders.length} hiders and used ${room.attemptsUsed} of ${room.attempts} attempts. Hiders not found score full survival points.`}
        actionLabel="End round" actionVariant="primary" onAction={() => { setEndOpen(false); endRound(); }}
      />
    </section>
  );
}

function SearchLog({ ctx, recs, val }: { ctx: Ctx; recs: SearchRec[]; val: (h: Hex) => bigint | boolean | undefined }) {
  const { room, isSeeker, seat } = ctx;
  if (!recs.length) return <p className="muted small">No searches yet.</p>;
  return (
    <ol className="log" aria-label="Search log">
      {[...recs].reverse().map((r) => {
        let result: string | null = null;
        if (r.kind === 0 && (isSeeker || r.hider === seat)) { const v = val(r.hit); result = v === undefined ? "decrypting…" : v ? "hit" : "miss"; }
        if ((r.kind === 1 || r.kind === 2) && isSeeker) { const v = val(r.count); result = v === undefined ? "decrypting…" : `${v} hider${Number(v) === 1 ? "" : "s"}`; }
        const prox = isSeeker && r.hinted ? val(r.prox) : undefined;
        return (
          <li key={r.idx} className="log__row">
            <span className="tnum muted">{r.idx + 1}</span>
            <span>{KIND[r.kind]}{r.kind === 0 && <> <Avatar address={room.players[r.hider]} size={18} /> #{r.hider}</>}{r.kind !== 3 && <> in box {r.box + 1}</>}{r.kind === 2 && " (2×2 from)"}</span>
            {result && <span className={`log__res${result === "hit" ? " is-hit" : ""}`}>{result}</span>}
            {r.hinted && isSeeker && <span className="muted small">distance hint: {prox === undefined ? "decrypting…" : Number(prox) === 255 ? "none left" : String(prox)}</span>}
          </li>
        );
      })}
    </ol>
  );
}
