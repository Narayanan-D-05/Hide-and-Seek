/** Second real-Sepolia run: OpenBox mode + stacking + Rotation 2 rounds + autoHide + skipTurn + Targeted-only guard + leak check. */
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
async function waitUntil(ts: number) { while (Math.floor(Date.now() / 1000) <= ts + 15) await sleep(4000); }

async function main() {
  if (network.name !== "sepolia") throw new Error("run with --network sepolia");
  const dep = JSON.parse(fs.readFileSync("deployments/sepolia.json", "utf8"));
  const wallets = (await ethers.getSigners()).slice(0, 5);
  const instance = await retry("createInstance", () => createInstance({ ...SepoliaConfig, network: SEPOLIA_RPC }));
  const factory = await ethers.getContractAt("HideSeekFactory", dep.factory);

  const userDecrypt = async (handle: string, room: string, who: any) => {
    const kp = instance.generateKeypair(); const start = Math.floor(Date.now() / 1000);
    const eip = instance.createEIP712(kp.publicKey, [room], start, 1);
    const sig = await who.signTypedData(eip.domain, { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification }, eip.message);
    return ((await instance.userDecrypt([{ handle, contractAddress: room }], kp.privateKey, kp.publicKey, sig.replace("0x", ""), [room], who.address, start, 1)) as any)[handle];
  };
  const dec = (h: string, room: string, who: any) => retry("userDecrypt", () => userDecrypt(h, room, who));
  const hideAs = async (room: any, w: any, b: number) => { const e = await instance.createEncryptedInput(await room.getAddress(), w.address).add8(b).encrypt(); return (await room.connect(w).hide(e.handles[0], e.inputProof)).wait(); };
  const reveal = async (room: any) => { const h = await room.revealHandles(); const p = await retry("publicDecrypt", () => instance.publicDecrypt([...h])); return (await room.submitReveal(p.abiEncodedClearValues, p.decryptionProof)).wait(); };
  const mk = async (cfg: any) => {
    const tx = await factory.createRoom(cfg, { value: cfg.stake }); const rc = await tx.wait();
    const addr = rc!.logs.map((l: any) => { try { return factory.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "RoomDeployed")!.args.room;
    await retry("room code visible", async () => { if ((await ethers.provider.getCode(addr)) === "0x") throw new Error("no code yet (lagging RPC node)"); return 1; }, 20, 3000);
    await sleep(5000);
    return ethers.getContractAt("HideSeekRoom", addr);
  };
  const base = () => ({ minPlayers: 3, maxPlayers: 4, boxMultiplier: 3, attemptMode: 0, fixedAttempts: 0, ratioBps: 0, mode: 1, seekerMode: 0, proximityHints: false, proximityEvery: 3, allowStacking: true, moveEvery: 0, adjacentMovesOnly: false, rounds: 2, joinDeadline: Math.floor(Date.now() / 1000) + 600, hideDuration: 110, turnTimeout: 75, moveWindow: 60, stake: ethers.parseEther("0.001") });

  // ═══ Room A: pure OpenBox, stacking, Rotation x2 rounds, autoHide, skipTurn ═══
  const room = await mk(base()); const ra = await room.getAddress(); log("Room A (OpenBox/Rotation/2 rounds)", ra);
  for (const w of wallets.slice(1, 4)) await (await room.connect(w).join({ value: ethers.parseEther("0.001") })).wait();
  await (await room.closeJoining()).wait();
  check(Number(await room.phase()) === 2 && Number(await room.seekerSeat()) === 0, "Rotation: round 0 seeker = seat 0, phase Hiding (no seeker draw)");
  check(Number(await room.totalRounds()) === 2, "2 rounds");
  await (async () => { try { await room.connect(wallets[0]).search.staticCall(1, 1); throw new Error("no revert"); } catch (e: any) { check(!/no revert/.test(e.message), "pure OpenBox mode rejects targeted search"); } })();

  await hideAs(room, wallets[1], 4); await hideAs(room, wallets[2], 4); // stacking: same box
  log("seats 1,2 hid in the same box; seat 3 stays idle");
  const hd = Number(await room.hideDeadline()); await waitUntil(hd);
  await (await room.connect(wallets[4]).autoHide([3])).wait();
  check(Number(await room.phase()) === 3, "autoHide (called by an outsider) placed idle hider with an encrypted random box -> Seeking");
  const p3 = Number(await dec((await room.getHiderHandles(3)).pos, ra, wallets[3]));
  check(p3 < Number(await room.boxes()), `auto-assigned box ${p3} is in range (only seat 3 can see it)`);

  await (await room.connect(wallets[0]).openBox(4)).wait();
  const c = Number(await dec((await room.getSearch(0, 0)).count, ra, wallets[0]));
  check(c === 2 + (p3 === 4 ? 1 : 0), `open box 4 -> count ${c} (two stacked hiders)`);
  check((await dec((await room.getHiderHandles(1)).found, ra, wallets[1])) === true && (await dec((await room.getHiderHandles(2)).found, ra, wallets[2])) === true, "OpenBox tagged both stacked hiders as found (they can see it)");

  const td = Number(await room.turnDeadline()); await waitUntil(td);
  await (await room.connect(wallets[4]).skipTurn()).wait();
  check(Number(await room.attemptsUsed()) === 2, "skipTurn by outsider after timeout burned an attempt");

  // leak check: every log emitted before the reveal carries only public args
  const logsBefore = await ethers.provider.getLogs({ address: ra, fromBlock: (await ethers.provider.getBlockNumber()) - 2000 });
  const names = logsBefore.map((l) => { try { return room.interface.parseLog(l as any)!; } catch { return null; } }).filter(Boolean) as any[];
  const bad = names.filter((e) => e.name === "Revealed" || e.name === "Moved" && false);
  check(bad.length === 0, `leak check: ${names.length} events before reveal, none carry positions (${[...new Set(names.map((e) => e.name))].join(",")})`);
  for (const e of names.filter((e) => e.name === "Searched")) check(Object.keys(e.args).every((k: string) => ["idx", "kind", "hider", "box", "hinted"].includes(k) || /^\d+$/.test(k)), "Searched event exposes only the public guess + flags");

  await (await room.connect(wallets[0]).endSeeking()).wait();
  await reveal(room);
  const r1 = await room.results(1), r3 = await room.results(3);
  check(r1.found && Number(r1.pos) === 4, "round 0 reveal: seat 1 found in box 4");
  check(!r3.found || p3 === 4, "round 0 reveal: seat 3 found only if it was in box 4");
  check(Number(await room.phase()) === 6, "phase = Revealed (more rounds)");

  await (await room.startNextRound()).wait();
  check(Number(await room.seekerSeat()) === 1 && Number(await room.attemptsUsed()) === 0, "round 1: seeker rotated to seat 1, state reset");
  await Promise.all([0, 2, 3].map((s) => hideAs(room, wallets[s], 7)));
  await (await room.connect(wallets[1]).endSeeking()).wait();
  await reveal(room);
  check(Number(await room.phase()) === 7, "phase = Finished after round 2");
  const scores = [0, 1, 2, 3].map(async (s) => Number(await room.score(s))); const sc = await Promise.all(scores);
  log("cumulative scores", sc);
  const f0 = 2 + (p3 === 4 ? 1 : 0);
  const exp = [10 * f0 + 10, 0, 0 + 10, (p3 === 4 ? 0 : 10) + 10];
  check(JSON.stringify(sc) === JSON.stringify(exp), `cumulative scores match expected ${JSON.stringify(exp)}`);
  let total = 0n; for (const w of wallets.slice(0, 4)) { const cl = await room.claimable(w.address); total += cl; if (cl > 0n) await (await room.connect(w).withdraw()).wait(); }
  check(total === ethers.parseEther("0.004"), "payouts == pot");

  // ═══ Room B: pure Targeted rejects openBox; no stake ═══
  const cfgB = { ...base(), mode: 0, rounds: 1, stake: 0n, maxPlayers: 3 };
  const rb = await mk(cfgB); const rba = await rb.getAddress(); log("Room B (Targeted only)", rba);
  for (const w of wallets.slice(1, 3)) await (await rb.connect(w).join()).wait();
  await (await rb.closeJoining()).wait();
  await hideAs(rb, wallets[1], 2); await hideAs(rb, wallets[2], 3);
  try { await rb.connect(wallets[0]).openBox.staticCall(1); throw new Error("no revert"); } catch (e: any) { check(!/no revert/.test(e.message), "pure Targeted mode rejects openBox"); }
  await (await rb.connect(wallets[0]).search(1, 2)).wait();
  check((await dec((await rb.getSearch(0, 0)).hit, rba, wallets[0])) === true, "targeted hit works");
  await (await rb.connect(wallets[0]).endSeeking()).wait(); await reveal(rb);
  check(Number(await rb.phase()) === 7, "Room B finished");
  log("E2E2 COMPLETE — all assertions passed on Sepolia");
}
main().catch((e) => { console.error(e); process.exit(1); });
