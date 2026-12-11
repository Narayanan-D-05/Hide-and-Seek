/** Creates a real room stuck in Hiding so cancelStalled() can be verified after STALL_TIMEOUT (48h). Uses wallets 8-10. */
import { ethers } from "hardhat";
import * as fs from "fs";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function main() {
  const dep = JSON.parse(fs.readFileSync("deployments/sepolia.json", "utf8"));
  const W = await ethers.getSigners();
  const [host, p1, p2] = [W[8], W[9], W[10]];
  const factory = await ethers.getContractAt("HideSeekFactory", dep.factory);
  const stake = ethers.parseEther("0.001");
  const cfg = { minPlayers: 3, maxPlayers: 3, boxMultiplier: 3, attemptMode: 0, fixedAttempts: 0, ratioBps: 0, mode: 0, seekerMode: 0, proximityHints: false, proximityEvery: 3, allowStacking: true, moveEvery: 0, adjacentMovesOnly: false, rounds: 1, joinDeadline: Math.floor(Date.now() / 1000) + 3600, hideDuration: 600, turnTimeout: 600, moveWindow: 60, stake };
  const rc = await (await factory.connect(host).createRoom(cfg, { value: stake })).wait();
  const addr = rc!.logs.map((l: any) => { try { return factory.interface.parseLog(l); } catch { return null; } }).find((e: any) => e?.name === "RoomDeployed")!.args.room as string;
  for (let i = 0; i < 20 && (await ethers.provider.getCode(addr)) === "0x"; i++) await sleep(3000);
  await sleep(5000);
  const room = await ethers.getContractAt("HideSeekRoom", addr);
  await (await room.connect(p1).join({ value: stake })).wait();
  await (await room.connect(p2).join({ value: stake })).wait();
  await sleep(5000);
  const c = await (await room.closeJoining()).wait();
  const blk = await ethers.provider.getBlock(c!.blockNumber);
  const out = { room: addr, stakeEachWei: stake.toString(), players: [host.address, p1.address, p2.address], stuckSinceTimestamp: blk!.timestamp, cancelStalledAfter: blk!.timestamp + 2 * 86400, cancelStalledAfterUTC: new Date((blk!.timestamp + 2 * 86400) * 1000).toISOString() };
  fs.writeFileSync("deployments/stuck-room.json", JSON.stringify(out, null, 2));
  console.log(out, "phase", await room.phase());
}
main().catch((e) => { console.error(e); process.exit(1); });
