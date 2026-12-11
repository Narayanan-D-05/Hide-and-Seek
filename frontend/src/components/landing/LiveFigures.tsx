"use client";
import { useEffect, useState } from "react";
import { publicClient, explorer, short } from "@/lib/chain";
import { factoryAbi, FACTORY_ADDRESS } from "@/lib/generated/contracts";

/** Real numbers only: the room count is read from the deployed factory. */
export function LiveFigures() {
  const [rooms, setRooms] = useState<bigint | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let alive = true;
    publicClient.readContract({ address: FACTORY_ADDRESS, abi: factoryAbi, functionName: "roomCount" })
      .then((n) => alive && setRooms(n as bigint)).catch(() => alive && setErr(true));
    return () => { alive = false; };
  }, []);
  return (
    <div className="figures">
      <div className="figures__cell">
        <p className="figure figures__n tnum">{rooms === null ? (err ? "n/a" : "…") : rooms.toString()}</p>
        <p className="muted">Rooms created on the factory</p>
      </div>
      <div className="figures__cell">
        <p className="figure figures__n tnum">3 to 16</p>
        <p className="muted">Players per room</p>
      </div>
      <div className="figures__cell">
        <p className="figure figures__n tnum">6 to 64</p>
        <p className="muted">Boxes on the board</p>
      </div>
      <p className="small muted figures__src">
        Read live from <a className="mono" href={explorer("address", FACTORY_ADDRESS)} target="_blank" rel="noreferrer">{short(FACTORY_ADDRESS, 5)}</a> on Sepolia.
      </p>
    </div>
  );
}
