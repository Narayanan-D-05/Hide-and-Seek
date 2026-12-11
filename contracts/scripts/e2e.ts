/**
 * Real Sepolia end-to-end run: 5 wallets, real Zama relayer + KMS, no mocks.
 * Covers: random seeker (public decrypt), encrypted hide w/ no-stacking collision, ACL denials,
 * targeted/open-box/x-ray/proximity/smoke, move windows (adjacent / illegal / frozen), reveal via KMS proof,
 * scoring, and payout withdrawal.
 *   npx hardhat run --network sepolia scripts/e2e.ts | tee evidence/e2e-5players-hybrid-nostacking.txt
 */
import { ethers, network } from "hardhat";
import * as fs from "fs";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";
import { SEPOLIA_RPC } from "../hardhat.config";

const log = (...a: unknown[]) => console.log(`[${new Date().toISOString().slice(11, 19)}]`, ...a);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const check = (cond: boolean, msg: string) => { if (!cond) throw new Error("ASSERT FAILED: " + msg); log("  ✔", msg); };

async function retry<T>(label: string, fn: () => Promise<T>, tries = 30, delay = 8000): Promise<T> {
  let last: any;
  for (let i = 0; i < tries; i++) {
    try { return await fn(); } catch (e: any) { last = e; log(`  … ${label} not ready (${i + 1}/${tries}): ${String(e.message ?? e).slice(0, 90)}`); await sleep(delay); }
  }
  throw last;
}

