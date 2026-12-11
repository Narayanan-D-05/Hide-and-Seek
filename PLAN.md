# Hide & Seek — Backend Implementation Plan

Scope: smart contracts + tests + Sepolia deploy + multi-wallet E2E. **No frontend** until asked.
Toolchain (verified in `contracts/node_modules`): `@fhevm/solidity 0.11.1`, `@fhevm/hardhat-plugin 0.4.2`, `@zama-fhe/relayer-sdk 0.4.1`, Hardhat 2.28, Solidity 0.8.27 (cancun).

## Verified API facts (override PRD where they differ)
- Public decryption = `FHE.makePubliclyDecryptable(handle)` on-chain, then off-chain `publicDecrypt` via relayer, then submit `(abiEncodedCleartexts, decryptionProof)` and verify with `FHE.checkSignatures(handles, cleartexts, proof)`. There is no oracle callback.
- `ZamaEthereumConfig` sets the coprocessor in its **constructor** → EIP-1167 clones never run it. Room `initialize()` calls `FHE.setCoprocessor(ZamaConfig.getEthereumCoprocessorConfig())` itself.
- Every stored ciphertext needs `FHE.allowThis` after each write.
- Input proofs bind to (room clone address, user address).

## Decisions (confirmed with user)
1. **Privacy model: all search results private until round reveal.** PRD §9.6's `select(hit, box, 255)` trick does not hide misses (box is public), so no per-search public confirmation. Found flags stay encrypted; seeker user-decrypts each result; hider user-decrypts only their own hit. Everything becomes public at reveal.
2. **Extensions in v1:** power-ups — seeker *x-ray* (2×2 area count, once/round, costs 1 attempt) and hider *smoke* (blocks the next proximity hint for that hider, once/round).
3. **Stake:** native Sepolia ETH, pull-payment payouts (50/30/20 top 3).
4. **Tests:** Hardhat mock fhEVM for fast unit/ACL/time tests **plus** a real Sepolia E2E (real relayer + KMS, multiple wallets).
5. **OPEN_BOX:** in pure `OpenBox` mode opening a box tags (finds) every unfound hider in it and the seeker privately learns the count; in `Hybrid` it is info-only (count) and tagging needs `search`.

## Derived design choices
- Round end is seeker-driven or exhaustion-driven (the contract can't know "all found" – it's encrypted): `endSeeking()` by seeker, attempts exhausted, or `skipTurn()` by anyone on timeout.
- Encrypted `foundAt[h]` (attempt index of first catch) lets hider scoring ("attempts survived") work without public per-search info.
- Positions stored as `pos`, `px`, `py` (euint8) to make proximity/x-ray/adjacent-move cheap (no per-search div/rem).
- No-stacking hide: oblivious "pick requested box if free, else the (b mod F)-th free box" using an encrypted sorted occupied list (rank trick; parallel, no O(H²) sequential chain). No-stacking moves: move to an occupied box silently fails.
- Reveal publishes `pos, found, foundAt` per hider; scoring computed on-chain from verified cleartexts.
- Failsafes: join-deadline cancel + refund, `autoHide` random box for stallers, `skipTurn`, reveal timeout → cancel + refund.

## Phases & test gates
| # | Phase | Gate |
|---|---|---|
| 1 | Factory + Room lifecycle (create/join/close/cancel/refund, config validation, B & A formulas) | mock tests: all reverts, formulas incl. FIXED/RATIO |
| 2 | Seeker select (random public-decrypt + rotation) | mock test with `publicDecrypt` |
| 3 | Hide (clamp, stacking, no-stacking, autoHide) | ACL tests; property test vs plaintext sim |
| 4 | Search: Targeted / OpenBox / Hybrid / proximity / x-ray / smoke | decrypt checks vs ground truth; ACL denial for seeker on pos |
| 5 | Moves + windows | adjacent-only, frozen-when-found, window timing |
| 6 | Reveal, scoring, multi-round, payouts | scores match plaintext; stake accounting exact |
| 7 | Gas/HCU + contract size (<24 KB) | measured, `maxPlayers` tuned |
| 8 | Sepolia deploy + scripted multi-wallet E2E (demo flow §15) | output saved to `contracts/evidence/e2e-5players-hybrid-nostacking.txt` |

