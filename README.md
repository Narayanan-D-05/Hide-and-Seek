<p align="center">
  <img src="frontend/public/logo.svg" alt="Hide &amp; Seek logo" width="96" height="96">
</p>

<h1 align="center">Hide &amp; Seek</h1>

<p align="center">
  <b>A confidential hide-and-seek game on Zama fhEVM.</b><br>
  Pick a box. Stay hidden. Not even the chain knows where you are.
</p>

<p align="center">
  <a href="https://hide-and-seek-chi.vercel.app/"><b>Play it live</b></a> · Ethereum Sepolia
</p>

![Landing page: a dark warehouse of crates lit by one amber beam](docs/images/landing.jpg)

<p align="center">
  <a href="#the-idea">Idea</a> ·
  <a href="#how-it-works-in-one-picture">How it works</a> ·
  <a href="#sequence-diagram">Sequence</a> ·
  <a href="#how-to-play">How to play</a> ·
  <a href="#run-it-yourself">Run it</a> ·
  <a href="#live-on-sepolia">Live contracts</a> ·
  <a href="#feedback-for-zama">Feedback for Zama</a>
</p>

## Contents

- [The idea](#the-idea)
- [Why FHE is essential](#why-fhe-is-essential)
- [How it works in one picture](#how-it-works-in-one-picture)
- [Sequence diagram](#sequence-diagram)
- [The phases](#the-phases)
- [What stays secret, and from whom](#what-stays-secret-and-from-whom)
- [The search: modes, power-ups and scoring](#the-search-modes-power-ups-and-scoring)
- [How to play](#how-to-play)
- [A tour of the app](#a-tour-of-the-app)
- [Run it yourself](#run-it-yourself)
- [Architecture and repository layout](#architecture-and-repository-layout)
- [Live on Sepolia](#live-on-sepolia)
- [Testing](#testing)
- [Safety nets: timeouts and refunds](#safety-nets-timeouts-and-refunds)
- [FAQ](#faq)
- [Known limits](#known-limits)
- [Feedback for Zama](#feedback-for-zama)
- [License](#license)

## The idea

Everyone knows hide and seek. Onchain it has never worked, because a blockchain shows everything: if your hiding spot is stored in a contract, the seeker simply reads it.

A group joins a **room** (a smart contract). Every hider picks a box on a board, and the choice is **encrypted in the browser** before it is sent. One seeker gets a limited number of attempts to find where each hider is. The contract checks every guess against the hidden positions **without ever decrypting them**, and only the seeker can read the answer. When the round ends, the positions are decrypted with a proof the contract verifies, and the scores are settled.

| | |
|---|---|
| Genre | Hidden information, deduction |
| Players | 3 to 16 per room |
| Board | 6 to 64 boxes |
| Chain | Ethereum Sepolia, Zama fhEVM |
| Wallets | A browser wallet (EIP-1193), such as MetaMask |
| Stake | Optional, in Sepolia ETH |

## Why FHE is essential

The "breaks without it" test: what would fail if every value were public?

| If this were public... | What breaks |
|---|---|
| Hiding spots in storage | The seeker reads them. The game is over before it starts. |
| A hider's transaction calldata | The box is visible in the mempool and on the explorer. |
| Search results | Other hiders learn which boxes are cleared and use it to move. |
| Commit-reveal instead of FHE | The contract cannot answer "is anyone in box 7?" without the hider revealing, and a hider can refuse to reveal. |

With FHE the contract **computes on the hidden positions** and only tells each player what the rules allow.

## How it works in one picture

```text
                        THE ROOM (one smart contract per match)

        +------+------+------+------+
        |  1   |  2   |  3   |  4   |       Hider A  ->  enc(box) --+
        +------+------+------+------+       Hider B  ->  enc(box) --+--> stored as
        |  5   |  6   |  7   |  8   |       Hider C  ->  enc(box) --+    ciphertext
        +------+------+------+------+
        |  9   |  10  |  11  |  12  |       Seeker:  "is hider B in box 7?"   (public guess)
        +------+------+------+------+       Contract: eq(enc(box_B), 7)  ->  enc(yes / no)

   ENCRYPTED INSIDE THE CONTRACT               WHO CAN OPEN IT
   ----------------------------------          --------------------------------------
   position of each hider        [ ?? ]  --->  that hider only, until the reveal
   hit or miss of a search       [ ?? ]  --->  the seeker (and the hider searched)
   count in a box / 2x2 area     [ ?? ]  --->  the seeker only
   distance hint                 [ ?? ]  --->  the seeker only
   "was I found?"                [ ?? ]  --->  that hider only, until the reveal
   all positions and results     [ ?? ]  --->  public AFTER the round, with a KMS proof
```

## Sequence diagram

```mermaid
sequenceDiagram
    participant H as Host
    participant P as Hider
    participant S as Seeker
    participant R as HideSeekRoom (FHE)
    participant Z as Zama relayer and KMS

    H->>R: createRoom(settings) via HideSeekFactory
    P->>R: join() with stake
    S->>R: join() with stake
    H->>R: closeJoining()
    opt Random seeker
        H->>R: requestSeeker()
        H->>Z: public decrypt the seat
        H->>R: submitSeeker(value, proof)
    end
    P->>Z: encrypt box in the browser
    P->>R: hide(handle, proof)
    loop Until attempts run out or the seeker ends the round
        S->>R: search / openBox / xray
        R-->>S: encrypted answer
        S->>Z: user decrypt (signed once per room)
        opt Move window
            P->>R: move(encrypted box, proof)
            S->>R: closeMoveWindow()
        end
    end
    P->>Z: public decrypt positions and results
    P->>R: submitReveal(values, proof)
    R->>R: FHE.checkSignatures, score, pay out
    S->>R: withdraw()
```

## The phases

```mermaid
stateDiagram-v2
    [*] --> Joining
    Joining --> SeekerSelect: random seeker
    Joining --> Hiding: rotation
    Joining --> Cancelled: too few players
    SeekerSelect --> Hiding
    Hiding --> Seeking: everyone hidden
    Seeking --> Moving: every N attempts
    Moving --> Seeking: window closed
    Seeking --> AwaitingReveal: attempts used, or seeker ends
    AwaitingReveal --> Revealed: more rounds
    AwaitingReveal --> Finished: last round
    Revealed --> Hiding: next seeker
    AwaitingReveal --> Cancelled: stalled for 2 days
```

| # | Phase | What happens | Who can act |
|---|---|---|---|
| 1 | Joining | Players take a seat and pay the stake. | Anyone with a wallet |
| 2 | Seeker draw | Random mode only: an encrypted random seat, decrypted with a proof. | Anyone |
| 3 | Hiding | Each hider submits an encrypted box. Late hiders can be given an encrypted random box. | Hiders (auto-hide: anyone) |
| 4 | Seeking | The seeker spends attempts. | Seeker (skip an idle turn: anyone) |
| 5 | Move window | Unfound hiders may move to a new box. | Hiders (close: anyone) |
| 6 | Reveal | Positions and results are decrypted and verified, then scored. | Anyone |

## What stays secret, and from whom

| Secret (before the reveal) | Host | Other players | Deployer | You |
|---|---|---|---|---|
| Your hiding spot | no | no | no | yes |
| Your moves | no | no | no | yes |
| Whether you were found | no | no | no | yes |
| Search answers | no | no | no | only if you are the seeker, or the hider searched |
| Counts and distance hints | no | no | no | only if you are the seeker |

What **is** public: who is in the room, the stake, the seeker's guesses (which hider and box), and everything after the reveal. The host has no special power to see anything. Access is granted per encrypted value through the fhEVM access-control list.

## The search: modes, power-ups and scoring

The host picks how the seeker searches:

| Mode | The seeker | The seeker learns |
|---|---|---|
| Targeted | "Hider 2 is in box 7" | Hit or miss |
| Open box | "Open box 7" (everyone in it is found) | How many were there |
| Hybrid | Both. Opening a box only counts; a targeted guess finds | Count, then hit or miss |

Optional extras:

| Extra | Effect |
|---|---|
| Proximity hint | Every Nth attempt also returns the distance to the nearest unfound hider |
| X-ray | Once per round: count unfound hiders in a 2 by 2 area. Costs one attempt |
| Smoke | Once per round, a hider drops out of the next proximity hint |
| Move windows | After every N attempts, hiders may move (optionally to adjacent boxes only) |
| No stacking | Two hiders cannot share a box. A clash is resolved without revealing it |

**Board and attempts.** With `H` hiders, boxes `B = multiplier x H` (between 6 and 64) and, by default, attempts `A = H + floor((B - H) / 2)`. The host can fix the number or use a ratio instead.

**Scoring**

| Event | Points |
|---|---|
| Seeker finds a hider | 10 |
| Seeker finds everyone | plus 2 for every unused attempt |
| Hider is never found | 10 |
| Hider is found on attempt `k` | `k - 1` (attempts survived) |

With a stake, the pot goes to the top three scores as **50%, 30% and 20%**. Ties go to the lower seat. With several rounds the seeker rotates and scores add up.

## How to play

1. Install a wallet such as MetaMask, switch to **Sepolia** and get free test ETH from a faucet.
2. Open **[hide-and-seek-chi.vercel.app](https://hide-and-seek-chi.vercel.app/)** and press **Connect wallet**.
3. **Create a room**, or open **Rooms** and join one. Share the room link with at least two other players.
4. When everyone is in, press **Close joining and start**.
5. **Hiders:** click a box and press **Hide here**. Press **Verify my box** to decrypt your own position. Your wallet asks for one signature.
6. **Seeker:** click a box, then **Search**, **Open box** or **X-ray**. Answers appear only for you.
7. **End the round**, then anyone presses **Reveal and score the round**.
8. Winners press **Withdraw**.

To try it alone, use three wallet accounts in three browser profiles.

## A tour of the app

```text
/                 Landing: the 3D warehouse, how a round works, what stays secret
/play             Every room on Sepolia: phase, players, stake
/create           All the rules, with a live preview of boxes and attempts
/room/[address]   The game: one screen per phase
```

| | |
|---|---|
| ![Rooms list](docs/images/rooms.jpg)<br>**Rooms:** every match and its phase | ![Create a room](docs/images/create.jpg)<br>**Create:** rules and board preview |
| ![Lobby](docs/images/lobby.jpg)<br>**Lobby:** seats, countdown, invite link | ![Hider picking a box](docs/images/hiding-hider.jpg)<br>**Hiding:** pick a box, encrypted before it leaves |
| ![Hider verifying their box](docs/images/hidden-verified.jpg)<br>**Verify:** only you can decrypt your spot | ![Seeker screen](docs/images/seeking-seeker.jpg)<br>**Seeking:** the seeker's private answers and distance hint |
| ![Hider moving](docs/images/move-window-hider.jpg)<br>**Move window:** slip to a new box | ![Results](docs/images/results.jpg)<br>**Reveal:** every box, scores and payouts |

The screenshots come from one real 3-player match on Sepolia.

## Run it yourself

Requirements: Node 20 or newer. A Sepolia wallet with test ETH is needed only if you deploy your own copy.

```bash
# the web app (already points at the deployed contracts)
cd frontend
npm install
npm run dev            # http://localhost:3000

# the contracts
cd contracts
npm install
npx hardhat compile
```

Deploy your own copy and play scripted matches on Sepolia:

```bash
cd contracts
cp .env.example .env   # fill MNEMONIC and SEPOLIA_RPC_URL. Never commit .env
npx hardhat run --network sepolia scripts/deploy.ts
npx hardhat run --network sepolia scripts/e2e.ts     # full 5-player match
```

| Variable | Where | Purpose |
|---|---|---|
| `MNEMONIC` | `contracts/.env` | Throwaway test wallet for deploys and scripts |
| `SEPOLIA_RPC_URL` or `INFURA_API_KEY` | `contracts/.env` | Sepolia RPC |
| `ETHERSCAN_API_KEY` | `contracts/.env` | Optional, contract verification |
| `NEXT_PUBLIC_SEPOLIA_RPC` | Vercel or `frontend/.env.local` | Optional, a dedicated RPC. Visible to visitors, so restrict it by domain |
| `NEXT_PUBLIC_SITE_URL` | Vercel | Optional, the public address of the site |

To deploy the app on Vercel, set **Root Directory** to `frontend`.

## Architecture and repository layout

```mermaid
flowchart LR
    B["Browser<br>Next.js, viem"] -->|"encrypt inputs, sign decrypt requests"| SDK["Zama relayer SDK"]
    B -->|"transactions and reads"| F["HideSeekFactory"]
    F -->|"EIP-1167 clone"| R["HideSeekRoom"]
    B --> R
    R -->|"FHE operations"| C["Zama coprocessor"]
    SDK --> K["Zama relayer and KMS"]
    K -->|"signed decryption, checked on-chain"| R
```

| Path | What |
|---|---|
| `contracts/contracts/HideSeekFactory.sol` | Deploys rooms as clones and lists them |
| `contracts/contracts/HideSeekRoom.sol` | The game: phases, encrypted search, moves, reveal, scoring, refunds |
| `contracts/scripts/` | Deploy script and end-to-end matches on Sepolia |
| `contracts/evidence/` | Logs of passing Sepolia runs |
| `frontend/src/app/` | Landing, rooms, create and room pages |
| `frontend/src/lib/` | Chain reads, wallet, encryption and decryption |
| `docs/images/` | Screenshots used here |
| `PRD-Hide-and-Seek.md`, `PLAN.md` | Product spec and build notes |

**Tech stack:** Solidity 0.8.27 with `@fhevm/solidity`, Hardhat, `@zama-fhe/relayer-sdk`, Next.js 16, viem, Three.js with React Three Fiber, Zustand, the Astryx theme, toasts and dialogs, and the Hallmark "Darkroom" design.

## Live on Sepolia

| What | Address |
|---|---|
| Website | [hide-and-seek-chi.vercel.app](https://hide-and-seek-chi.vercel.app/) |
| HideSeekFactory | [`0x6a0f6B2BaeE8c3b924CEEc9e965b4Df493f3fe49`](https://sepolia.etherscan.io/address/0x6a0f6B2BaeE8c3b924CEEc9e965b4Df493f3fe49) |
| HideSeekRoom (implementation) | [`0x3e4F20594D8E34AA0e007aDe4aB568365Aa644A7`](https://sepolia.etherscan.io/address/0x3e4F20594D8E34AA0e007aDe4aB568365Aa644A7) |

Deployment details are in `contracts/deployments/sepolia.json`.

## Testing

Everything is tested on the real Sepolia network, with the real Zama relayer and key service.

| What | How | Log |
|---|---|---|
| 5 players: random seeker, collision, access denials, hits, hints, x-ray, smoke, moves, reveal, payouts | `scripts/e2e.ts` | `evidence/e2e-5players-hybrid-nostacking.txt` |
| Open-box mode, stacking, two rounds, auto-hide, skipped turn, event leak check | `scripts/e2e2.ts` | `evidence/e2e-openbox-rotation-2rounds.txt` |
| 16 players, all choosing the same box, and moves | `scripts/e2e-limits.ts` | `evidence/e2e-16players-full-game.txt`, `evidence/e2e-16players-moves.txt` |

Logs are in `contracts/evidence/`. Gas measured with 16 players:

| Action | Gas |
|---|---|
| Hide, no stacking (first to fifteenth hider) | 2.15M to 5.64M |
| Search with distance hint | 4.02M |
| Open box | 4.60M |
| X-ray | 3.29M |
| Move | 1.65M |
| End of round | 5.48M |
| Reveal | 3.92M |

CI compiles the contracts and builds the web app on every push.

## Safety nets: timeouts and refunds

- **No host lock-in.** Every step that only advances the game can be sent by anyone once it is due.
- **Late hider.** Gets an encrypted random box, so nobody can stall and nothing leaks.
- **Idle seeker.** Anyone can skip the turn, which burns one attempt.
- **Too few players.** The room is cancelled and stakes are refundable.
- **Stuck room.** After 2 days with no progress, anyone can cancel it and every stake is refundable.
- **Payouts** are pulled with `withdraw()`, so one failing transfer cannot block the others.

## FAQ

**Can the host cheat?** No. The host sets the rules before the game and has no access to any encrypted value.

**Can someone read my hiding spot from the blockchain?** No. Storage, events and calldata hold only ciphertext handles until the reveal.

**Can the reveal be faked?** No. The contract verifies the key service's signatures on the decrypted values.

**Who picks the seeker?** Either seats take turns, or (random mode) the contract draws an encrypted random seat that is then decrypted with a proof.

**Do I need real money?** No. Everything runs on the Sepolia test network.

**Why does each step take a while?** Each action is a Sepolia transaction, and decrypting an answer goes through Zama's relayer.

## Known limits

- The free public RPCs can be slow or a block behind. A dedicated RPC helps.
- The browser-wallet (MetaMask) path has had less testing than the scripted and test-key matches.
- The contract does not cap the hiding, turn and move timers below the 2-day stuck-room limit. The web app does.
- The 2-day stuck-room refund has not yet been exercised on Sepolia.
- The contracts are not yet verified on Etherscan.
- One person holding two seats can collude with themselves. That is true of any open lobby.
- This is a hackathon project on a testnet. It has not been audited.

## Feedback for Zama

Things we ran into while building:

- **Clones and configuration.** `ZamaEthereumConfig` sets the coprocessor in its constructor, which EIP-1167 clones never run. We call `FHE.setCoprocessor` in `initialize`. A documented initializer would help.
- **Identical constants in public decryption.** Trivially encrypted constants share one handle, and duplicate handles collapse in a public decryption, which broke our reveal encoding. We now derive each hider's starting values from their own position handle.
- **Gas estimates for state-dependent FHE work.** When several hiders send at once, later transactions estimate against fewer earlier hiders and run out of gas. We pad the estimate.
- **Relayer availability.** We saw temporary 503 responses and connection timeouts from the testnet relayer, so every call needs retries.

## License

The contracts are BSD-3-Clause-Clear, see `contracts/LICENSE`.
