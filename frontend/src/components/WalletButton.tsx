"use client";
import dynamic from "next/dynamic";
import { short } from "@/lib/chain";
import { useWallet } from "@/lib/wallet";

// A static `NODE_ENV` check lets the bundler drop this import (and the whole component) from production builds.
const DevWallets = process.env.NODE_ENV !== "production" ? dynamic(() => import("./DevWallets"), { ssr: false }) : null;

export function WalletButton() {
  const { address, kind, error, connectInjected, disconnect } = useWallet();

  if (address) {
    return (
      <button className="btn btn--sm btn--quiet" onClick={disconnect} title="Disconnect" aria-label={`Connected as ${address}. Disconnect`}>
        <span className="mono">{short(address)}</span>
        {kind === "dev" && <span className="muted small">dev</span>}
      </button>
    );
  }
  return (
    <div className="wallet">
      <button className="btn btn--sm btn--primary" onClick={connectInjected}>Connect wallet</button>
      {DevWallets && <DevWallets />}
      {error && <p className="wallet__err small" role="alert">{error}</p>}
    </div>
  );
}
