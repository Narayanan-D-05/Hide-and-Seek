"use client";
// Dev only. WalletButton imports this behind `process.env.NODE_ENV !== "production"`, so `next build` never bundles it.
import { useEffect, useState } from "react";
import { short } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";

export default function DevWallets() {
  const { connectDev } = useWallet();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState("");
  const [test, setTest] = useState<{ i: number; address: string }[]>([]);
  useEffect(() => {
    fetch("/api/dev-wallets").then((r) => (r.ok ? r.json() : [])).then(setTest).catch(() => {});
  }, []);
  const useTest = async (i: number) => { const r = await fetch(`/api/dev-wallets?i=${i}`); if (r.ok) connectDev((await r.json()).key); };
  return (
    <>
      <button className="btn btn--sm btn--quiet" onClick={() => setOpen(!open)} aria-expanded={open}>Dev key</button>
      {open && (
        <form className="wallet__pop" onSubmit={(e) => { e.preventDefault(); connectDev(key); setKey(""); setOpen(false); }}>
          <label className="field"><span>Test wallet private key (this browser tab only)</span>
            <input className="input mono" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          </label>
          <button className="btn btn--sm btn--primary" type="submit">Use key</button>
          {test.length > 0 && (
            <div className="wallet__test">
              <span className="muted small">Test wallets from DEV_KEYS_FILE</span>
              {test.map((t) => <button key={t.i} type="button" className="btn btn--sm btn--quiet" onClick={() => useTest(t.i)}>Test wallet {t.i} <span className="mono small">{short(t.address)}</span></button>)}
            </div>
          )}
        </form>
      )}
    </>
  );
}
