"use client";
import { type Address, type Hex, toHex } from "viem";
import { RPC_URLS, sleep } from "./chain";
import { useWallet } from "./wallet";

/* eslint-disable @typescript-eslint/no-explicit-any */
let instancePromise: Promise<any> | null = null;

/** The relayer SDK (tfhe + kms WASM) is large: load it only in the browser, only when first needed. */
export function getFhe(): Promise<any> {
  if (!instancePromise) {
    instancePromise = (async () => {
      const sdk: any = await import("@zama-fhe/relayer-sdk/web");
      await sdk.initSDK();
      return sdk.createInstance({ ...sdk.SepoliaConfig, network: RPC_URLS[0] });
    })().catch((e) => { instancePromise = null; throw e; });
  }
  return instancePromise;
}

export async function retry<T>(fn: () => Promise<T>, tries = 8, delay = 3000): Promise<T> {
  let last: unknown;
  for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { last = e; await sleep(delay); } }
  throw last;
}

/** Encrypt one uint8 for `contract`, bound to the connected wallet. */
export async function encryptU8(contract: Address, value: number) {
  const user = useWallet.getState().address;
  if (!user) throw new Error("Connect a wallet first.");
  const fhe = await getFhe();
  const enc: any = await retry(() => fhe.createEncryptedInput(contract, user).add8(value).encrypt(), 4, 2500);
  return { handle: toHex(enc.handles[0]) as Hex, proof: toHex(enc.inputProof) as Hex };
}

/**
 * User decryption. One keypair + one EIP-712 signature per (wallet, room) per browser session, so the player
 * signs once, not once per search result.
 */
interface Session { publicKey: string; privateKey: string; signature: string; start: number; days: number }
const memory = new Map<string, Session>();

async function session(user: Address, room: Address): Promise<Session> {
  const k = `hs.dec.${user}.${room}`.toLowerCase();
  const cached = memory.get(k) ?? (JSON.parse(sessionStorage.getItem(k) ?? "null") as Session | null);
  if (cached && Date.now() / 1000 < cached.start + cached.days * 86400 - 600) { memory.set(k, cached); return cached; }
  const fhe = await getFhe();
  const kp = fhe.generateKeypair();
  const start = Math.floor(Date.now() / 1000), days = 1;
  const eip = fhe.createEIP712(kp.publicKey, [room], start, days);
  const client = useWallet.getState().client!;
  const signature = await client.signTypedData({
    account: client.account!, // local signer for dev wallets, JSON-RPC account for injected ones
    domain: eip.domain,
    types: { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification },
    primaryType: "UserDecryptRequestVerification",
    message: eip.message,
  } as never);
  const s: Session = { publicKey: kp.publicKey, privateKey: kp.privateKey, signature: signature.replace("0x", ""), start, days };
  memory.set(k, s);
  sessionStorage.setItem(k, JSON.stringify(s));
  return s;
}

export async function userDecrypt(room: Address, handles: Hex[]): Promise<Record<string, bigint | boolean>> {
  const user = useWallet.getState().address;
  if (!user) throw new Error("Connect a wallet first.");
  const fhe = await getFhe();
  const s = await session(user, room);
  const pairs = handles.map((h) => ({ handle: h, contractAddress: room }));
  const res = await retry(
    () => fhe.userDecrypt(pairs, s.privateKey, s.publicKey, s.signature, [room], user, s.start, s.days),
    6, 4000,
  );
  return res as Record<string, bigint | boolean>;
}

export async function publicDecrypt(handles: Hex[]) {
  const fhe = await getFhe();
  const r: any = await retry(() => fhe.publicDecrypt(handles), 20, 6000);
  return { cleartexts: r.abiEncodedClearValues as Hex, proof: r.decryptionProof as Hex, values: r.clearValues as Record<string, bigint | boolean> };
}
export const ZERO_HANDLE = /^0x0+$/;
