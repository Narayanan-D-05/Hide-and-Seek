/** Real-Sepolia worst-case stress: 16 players (15 hiders), no stacking, all hiders pick the SAME box, plus revert-path checks. */
import { ethers, network } from "hardhat";
import * as fs from "fs";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { SEPOLIA_RPC } from "../hardhat.config";

const log = (...a: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const check = (c: boolean, m: string) => { if (!c) throw new Error("ASSERT FAILED: " + m); log("  ✔", m); };
async function retry<T>(label: string, fn: () => Promise<T>, tries = 30, delay = 8000): Promise<T> {
  let last: any;
  for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e: any) { last = e; log(`  … ${label} (${i + 1}/${tries}): ${String(e.message ?? e).slice(0, 80)}`); await sleep(delay); } }
  throw last;
}
const gasLog: Record<string, string> = {};

async function main() {
  if (network.name !== "sepolia") throw new Error("run with --network sepolia");
  const dep = JSON.parse(fs.readFileSync("deployments/sepolia.json", "utf8"));
  const W = (await ethers.getSigners()).slice(0, 16);
  const instance = await retry("createInstance", () => createInstance({ ...SepoliaConfig, network: SEPOLIA_RPC }));
  const factory = await ethers.getContractAt("HideSeekFactory", dep.factory);
  const roomIface = (await ethers.getContractFactory("HideSeekRoom")).interface;

  // fund wallets 1..15
  const need = ethers.parseEther("0.01");
  for (const w of W.slice(1)) {
    const bal = await ethers.provider.getBalance(w.address);
    if (bal < need) await (await W[0].sendTransaction({ to: w.address, value: need - bal })).wait();
  }
  log("16 wallets funded");

  const userDecrypt = async (handle: string, room: string, who: any) => {
    const kp = instance.generateKeypair(); const start = Math.floor(Date.now() / 1000);
    const eip = instance.createEIP712(kp.publicKey, [room], start, 1);
    const sig = await who.signTypedData(eip.domain, { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification }, eip.message);
    return ((await instance.userDecrypt([{ handle, contractAddress: room }], kp.privateKey, kp.publicKey, sig.replace("0x", ""), [room], who.address, start, 1)) as any)[handle];
  };
  const dec = (h: string, room: string, who: any) => retry("userDecrypt", () => userDecrypt(h, room, who));
  const enc = (room: string, who: any, b: number) => retry("encrypt", () => instance.createEncryptedInput(room, who.address).add8(b).encrypt(), 10, 5000);
  const used = async (label: string, p: Promise<any>) => { const rc = await (await p).wait(); gasLog[label] = rc!.gasUsed.toString(); log(`  gas ${label}: ${rc!.gasUsed}`); return rc; };

  // revert-path helper: eth_call, no gas. Matches the custom error name.
  async function reverts(label: string, p: Promise<any>, name: string) {
    try { await p; } catch (e: any) {
      let got = e.revert?.name ?? e.errorName;
      if (!got && e.data) { try { got = roomIface.parseError(e.data)?.name; } catch {} }
      if (!got && e.data) { try { got = factory.interface.parseError(e.data)?.name; } catch {} }
      check(got === name || (name === "*" && !!(e.data || e.message)), `revert guard: ${label} -> ${got ?? e.shortMessage}`); return;
    }
    throw new Error(`ASSERT FAILED: ${label} did not revert`);
  }
  const mkCfg = (o: any = {}) => ({
    minPlayers: 3, maxPlayers: 16, boxMultiplier: 3, attemptMode: 0, fixedAttempts: 0, ratioBps: 0, mode: 2, seekerMode: 0,
    proximityHints: true, proximityEvery: 1, allowStacking: false, moveEvery: 0, adjacentMovesOnly: false, rounds: 1,
    joinDeadline: Math.floor(Date.now() / 1000) + 3600, hideDuration: 1800, turnTimeout: 1800, moveWindow: 150, stake: 0n, ...o,
  });
  async function mk(cfg: any) {
    const tx = await factory.createRoom(cfg, { value: cfg.stake }); const rc = await tx.wait();
    const addr = rc!.logs.map((l: any) => { try { return factory.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "RoomDeployed")!.args.room as string;
    await retry("code", async () => { if ((await ethers.provider.getCode(addr)) === "0x") throw new Error("no code yet"); return 1; }, 20, 3000);
    await sleep(5000);
    return ethers.getContractAt("HideSeekRoom", addr);
  }
  // parallel joins => seat order != wallet order. Map seat -> wallet from the contract.
  const walletsBySeat = async (r: any) => { const addrs: string[] = await Promise.all(Array.from({ length: 16 }, (_, s) => r.players(s))); return addrs.map((a) => W.find((w) => w.address === a)!); };
  // public RPC pools can serve a lagging node right after a tx: re-read until the result handle exists
  const getS = (r: any, i: number) => retry("getSearch", async () => { const x = await r.getSearch(0, i); if (/^0x0+$/.test(x.hit) && /^0x0+$/.test(x.count)) throw new Error("stale read"); return x; }, 15, 3000);
  const xy = (b: number, cols: number) => [b % cols, Math.floor(b / cols)];

  // ═════════ config guard checks on the factory (eth_call, free) ═════════
  for (const [name, o] of Object.entries({ minPlayers2: { minPlayers: 2 }, maxPlayers17: { maxPlayers: 17 }, mult1: { boxMultiplier: 1 }, rounds0: { rounds: 0 }, proxNoEvery: { proximityEvery: 0 }, pastDeadline: { joinDeadline: 1 }, fixed0: { attemptMode: 1, fixedAttempts: 0 } } as Record<string, any>))
    await reverts(`createRoom BadConfig (${name})`, factory.createRoom.staticCall(mkCfg(o)), "BadConfig");
  await reverts("createRoom WrongStake", factory.createRoom.staticCall(mkCfg({ stake: 5n }), { value: 0 }), "WrongStake");

  if (!process.env.ONLY_ROOM2) {
  // ═════════ ROOM 1: 16 players, no stacking, all hide in box 7 ═════════
  const room = await mk(mkCfg()); const ra = await room.getAddress(); log("Room 1 (16 players)", ra);
  await reverts("join twice (host)", room.connect(W[0]).join.staticCall(), "AlreadyJoined");
  await reverts("join with wrong stake", room.connect(W[1]).join.staticCall({ value: 1 }), "WrongStake");
  await reverts("closeJoining too early", room.closeJoining.staticCall(), "TooEarly");
  await reverts("hide before Hiding phase", room.connect(W[1]).autoHide.staticCall([1]), "WrongPhase");
  await Promise.all(W.slice(1).map(async (w) => (await room.connect(w).join()).wait()));
  await reverts("17th join", room.connect(W[0]).join.staticCall(), "RoomFull");
  await used("closeJoining(16)", room.closeJoining());
  const B = Number(await room.boxes()), cols = Number(await room.cols()), A = Number(await room.attempts());
  check(B === 45 && cols === 7 && A === 30, `16 players: B=${B} cols=${cols} A=${A}`);
  await reverts("non-hider (seeker) hides", (async () => { const e = await enc(ra, W[0], 1); return room.connect(W[0]).hide.staticCall(e.handles[0], e.inputProof); })(), "NotHider");
  await reverts("autoHide before deadline", room.connect(W[3]).autoHide.staticCall([1]), "TooEarly");

  const hideTx = async (i: number) => { const e = await enc(ra, W[i], 7); const tx = await room.connect(W[i]).hide(e.handles[0], e.inputProof); return (await tx.wait())!.gasUsed; };
  // sequential: gas for a no-stacking hide grows with the number of earlier hiders, so parallel txs mis-estimate gas
  const hideGas: bigint[] = []; for (let k = 1; k <= 15; k++) { hideGas.push(await hideTx(k)); log(`  hider ${k} gas ${hideGas[k - 1]}`); }
  gasLog["hide (15 hiders, max)"] = hideGas.reduce((a, b) => (a > b ? a : b)).toString();
  log("  hide gas per hider", hideGas.map(String).join(","));
  check(Number(await room.phase()) === 3, "all 15 hides succeeded under real HCU limits -> Seeking");
  await reverts("double hide", (async () => { const e = await enc(ra, W[1], 1); return room.connect(W[1]).hide.staticCall(e.handles[0], e.inputProof); })(), "WrongPhase");

  const S1 = await walletsBySeat(room);
  check(S1[0].address === W[0].address, "host is seat 0 (seeker, Rotation round 0)");
  const finals = await Promise.all(Array.from({ length: 15 }, async (_, k) => Number(await dec((await room.getHiderHandles(k + 1)).pos, ra, S1[k + 1]))));
  log("final boxes:", finals.join(","));
  check(new Set(finals).size === 15 && finals.every((b) => b < B), "15 hiders asked for box 7: all final boxes DISTINCT and in range");
  check(finals.includes(7), "one hider kept box 7");

  await reverts("search by non-seeker", room.connect(W[1]).search.staticCall(2, 1), "NotSeeker");
  await reverts("search self/seeker seat", room.connect(W[0]).search.staticCall(0, 1), "BadArgument");
  await reverts("search box out of range", room.connect(W[0]).search.staticCall(1, B), "BadArgument");
  await reverts("skipTurn too early", room.skipTurn.staticCall(), "TooEarly");
  await reverts("closeMoveWindow wrong phase", room.closeMoveWindow.staticCall(), "WrongPhase");

  await used("search + proximity hint (H=15)", room.connect(W[0]).search(1, finals[0]));
  let r = await getS(room, 0);
  check((await dec(r.hit, ra, W[0])) === true, "search hit decrypted by seeker");
  const md = (a: number, b: number) => { const [ax, ay] = xy(a, cols), [bx, by] = xy(b, cols); return Math.abs(ax - bx) + Math.abs(ay - by); };
  const hint = Number(await dec(r.prox, ra, W[0]));
  check(hint === Math.min(...finals.slice(1).map((f) => md(finals[0], f))), `proximity hint over 14 unfound hiders = ${hint}`);
  await used("openBox (H=15)", room.connect(W[0]).openBox(finals[1]));
  r = await getS(room, 1);
  check(Number(await dec(r.count, ra, W[0])) === 1, "openBox count = 1");
  await used("xray (H=15)", room.connect(W[0]).xray(0, 0));
  r = await getS(room, 2);
  const [fx, fy] = [0, 0];
  const expX = finals.slice(1).filter((f) => { const [x, y] = xy(f, cols); return x >= fx && x <= fx + 1 && y >= fy && y <= fy + 1; }).length;
  check(Number(await dec(r.count, ra, W[0])) === expX, `xray count = ${expX}`);
  await used("endSeeking (45 publicly-decryptable handles)", room.connect(W[0]).endSeeking());
  const handles = await room.revealHandles();
  check(handles.length === 45, "reveal has 45 handles, all distinct: " + (new Set([...handles]).size === 45));
  const pd = await retry("publicDecrypt(45)", () => instance.publicDecrypt([...handles]));
  await used("submitReveal (15 hiders)", room.submitReveal(pd.abiEncodedClearValues, pd.decryptionProof));
  for (let k = 0; k < 15; k++) { const x = await room.results(k + 1); if (Number(x.pos) !== finals[k]) throw new Error("ASSERT FAILED: reveal pos mismatch seat " + (k + 1)); }
  check(true, "revealed positions == each hider's own decrypt (15/15)");
  check((await room.results(1)).found === true, "seat 1 (targeted hit) revealed as found");
  check((await room.results(2)).found === false, "seat 2 (openBox in Hybrid = info only) not tagged");
  check(Number(await room.phase()) === 7, "Room 1 Finished");

  }

  // ═════════ ROOM 2: move + no-stacking + adjacent at 16 players ═════════
  const r2 = await mk(mkCfg({ moveEvery: 1, adjacentMovesOnly: true, mode: 0, proximityHints: false }));
  const a2 = await r2.getAddress(); log("Room 2 (move @16)", a2);
  await Promise.all(W.slice(1).map(async (w) => (await r2.connect(w).join()).wait()));
  await (await r2.closeJoining()).wait();
  const hide2 = async (i: number) => { const e = await enc(a2, W[i], (i * 3) % 45); return (await (await r2.connect(W[i]).hide(e.handles[0], e.inputProof)).wait())!.gasUsed; };
  for (let k = 1; k <= 15; k++) await hide2(k);
  await (await r2.connect(W[0]).search(1, 44)).wait(); await sleep(4000); // miss -> move window opens (moveEvery 1)
  check(Number(await r2.phase()) === 4, "move window open (16 players)");
  const S2 = await walletsBySeat(r2);
  const p2 = Number(await dec((await r2.getHiderHandles(2)).pos, a2, S2[2]));
  const [px, py] = xy(p2, 7);
  const occupied = new Set(await Promise.all(Array.from({ length: 15 }, async (_, k) => Number(await dec((await r2.getHiderHandles(k + 1)).pos, a2, S2[k + 1])))));
  const target = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [px + dx, py + dy]).filter(([x, y]) => x >= 0 && x < 7 && y >= 0 && y * 7 + x < 45).map(([x, y]) => y * 7 + x).find((b) => !occupied.has(b))!;
  if (target === undefined) throw new Error("setup: no free neighbour box");
  const occTarget = [...occupied].find((b) => b !== p2)!;
  const e = await enc(a2, S2[2], target);
  await used("move (no-stacking+adjacent, H=15)", r2.connect(S2[2]).move(e.handles[0], e.inputProof));
  check(Number(await dec((await r2.getHiderHandles(2)).pos, a2, S2[2])) === target, `legal adjacent move ${p2} -> ${target}`);
  const before3 = Number(await dec((await r2.getHiderHandles(3)).pos, a2, S2[3]));
  const e3 = await enc(a2, S2[3], occTarget === before3 ? (before3 + 20) % 45 : occTarget);
  await (await r2.connect(S2[3]).move(e3.handles[0], e3.inputProof)).wait();
  check(Number(await dec((await r2.getHiderHandles(3)).pos, a2, S2[3])) === before3, "illegal move (occupied / non-adjacent) leaves hider in place");
  await reverts("move twice in one window", (async () => { const x = await enc(a2, S2[2], target); return r2.connect(S2[2]).move.staticCall(x.handles[0], x.inputProof); })(), "AlreadyDone");
  await reverts("closeMoveWindow too early", r2.closeMoveWindow.staticCall(), "TooEarly");

  console.log("\nGAS SUMMARY (real Sepolia, 16 players):", JSON.stringify(gasLog, null, 2));
  log("LIMITS RUN COMPLETE — all assertions passed on Sepolia");
}
main().catch((e) => { console.error(e); process.exit(1); });
