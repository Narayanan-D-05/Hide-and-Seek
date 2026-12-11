"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { formatEther } from "viem";
import { listRooms, PHASES, P, now } from "@/lib/game";
import { short } from "@/lib/chain";
import { Avatar } from "@/components/ui";

type Row = Awaited<ReturnType<typeof listRooms>>["rooms"][number];

export default function Play() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [total, setTotal] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<"open" | "all">("open");
  useEffect(() => {
    let alive = true;
    const load = () => listRooms(30).then((r) => { if (alive) { setRows(r.rooms); setTotal(r.total); setErr(null); } }).catch((e) => alive && setErr(e.message));
    load();
    const t = setInterval(() => !document.hidden && load(), 10000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  const shown = (rows ?? []).filter((r) => tab === "all" || (r.phase === P.Joining && r.joinDeadline > now() && r.players < r.max));
  return (
    <div className="container page">
      <header className="page__head">
        <h1 className="page__title">Rooms</h1>
        <p className="muted">{total} created on the factory. Open rooms are still taking players.</p>
        <div className="tabs" role="tablist" aria-label="Filter rooms">
          {(["open", "all"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={`tab${tab === t ? " is-on" : ""}`} onClick={() => setTab(t)}>{t === "open" ? "Open" : "All recent"}</button>
          ))}
          <Link className="btn btn--primary btn--sm tabs__end" href="/create">Create a room</Link>
        </div>
      </header>
      {err && <p className="notice notice--bad" role="alert">Could not read the factory: {err}</p>}
      {!rows && !err && <p className="muted">Reading rooms from Sepolia…</p>}
      {rows && shown.length === 0 && (
        <div className="empty">
          <h3>{tab === "open" ? "No open rooms" : "No rooms yet"}</h3>
          <p className="muted">Create one and share the link. Players join with a wallet and the room’s stake.</p>
          <Link className="btn btn--primary" href="/create">Create a room</Link>
        </div>
      )}
      {shown.length > 0 && (
        <ul className="rooms">
          {shown.map((r) => (
            <li key={r.address}>
              <Link href={`/room/${r.address}`} className="room-row">
                <Avatar address={r.host} size={36} />
                <span className="mono">{short(r.address, 5)}</span>
                <span className="room-row__phase">{PHASES[r.phase]}</span>
                <span className="tnum">{r.players}/{r.max} players</span>
                <span className="tnum muted">{r.stake > 0n ? `${formatEther(r.stake)} ETH stake` : "No stake"}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
