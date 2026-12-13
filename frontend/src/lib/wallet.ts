"use client";
import { create } from "zustand";
import { createWalletClient, custom, http, type Account, type Address, type WalletClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { chain, DEV_WALLETS, RPC_URLS, publicClient } from "./chain";

type Eip1193 = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
declare global { interface Window { ethereum?: Eip1193 } }

interface WalletState {
  address?: Address;
  client?: WalletClient;
  kind?: "injected" | "dev";
  error?: string;
  connectInjected: () => Promise<void>;
  connectDev: (privateKey: string) => void;
  disconnect: () => void;
}

const KEY = "hs.wallet";

export const useWallet = create<WalletState>((set) => ({
  async connectInjected() {
    try {
      const eth = window.ethereum;
      if (!eth) throw new Error("No wallet found. Install MetaMask or another EIP-1193 wallet.");
      const [addr] = (await eth.request({ method: "eth_requestAccounts" })) as Address[];
      try {
        await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${chain.id.toString(16)}` }] });
      } catch (e: unknown) {
        if ((e as { code?: number }).code !== 4902) throw e;
        await eth.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: `0x${chain.id.toString(16)}`, chainName: "Sepolia", nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 }, rpcUrls: [RPC_URLS[0]], blockExplorerUrls: ["https://sepolia.etherscan.io"] }],
        });
      }
      const client = createWalletClient({ account: addr, chain, transport: custom(eth) });
      localStorage.setItem(KEY, "injected");
      followWallet();
      set({ address: addr, client, kind: "injected", error: undefined });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  connectDev(pk) {
    // dev only: the whole body is removed from production builds
    if (process.env.NODE_ENV === "production" || !DEV_WALLETS) return set({ error: "Dev wallets are disabled in this build." });
    try {
      const account: Account = privateKeyToAccount((pk.startsWith("0x") ? pk : `0x${pk}`) as `0x${string}`);
      const client = createWalletClient({ account, chain, transport: http(RPC_URLS[0]) });
      sessionStorage.setItem("hs.devkey", pk);
      set({ address: account.address, client, kind: "dev", error: undefined });
    } catch (e) {
      set({ error: (e as Error).message });
    }
  },
  disconnect() {
    localStorage.removeItem(KEY);
    if (process.env.NODE_ENV !== "production") sessionStorage.removeItem("hs.devkey");
    set({ address: undefined, client: undefined, kind: undefined });
  },
}));

let listening = false;
/** Follow the wallet when the user switches account or network in MetaMask, instead of acting as the old account. */
function followWallet() {
  const eth = window.ethereum as (Eip1193 & { on?: (e: string, f: (...a: never[]) => void) => void }) | undefined;
  if (listening || !eth?.on) return;
  listening = true;
  eth.on("accountsChanged", ((accounts: Address[]) => {
    const s = useWallet.getState();
    if (s.kind !== "injected") return;
    if (!accounts.length) return s.disconnect();
    s.connectInjected();
  }) as never);
  eth.on("chainChanged", (() => { const s = useWallet.getState(); if (s.kind === "injected") s.connectInjected(); }) as never);
}

/** Restore a previous session on page load. */
export function restoreWallet() {
  const s = useWallet.getState();
  if (s.address) return;
  const dev = process.env.NODE_ENV !== "production" && DEV_WALLETS ? sessionStorage.getItem("hs.devkey") : null;
  if (dev) return s.connectDev(dev);
  if (localStorage.getItem(KEY) === "injected" && window.ethereum) {
    (window.ethereum.request({ method: "eth_accounts" }) as Promise<Address[]>).then((a) => a[0] && s.connectInjected());
  }
}

/** Send a contract write and wait for the receipt. Pads the gas estimate: FHE paths vary with ciphertext state. */
export async function writeAndWait(req: { address: Address; abi: readonly unknown[]; functionName: string; args?: readonly unknown[]; value?: bigint; extraGas?: bigint }) {
  const { client, address: account } = useWallet.getState();
  if (!client || !account) throw new Error("Connect a wallet first.");
  const { extraGas = 0n, ...call } = req;
  const base = { ...call, account, chain } as never;
  const est = await publicClient.estimateContractGas(base);
  // send with the client's own account (a local signer for dev wallets, a JSON-RPC account for injected ones)
  const hash = await client.writeContract({ ...(base as object), account: client.account, gas: (est * 13n) / 10n + extraGas } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`Transaction reverted (${hash})`);
  // let the RPC pool catch up before the caller re-reads state
  await new Promise((r) => setTimeout(r, 2500));
  return { hash, receipt };
}
