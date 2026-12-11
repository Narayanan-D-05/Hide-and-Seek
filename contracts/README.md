# Hide & Seek: contracts

Solidity contracts for a confidential hide-and-seek game on Zama fhEVM (Sepolia).

| Contract | Role |
|---|---|
| `HideSeekFactory.sol` | Deploys rooms as EIP-1167 clones and keeps a registry. |
| `HideSeekRoom.sol` | One match: state machine, encrypted positions, searches, moves, reveal, scoring, stakes. |

Hiding spots exist only as ciphertext until the round reveal. Search results are decryptable only by the seeker (and the hider who was searched). The reveal uses Zama's public decryption and is verified on-chain with `FHE.checkSignatures`.

## Deployed (Sepolia)

See `deployments/sepolia.json`. Factory: `0x6a0f6B2BaeE8c3b924CEEc9e965b4Df493f3fe49`.

## Setup

```bash
npm install
cp .env.example .env     # then fill MNEMONIC and SEPOLIA_RPC_URL (or INFURA_API_KEY); never commit .env
npx hardhat compile
```

`.env` is git-ignored. Use a throwaway wallet with Sepolia ETH.

## Scripts (real Sepolia, no mocks)

| Command | What it does |
|---|---|
| `npx hardhat run --network sepolia scripts/deploy.ts` | Deploys the factory and writes `deployments/sepolia.json`. |
| `npx hardhat run --network sepolia scripts/e2e.ts` | Plays a full 5-player game: random seeker, no-stacking collision, ACL denials, hits, hints, x-ray, smoke, move windows, reveal, payouts. |
| `npx hardhat run --network sepolia scripts/e2e2.ts` | Pure OpenBox mode, stacking, two rounds with rotation, autoHide, skipTurn, leak check. |
| `npx hardhat run --network sepolia scripts/e2e-limits.ts` | 16-player worst case and move windows (set `ONLY_ROOM2=1` to skip the first game). |
| `npx hardhat run --network sepolia scripts/stuck-room.ts` | Creates a room stuck in Hiding to check `cancelStalled()` after 48 hours. |

Passing run logs are in `evidence/`. Verification on Etherscan needs `ETHERSCAN_API_KEY` in `.env`, then `npx hardhat verify --network sepolia <address>`.

## Notes

- Rooms are clones, so `initialize` sets the FHE coprocessor config itself (`ZamaEthereumConfig`'s constructor never runs on a clone).
- Per-hider reveal handles are derived from the position handle: identical constant ciphertexts would collapse into one during public decryption.
- Permissionless steps (close joining, seeker draw, autoHide, skipTurn, closeMoveWindow, reveal, next round, cancelStalled) can be sent by anyone, because the contract cannot tell when everyone is found (that flag is encrypted).
- Known limit: `initialize` does not cap `hideDuration`, `turnTimeout` or `moveWindow` below the 2-day stall timeout. The UI caps them; the contract does not.
