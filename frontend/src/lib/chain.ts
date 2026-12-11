import { createPublicClient, defineChain, fallback, http } from "viem";

/** Public Sepolia RPCs, tried in order. Override the first with NEXT_PUBLIC_SEPOLIA_RPC. */
export const RPC_URLS = [
  process.env.NEXT_PUBLIC_SEPOLIA_RPC,
  "https://ethereum-sepolia-rpc.publicnode.com",
  "https://sepolia.drpc.org",
  "https://1rpc.io/sepolia",
].filter(Boolean) as string[];

/** Sepolia, defined here so the bundle does not pull in every chain from viem/chains. Multicall3 enables batched reads. */
export const chain = defineChain({
  id: 11155111,
  name: "Sepolia",
  nativeCurrency: { name: "Sepolia Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://ethereum-sepolia-rpc.publicnode.com"] } },
  blockExplorers: { default: { name: "Etherscan", url: "https://sepolia.etherscan.io" } },
  contracts: { multicall3: { address: "0xca11bde05977b3631167028862be2a173976ca11", blockCreated: 751532 } },
  testnet: true,
});
export const publicClient = createPublicClient({
  chain,
  transport: fallback(RPC_URLS.map((u) => http(u, { retryCount: 2, timeout: 15_000 })), { rank: false }),
  batch: { multicall: true },
});

/** Dev-only test wallets. NODE_ENV is inlined at build time, so a production build drops this code entirely, whatever env vars are set. */
export const DEV_WALLETS = process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEV_WALLETS === "1";
export const explorer = (kind: "address" | "tx", v: string) => `https://sepolia.etherscan.io/${kind}/${v}`;
export const short = (a: string, n = 4) => `${a.slice(0, 2 + n)}…${a.slice(-n)}`;
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Public RPC pools serve slightly stale nodes right after a tx. Re-read until `ok(value)`. */
export async function readUntil<T>(read: () => Promise<T>, ok: (v: T) => boolean, tries = 12, delay = 2500): Promise<T> {
  let last!: T;
  for (let i = 0; i < tries; i++) {
    last = await read();
    if (ok(last)) return last;
    await sleep(delay);
  }
  return last;
}