Needs from user for Phase 8: `MNEMONIC` (funded Sepolia wallets, ≥5 accounts), `INFURA_API_KEY` (or RPC URL), optional `ETHERSCAN_API_KEY`.

## Status (final)
- All mock tests and test-only contracts REMOVED. Verification is real Sepolia only (real relayer, KMS, coprocessor, real txs).
- Deployment (`contracts/deployments/sepolia.json`): factory 0x6a0f6B2BaeE8c3b924CEEc9e965b4Df493f3fe49, impl 0x3e4F20594D8E34AA0e007aDe4aB568365Aa644A7. `HideSeekRoom` 21.3 KB.
- `contracts/evidence/e2e-5players-hybrid-nostacking.txt` (scripts/e2e.ts) PASSED: Hybrid, no-stacking collision, random seeker via public decrypt, ACL denials, private hit/miss, open-box, proximity + smoke, x-ray, 2 move windows (legal / illegal / frozen), reveal via KMS proof, scoring, payouts.
- `contracts/evidence/e2e-openbox-rotation-2rounds.txt` (scripts/e2e2.ts) PASSED: pure OpenBox + stacking (count 2, both tagged), Rotation x2 rounds with accumulated scores, autoHide, skipTurn, Targeted-only rejects openBox, pre-reveal event leak check, payouts.
- Not covered on real network: a 16-player room (HCU at H=15 was only checked earlier on the local mock, now removed) and `cancelStalled` (needs a 2-day wait). Etherscan verification needs an API key.

## Update (Dec 11)
- Real-Sepolia 16-player runs PASSED: Room 1 (full game, 15 same-box no-stacking hides, search+prox, openBox, x-ray, 45-handle reveal 15/15 match) and Room 2 (legal adjacent move, illegal move ignored, guards). Logs: contracts/evidence/e2e-16players-full-game.txt, e2e-limits-room2-output.txt. Max gas seen: last hide 5.6M, endSeeking 5.5M, submitReveal 3.9M, move 1.65M.
- Open item: cancelStalled real check. Stuck room 0x5b87233eD0abdf19F5aE306624A2ab57b966Dadd (Hiding phase, 3 players x 0.001 ETH). After 2026-12-13T15:23:36Z call cancelStalled() from any wallet, then withdraw() refunds. Details: contracts/deployments/stuck-room.json.
- Known hardening (optional, needs redeploy): initialize() does not cap hideDuration/turnTimeout/moveWindow below STALL_TIMEOUT (2 days).
- Etherscan verification pending an ETHERSCAN_API_KEY.
- UI phase started: frontend/ (Next.js + Astryx + Hallmark + three.js).

## UI status (Dec 11)
- `frontend/` (Next.js 16, Astryx theme/toast/dialog, Hallmark "Darkroom" design, three.js landing). Run: `cd frontend && npm install && npm run dev`. Build: `npm run build` (webpack: Turbopack's production build deadlocks on this project; dev mode is fine).
- Real-Sepolia UI test through the browser with 3 wallets (no mocks): create room, join x2, close joining, hide (encrypted in-browser), open box + targeted search + proximity hint decrypted via user decryption, end round, reveal via KMS proof, scoring, 50/30/20 payout, withdraw. Second room: random seeker draw (public decryption), no-stacking displacement, successful adjacent move, moved hider found at its new box.
- Fixed from that test: account handling for local signers, clock-skew gating (13 s) for permissionless time-locked buttons.
- Hallmark sloplint (incl. in-browser render tier at 1280/1440/1920/375): 0 FAIL.
- Assets: `frontend/public/logo.svg`, `wordmark.svg`, `hero-poster.svg`, `icon.svg` (hand-written SVG).
- Not done / open: 21st.dev MCP registered (`claude mcp list` shows connected) but its tools only load in a new session, so it was not used for components; Hairline and Unslop unidentified; Astryx source-purity check warns because controls/layout are Hallmark-styled raw elements, not Astryx components; mobile layout of room screens only checked at desktop width; `cancelStalled` real check due after 2026-12-13T15:23Z.