async function main() {
  if (network.name !== "sepolia") throw new Error("run with --network sepolia");
  const dep = JSON.parse(fs.readFileSync("deployments/sepolia.json", "utf8"));
  const wallets = (await ethers.getSigners()).slice(0, 5);
  const [w0] = wallets;
  log("factory", dep.factory, "wallets", wallets.map((w) => w.address));
  const instance = await retry("createInstance", () => createInstance({ ...SepoliaConfig, network: SEPOLIA_RPC }));

  // ── fund wallets ────────────────────────────────────────────────
  const need = ethers.parseEther("0.03");
  for (const w of wallets.slice(1)) {
    const bal = await ethers.provider.getBalance(w.address);
    if (bal < need) { log("funding", w.address); await (await w0.sendTransaction({ to: w.address, value: need - bal })).wait(); }
  }

  // ── helpers bound to instance ───────────────────────────────────
  async function userDecrypt(handle: string, room: string, who: any): Promise<bigint | boolean> {
    const kp = instance.generateKeypair();
    const start = Math.floor(Date.now() / 1000);
    const eip = instance.createEIP712(kp.publicKey, [room], start, 1);
    const sig = await who.signTypedData(eip.domain, { UserDecryptRequestVerification: eip.types.UserDecryptRequestVerification }, eip.message);
    const res = await instance.userDecrypt([{ handle, contractAddress: room }], kp.privateKey, kp.publicKey, sig.replace("0x", ""), [room], who.address, start, 1);
    return (res as any)[handle];
  }
  const dec = (h: string, room: string, who: any) => retry("userDecrypt", () => userDecrypt(h, room, who));
  async function mustFailDecrypt(h: string, room: string, who: any, what: string) {
    try { await userDecrypt(h, room, who); } catch { check(true, `ACL: ${what} cannot decrypt`); return; }
    throw new Error("ACL VIOLATION: " + what + " decrypted a private value");
  }
  async function enc(room: string, who: any, v: number) {
    return instance.createEncryptedInput(room, who.address).add8(v).encrypt();
  }

  // ── create room ─────────────────────────────────────────────────
  const factory = await ethers.getContractAt("HideSeekFactory", dep.factory);
  const stake = ethers.parseEther("0.001");
  const now = Math.floor(Date.now() / 1000);
  const cfg = {
    minPlayers: 3, maxPlayers: 5, boxMultiplier: 3, attemptMode: 0, fixedAttempts: 0, ratioBps: 0,
    mode: 2 /*Hybrid*/, seekerMode: 1 /*Random*/, proximityHints: true, proximityEvery: 3,
    allowStacking: false, moveEvery: 3, adjacentMovesOnly: true, rounds: 1,
    joinDeadline: now + 600, hideDuration: 600, turnTimeout: 600, moveWindow: 90, stake,
  };
  let tx = await factory.createRoom(cfg, { value: stake });
  let rc = await tx.wait();
  const roomAddr = rc!.logs.map((l: any) => { try { return factory.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "RoomDeployed")!.args.room as string;
  log("room", roomAddr, "tx", tx.hash);
  await retry("room code visible", async () => { if ((await ethers.provider.getCode(roomAddr)) === "0x") throw new Error("no code yet (lagging RPC node)"); return 1; }, 20, 3000);
  await sleep(5000);
  const room = await ethers.getContractAt("HideSeekRoom", roomAddr);
  for (const w of wallets.slice(1)) await (await room.connect(w).join({ value: stake })).wait();
  await (await room.closeJoining()).wait();
  const B = Number(await room.boxes()), cols = Number(await room.cols()), A = Number(await room.attempts());
  log(`joined 5 players -> boxes=${B} cols=${cols} attempts=${A}`);
  check(B === 12 && cols === 4 && A === 8, "PRD example H=4: B=12, A=8");

  // ── seeker selection via real public decryption ─────────────────
  await (await room.requestSeeker()).wait();
  // public RPC pools can serve a lagging node right after the tx: wait until the handle is non-zero
  const sh = await retry("seekerHandle", async () => { const h = await room.seekerHandle(); if (/^0x0+$/.test(h)) throw new Error("zero handle (stale RPC read)"); return h; });
  const pd = await retry("publicDecrypt(seeker)", () => instance.publicDecrypt([sh]));
  await (await room.submitSeeker(pd.abiEncodedClearValues, pd.decryptionProof)).wait();
  const seekerSeat = Number(await room.seekerSeat());
  check(seekerSeat === Number((pd.clearValues as any)[sh]), `seeker chosen by FHE randomness: seat ${seekerSeat}`);
  const seeker = wallets[seekerSeat];
  const hiders = [0, 1, 2, 3, 4].filter((s) => s !== seekerSeat); // 4 hider seats

  // ── hiding (encrypted; two hiders deliberately request the same box) ──
  const wishes = [5, 5, 9, 0];
  for (let i = 0; i < 4; i++) {
    const w = wallets[hiders[i]];
    const e = await enc(roomAddr, w, wishes[i]);
    await (await room.connect(w).hide(e.handles[0], e.inputProof)).wait();
    log(`  hider seat ${hiders[i]} submitted encrypted box`);
  }
  check(Number(await room.phase()) === 3, "phase = Seeking after all hiders hid");

  const truth: Record<number, number> = {};
  for (const s of hiders) {
    const { pos } = await room.getHiderHandles(s);
    truth[s] = Number(await dec(pos, roomAddr, wallets[s]));
  }
  log("hiders' final boxes (own decrypt):", truth);
  const finals = Object.values(truth);
  check(new Set(finals).size === 4 && finals.every((b) => b < B), "no-stacking: all final boxes distinct & in range");
  check(truth[hiders[0]] === 5, "first hider kept requested box 5; second was displaced obliviously");

  // ── ACL: seeker / other hider / outsider cannot read positions ─
  const h0pos = (await room.getHiderHandles(hiders[0])).pos;
  await mustFailDecrypt(h0pos, roomAddr, seeker, "seeker (position)");
  await mustFailDecrypt(h0pos, roomAddr, wallets[hiders[1]], "another hider (position)");

  const [hA, hB, hC, hD] = hiders;
  const wrongBox = (b: number) => (b + 2) % B;
  const xy = (b: number) => [b % cols, Math.floor(b / cols)];
  const nbrs = (b: number) => { const [x, y] = xy(b); const out: number[] = []; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = x + dx, ny = y + dy; const nb = ny * cols + nx; if (nx >= 0 && nx < cols && ny >= 0 && nb < B && ny >= 0) out.push(nb); } return out; };

  // smoke from hider D before the first proximity hint
  await (await room.connect(wallets[hD]).useSmoke()).wait();
  log("hider D used smoke");

  // attempt 0: targeted miss
  const miss = [...Array(B).keys()].find((b) => b !== truth[hA])!;
  await (await room.connect(seeker).search(hA, miss)).wait();
  let r = await room.getSearch(0, 0);
  check((await dec(r.hit, roomAddr, seeker)) === false, `attempt 0: targeted miss (hider ${hA} not in ${miss}) — private`);
  await mustFailDecrypt(r.hit, roomAddr, wallets[hC], "uninvolved hider (search result)");

  // attempt 1: open box (Hybrid = info only)
  await (await room.connect(seeker).openBox(truth[hB])).wait();
  r = await room.getSearch(0, 1);
  const cnt = Number(await dec(r.count, roomAddr, seeker));
  check(cnt === finals.filter((b) => b === truth[hB]).length, `attempt 1: open box ${truth[hB]} count = ${cnt}`);
  check((await dec((await room.getHiderHandles(hB)).found, roomAddr, wallets[hB])) === false, "open box (hybrid) does not tag the hider");

  // attempt 2: targeted hit + proximity hint (3rd attempt) -> move window opens
  await (await room.connect(seeker).search(hB, truth[hB])).wait();
  r = await room.getSearch(0, 2);
  check((await dec(r.hit, roomAddr, seeker)) === true, `attempt 2: targeted HIT hider ${hB} in ${truth[hB]}`);
  check(r.hinted === true, "attempt 2 carries a proximity hint");
  // expected hint: min manhattan from box to unfound, non-smoked hiders (A, C; D smoked, B found)
  const md = (a: number, b: number) => { const [ax, ay] = xy(a), [bx, by] = xy(b); return Math.abs(ax - bx) + Math.abs(ay - by); };
  const expHint = Math.min(md(truth[hB], truth[hA]), md(truth[hB], truth[hC]));
  const gotHint = Number(await dec(r.prox, roomAddr, seeker));
  check(gotHint === expHint, `proximity hint = ${gotHint} (expected ${expHint}, smoked hider excluded)`);
  check(Number(await room.phase()) === 4, "move window opened automatically");

  // move window: A moves adjacent (legal), C tries an illegal far jump, B (found) is frozen
  const aTarget = nbrs(truth[hA]).find((b) => !finals.includes(b))!;
  const cFar = [...Array(B).keys()].find((b) => md(b, truth[hC]) > 2 && !finals.includes(b))!;
  const bTry = [...Array(B).keys()].find((b) => !finals.includes(b) && b !== aTarget)!;
  const doMove = async (s: number, b: number) => { const e = await enc(roomAddr, wallets[s], b); return (await room.connect(wallets[s]).move(e.handles[0], e.inputProof)).wait(); };
  await Promise.all([doMove(hA, aTarget), doMove(hC, cFar), doMove(hB, bTry)]);
  const posNow = async (s: number) => Number(await dec((await room.getHiderHandles(s)).pos, roomAddr, wallets[s]));
  check((await posNow(hA)) === aTarget, `hider A moved adjacent ${truth[hA]} -> ${aTarget}`);
  check((await posNow(hC)) === truth[hC], "hider C's illegal far move silently failed");
  check((await posNow(hB)) === truth[hB], "found hider B is frozen");
  truth[hA] = aTarget;
  const dl = Number(await room.moveDeadline());
  while (Math.floor(Date.now() / 1000) <= dl + 15) await sleep(4000);
  await (await room.closeMoveWindow()).wait();
  check(Number(await room.phase()) === 3, "move window closed -> Seeking");

  // attempt 3: x-ray covering hider C's box (2x2)
  const [cx, cy] = xy(truth[hC]);
  const ax = Math.min(cx, cols - 1), ay = Math.min(cy, Math.floor((B - 1) / cols));
  await (await room.connect(seeker).xray(ax, ay)).wait();
  r = await room.getSearch(0, 3);
  const expX = [hA, hC, hD].filter((s) => { const [x, y] = xy(truth[s]); return x >= ax && x <= ax + 1 && y >= ay && y <= ay + 1; }).length;
  check(Number(await dec(r.count, roomAddr, seeker)) === expX, `attempt 3: x-ray count ${expX} (unfound only)`);

  // attempts 4,5: find A (moved), C
  await (await room.connect(seeker).search(hA, truth[hA])).wait();
  check((await dec((await room.getSearch(0, 4)).hit, roomAddr, seeker)) === true, "attempt 4: found moved hider A at new box");
  await (await room.connect(seeker).search(hC, truth[hC])).wait(); // attempts used = 6 -> window opens
  check((await dec((await room.getSearch(0, 5)).hit, roomAddr, seeker)) === true, "attempt 5: found hider C");
  check(Number(await room.phase()) === 4, "2nd move window opened");
  const dl2 = Number(await room.moveDeadline());
  while (Math.floor(Date.now() / 1000) <= dl2 + 15) await sleep(4000);
  await (await room.closeMoveWindow()).wait();

  // leave D unfound; seeker ends the round (D should score survival)
  await (await room.connect(seeker).search(hD, wrongBox(truth[hD]))).wait();
  check((await dec((await room.getSearch(0, 6)).hit, roomAddr, seeker)) === false, "attempt 6: miss on D");
  await (await room.connect(seeker).endSeeking()).wait();
  check(Number(await room.phase()) === 5, "round ended -> AwaitingReveal");

  // ── reveal via real KMS public decryption ───────────────────────
  const handles = await room.revealHandles();
  const rp = await retry("publicDecrypt(reveal)", () => instance.publicDecrypt([...handles]));
  tx = await room.submitReveal(rp.abiEncodedClearValues, rp.decryptionProof);
  rc = await tx.wait();
  log("reveal tx", tx.hash);
  const res = async (s: number) => { const x = await room.results(0 * 16 + s); return { pos: Number(x.pos), found: x.found, at: Number(x.foundAt) }; };
  for (const s of hiders) log(`  seat ${s}:`, await res(s), "truth pos", truth[s]);
  check((await res(hB)).found && (await res(hB)).pos === truth[hB] && (await res(hB)).at === 3, "B: revealed found@3 at true box");
  check((await res(hA)).found && (await res(hA)).pos === truth[hA] && (await res(hA)).at === 5, "A: revealed found@5 at moved box");
  check((await res(hC)).found && (await res(hC)).at === 6, "C: found@6");
  check(!(await res(hD)).found && (await res(hD)).pos === truth[hD], "D: never found, revealed at true box");
  const sc = async (s: number) => Number(await room.score(s));
  check((await sc(hB)) === 2 && (await sc(hA)) === 4 && (await sc(hC)) === 5 && (await sc(hD)) === 10, "hider scores: survived attempts / +10");
  check((await sc(seekerSeat)) === 30, "seeker score: 3 found x10 (not all found => no bonus)");
  check(Number(await room.phase()) === 7, "phase = Finished");

  // ── payouts ─────────────────────────────────────────────────────
  const pot = stake * 5n;
  let total = 0n;
  for (const w of wallets) { const c = await room.claimable(w.address); total += c; if (c > 0n) { await (await room.connect(w).withdraw()).wait(); log(`  ${w.address} withdrew ${ethers.formatEther(c)} ETH`); } }
  check(total === pot, `payouts sum to pot (${ethers.formatEther(pot)} ETH)`);
  check((await ethers.provider.getBalance(roomAddr)) === 0n, "room balance is 0 after all withdrawals");
  log("E2E COMPLETE — all assertions passed on Sepolia");
}
main().catch((e) => { console.error(e); process.exit(1); });
