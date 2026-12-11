import { ethers, network } from "hardhat";
import * as fs from "fs";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`network=${network.name} deployer=${deployer.address} balance=${ethers.formatEther(await ethers.provider.getBalance(deployer.address))} ETH`);
  const F = await ethers.getContractFactory("HideSeekFactory");
  const factory = await F.deploy();
  const rc = await factory.deploymentTransaction()!.wait();
  const addr = await factory.getAddress();
  const impl = await factory.implementation();
  console.log(`HideSeekFactory ${addr}\nHideSeekRoom impl ${impl}\ntx ${rc!.hash} block ${rc!.blockNumber}`);
  fs.mkdirSync("deployments", { recursive: true });
  fs.writeFileSync(`deployments/${network.name}.json`, JSON.stringify({ factory: addr, implementation: impl, tx: rc!.hash, block: rc!.blockNumber, chainId: Number((await ethers.provider.getNetwork()).chainId) }, null, 2));
}
main().catch((e) => { console.error(e); process.exit(1); });
