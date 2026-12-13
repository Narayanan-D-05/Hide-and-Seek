# PRD — Hide & Seek (Confidential)
**Encrypted hiding spots on Zama fhEVM**
Hackathon: Zama Developer Program — Confidential Gaming
Version: 1.0 (draft) · Owner: Khalid

---

## As built (v1)

**Live:** [hide-and-seek-chi.vercel.app](https://hide-and-seek-chi.vercel.app/) on Sepolia. The full write-up, with screenshots and diagrams, is in [README.md](README.md). The spec below is the original plan; where the two differ, this section is right.

![Seeker view from a real match](docs/images/seeking-seeker.jpg)

| Topic | Original plan | What was built |
|---|---|---|
| Publishing hits (9.6) | Publish confirmed hits, using `select(hit, box, 255)` to hide misses | Nothing is published per search. The box is public, so any published value would reveal hit or miss. Everything stays private until the reveal |
| Public decryption | `confirmSearch` / `submitReveal` | Only the seeker draw and the round reveal use public decryption, checked with `FHE.checkSignatures` |
| Ending a round (9.10) | Ends when all hiders are found | The contract cannot know that (found flags are encrypted). The seeker ends it, attempts run out, or idle turns are skipped |
| Open box (9.7) | Count only | Pure open-box mode also finds everyone in the box; hybrid mode only counts |
| Contracts (9.2) | Factory, room, `BoardLib`, `SeekerSelector`, `PrizePool` | `HideSeekFactory` and `HideSeekRoom` |
| Extensions (14) | Optional | X-ray and smoke power-ups |
| Stake | ETH or confidential token | Sepolia ETH, paid 50 / 30 / 20 to the top three |
| Testing (13) | Mock-mode unit tests plus Sepolia | Sepolia only, with real transactions |
| Frontend (10) | wagmi, wallet kit, Framer Motion | Next.js, viem, a browser wallet, Three.js |
| Stuck rooms | Not specified | Anyone can cancel and refund after 2 days without progress |

---

> ## ⚠️ REMINDER — UI
> **Get a good-looking UI template and build the UI on it.** Don't hand-roll styles. You need a board/grid view, player avatars, a timer, modals, toasts and a results screen. Choose a template that has these and re-skin it (e.g. a "mysterious house / crates in a warehouse" theme).

---

## 1. One-liner
A group joins a room. Every hider secretly picks a box on a board, and one seeker has a limited number of attempts to find where **each** hider is. Hiding spots exist only as ciphertext, so nobody can peek at the chain, the mempool or the contract storage.

## 2. Why FHE is essential
| If public… | What breaks |
|---|---|
| Hider positions in storage | Seeker reads them, game over |
| Commit-reveal | The contract can't answer "is anyone in box 7?" without the hider revealing, and hiders could refuse to reveal |
| Public search results | Other hiders learn which boxes are "cleared" and the seeker gets free info from the crowd |

With FHE the contract **checks a search against hidden positions** and only says what the rules allow it to say.

## 3. Goals / Non-goals
**Goals**: encrypted positions, encrypted search resolution, attempt budget from player count, private/partial feedback, optional hider moves, fair scoring and reveal.
**Non-goals (v1)**: real-time action gameplay (it's turn-based).

## 4. Roles
- **Host**: creates the room and config
- **Seeker**: one per round (chosen randomly with `FHE.randEuint8` + public decrypt, or rotated)
- **Hiders**: everyone else
- **Anyone**: can push deadline-based transitions

## 5. Game flow
```
CREATE → JOINING → SEEKER_SELECT → HIDING → SEEKING (turns) → [optional MOVE windows] → REVEALED → (next round)
```

## 6. Board & attempts
`H` = hiders who actually joined (`players - 1`).
- **Boxes** `B` = `boxMultiplier × H` (default 3×; min 6, max 64). Laid out as a grid, e.g. `ceil(sqrt(B))` columns.
- **Attempts** (default formula): `A = H + floor((B - H) / 2)`
  - Example: H=4, B=12 → A = 4 + 4 = 8
  - Example: H=8, B=24 → A = 8 + 8 = 16
- Alternate modes: `FIXED`, `RATIO` (`ceil(B × ratio)`), set by the host.
- Store `B` and `A` publicly at the end of joining.

## 7. Search modes (room config)
| Mode | Seeker action | Encrypted result |
|---|---|---|
| `TARGETED` (matches your spec) | "Hider #h is in box b" | `ebool` hit for that hider |
| `OPEN_BOX` | "Open box b" | `euint8` count of hiders in box b (who is not revealed) |
| `HYBRID` | Open box to get a count, then targeted guesses | both |
| `PROXIMITY` hint add-on | either | extra `euint8` Manhattan distance from b to nearest unfound hider |

**Default:** `TARGETED`, with an optional `PROXIMITY` hint every 3rd attempt.

## 8. Rules
- Multiple hiders **may** share a box (config `allowStacking`, default true; makes OPEN_BOX interesting).
- If stacking is off, collisions are resolved obliviously: a hider whose chosen box is taken is pushed to an encrypted fallback (next free box, computed with FHE). The hider gets their final box as a private decrypt.
- **Move window** (optional): after every `moveEvery` seeker attempts, each unfound hider may submit one encrypted move (to any box, or adjacent only). Found hiders are frozen.
- Seeker wins a hider when that hider is found. Hiders score by surviving.

---

## 9. Smart contract design

### 9.1 Stack
Solidity `^0.8.24`, `@fhevm/solidity` FHE library, Zama `fhevm-hardhat-template`, Sepolia + Zama coprocessor config, `@zama-fhe/relayer-sdk` in the frontend. **Verify the current decryption API (public decrypt vs oracle callback) against the version you install.**

### 9.2 Contracts
| Contract | Responsibility |
|---|---|
| `HideSeekFactory.sol` | Deploy rooms (clones), registry, config presets |
| `HideSeekRoom.sol` | State machine, positions, searches, moves, scoring, reveal |
| `BoardLib.sol` | Index ↔ (x,y), encrypted Manhattan distance, oblivious count |
| `SeekerSelector.sol` (module) | Encrypted random seeker pick + public decryption |
| `PrizePool.sol` (optional) | Stakes, payouts (ETH or a confidential token) |

### 9.3 Storage (`HideSeekRoom`)
```solidity
enum Phase { Joining, SeekerSelect, Hiding, Seeking, Moving, Revealed, Cancelled }
enum SearchMode { Targeted, OpenBox, Hybrid }

struct Config {
  uint8 minPlayers;       // ≥ 3
  uint8 maxPlayers;       // ≤ 16 (gas: per-search work is O(H))
  uint8 boxMultiplier;    // default 3
  uint8 attemptMode;      // FORMULA / FIXED / RATIO
  uint8 fixedAttempts;
  SearchMode mode;
  bool  proximityHints;
  uint8 proximityEvery;   // e.g. 3
  bool  allowStacking;
  uint8 moveEvery;        // 0 = no moves
  bool  adjacentMovesOnly;
  uint64 joinDeadline;
  uint64 hideDeadline;
  uint64 turnTimeout;     // per seeker attempt
  uint256 stake;
  uint8 rounds;           // seeker rotation rounds
}

address[] public players;
mapping(address => uint8) public seatOf;    // +1 offset
uint8 public seekerSeat;
uint8 public boxes; uint8 public cols;
uint8 public attempts; uint8 public attemptsUsed;

mapping(uint8 => euint8) private posOf;      // hider seat → enc box
mapping(uint8 => bool)   public hidden;      // has submitted position
mapping(uint8 => ebool)  private foundEnc;   // enc found flag
mapping(uint8 => bool)   public foundPublic; // set when a hit is publicly confirmed (see 9.6)
mapping(uint8 => uint8)  public movesLeft;

struct SearchRecord { uint8 hider; uint8 box; euint8 result; ebool hit; uint64 at; }
SearchRecord[] public searches;

mapping(uint8 => uint16) public score;       // plaintext after per-round reveal
```

### 9.4 Seeker selection
- `r = FHE.rem(FHE.randEuint8(), N)` → make publicly decryptable → `submitSeeker(clear, proof)` → `seekerSeat = r`.
- Or rotation mode: round `k` seeker = seat `k % N` (simpler, deterministic).

### 9.5 Hiding
```solidity
function hide(externalEuint8 encBox, bytes calldata proof) external onlyPhase(Hiding) onlyHider
```
1. `b = FHE.fromExternal(encBox, proof)`
2. **Range clamp without leaking:** `valid = FHE.lt(b, boxes)`, `b = FHE.select(valid, b, FHE.rem(b, boxes))`
3. If `!allowStacking`: oblivious collision resolution against already-hidden hiders:
   for each prior hider `j`: `clash = FHE.eq(b, posOf[j])`; on clash, `b = (b + 1) % boxes` applied obliviously; repeat up to H passes (O(H²), fine for H ≤ 15)
4. `posOf[me] = b`; `FHE.allowThis(b)`; `FHE.allow(b, msg.sender)` (the hider can confirm their final box)
5. `foundEnc[me] = FHE.asEbool(false)`; `hidden[me] = true`
6. Non-hiders by `hideDeadline` get an **encrypted random box** assigned (`FHE.rem(randEuint8(), boxes)`), so nobody can stall and nothing leaks.

### 9.6 Seeking — TARGETED
```solidity
function search(uint8 hiderSeat, uint8 box) external onlySeeker onlyPhase(Seeking)
```
The seeker's guess is **public**, since the seeker's own move isn't secret and making it public lets hiders react in move windows. (Config option: encrypted guesses if you want hiders blind too.)
1. `require(attemptsUsed < attempts && !foundPublic[hiderSeat] && box < boxes)`
2. `hit = FHE.eq(posOf[hiderSeat], FHE.asEuint8(box))`
3. `newHit = FHE.and(hit, FHE.not(foundEnc[hiderSeat]))`; `foundEnc[hiderSeat] = FHE.or(foundEnc[hiderSeat], hit)`
4. Store result; `FHE.allow(hit, seeker)`; also `FHE.allow(hit, players[hiderSeat])` (the hider knows they were caught)
5. **Public confirmation of hits:** make `hit` publicly decryptable → `confirmSearch(i, clear, proof)` sets `foundPublic` when true. Revealing a miss only says "hider h isn't in box b", which the seeker already knows privately. Config `publicMisses` decides whether misses get published (default: **no**, so other hiders can't learn cleared areas).
   - If misses stay private, request public decryption of `hit` only through a combined value: e.g. publish `FHE.select(hit, box, 255)` so a miss decrypts to 255 (no info beyond "miss").
6. `attemptsUsed++`; emit `Searched(i, hiderSeat, box)`
7. Every `proximityEvery` attempts (if enabled): compute `dist = min over unfound hiders of Manhattan(box, posOf[h])` (§9.8) and `FHE.allow(dist, seeker)`

### 9.7 Seeking — OPEN_BOX
```solidity
function openBox(uint8 box) external onlySeeker
```
`count = Σ_h FHE.select(FHE.and(FHE.eq(posOf[h], box), FHE.not(foundEnc[h])), 1, 0)` → allowed to the seeker only. The seeker learns *how many* are there, not who, and then needs targeted guesses to "tag" them. That is the HYBRID tension.

### 9.8 BoardLib — encrypted distance
```
bx = box % cols, by = box / cols                       // public
hx = FHE.rem(pos, cols), hy = FHE.div(pos, cols)        // enc (div/rem by plaintext supported)
dx = select(FHE.ge(hx, bx), hx - bx, bx - hx)
dy = same for y
dist = dx + dy
nearest = fold min over unfound h: select(found[h], 255, dist_h) → FHE.min
```

### 9.9 Moves
```solidity
function move(externalEuint8 encNewBox, bytes calldata proof) external onlyPhase(Moving) onlyHider
```
- `require(movesLeft[me] > 0)`; frozen if found (check `foundPublic`; also obliviously keep the old position if `foundEnc` is true: `posOf[me] = select(foundEnc[me], posOf[me], newB)`)
- Adjacent-only: `ok = FHE.le(manhattan(posOf[me], newB), 1)`; `posOf[me] = select(ok, newB, posOf[me])`. An illegal move silently fails (the hider can decrypt their pos to check)
- Moving windows open automatically after `moveEvery` seeker attempts and close at a deadline

### 9.10 End of round & reveal
Round ends when all hiders are found **or** attempts are exhausted **or** the turn timeout is hit (timeout = the seeker forfeits remaining attempts).
- Make all `posOf[*]` and `foundEnc[*]` publicly decryptable → `submitReveal(clears, proof)` (verify with `FHE.checkSignatures`)
- **Scoring**
  - Seeker: `+10 × found` `+ 2 × (attempts - attemptsUsed)` if all found
  - Hider: `+10` if never found, `+1 per seeker attempt survived` if found
- Next round: rotate seeker, reset positions, keep the cumulative score
- After the final round: pay out the stake pot by rank

### 9.11 Anti-griefing
| Case | Handling |
|---|---|
| Hider doesn't hide | Encrypted random box auto-assigned |
| Seeker idles | `turnTimeout` → `skipTurn()` by anyone burns an attempt |
| Too few players | Cancel + refund |
| Reveal not submitted | Anyone can submit the KMS-signed decryption |
| Front-running | Hider inputs are encrypted; seeker moves are public by design |

### 9.12 Events
`RoomCreated`, `Joined(seat)`, `SeekerChosen(seat)`, `Hid(seat)`, `Searched(idx, hider, box)`, `SearchConfirmed(idx, hit)`, `BoxOpened(idx, box)`, `MoveWindow(open/close)`, `Moved(seat)`, `RoundEnded(round)`, `Revealed(round)`, `Payout(player, amount)`

### 9.13 ACL matrix
| Ciphertext | Contract | Hider (owner) | Seeker | Other hiders | After reveal |
|---|---|---|---|---|---|
| `posOf[h]` | ✅ | ✅ | ❌ | ❌ | public |
| `hit` (targeted) | ✅ | ✅ (that hider) | ✅ | ❌ (hits public via confirm) | public |
| `count` (open box) | ✅ | ❌ | ✅ | ❌ | public |
| `dist` (proximity) | ✅ | ❌ | ✅ | ❌ | public |
| `foundEnc[h]` | ✅ | ✅ | ✅ | ❌ | public |

---

## 10. Frontend

> **🎨 Reminder: use a good-looking UI template. Board/grid + avatars + timer are must-have components.**

**Stack:** Next.js + TS, wagmi/viem, wallet kit, `@zama-fhe/relayer-sdk`, Zustand, Framer Motion (box-open animations), optional sound effects.

**Screens**
1. **Landing**: rules, create/join
2. **Create Room**: config (multiplier, mode, moves, stacking, attempts mode, rounds, stake) with a live preview of B and A
3. **Lobby**: seats, countdown, share link
4. **Seeker Reveal**: dramatic "who's it" spin animation
5. **Hiding (hider view)**: grid of boxes, tap to pick → encrypted client-side → "Hidden ✓", "Verify my box" (user-decrypt)
6. **Seeking (seeker view)**: grid, hider avatars to drag onto a box (targeted), "open box" button, attempts meter, private results overlay (decrypted), proximity heat hint, personal notes/marks on boxes
7. **Spectator/hider view during seeking**: public search log, found avatars, your own status, move button during windows
8. **Round Reveal**: all boxes flip to show who was where, path replay of moves, scores
9. **Leaderboard / match summary**

**Client crypto**
- `instance.createEncryptedInput(room, user).add8(box).encrypt()` → `hide(handle, proof)`
- User-decrypt for own position, search results, counts, distances
- Public decryption results come via contract events after `confirmSearch` / `submitReveal`

## 11. Architecture
```
[Next.js UI] ─wagmi─> [HideSeekFactory] ─clone─> [HideSeekRoom] ─uses─> BoardLib / SeekerSelector / PrizePool
     │                                                 │
     └─ relayer-sdk (encrypt, user-decrypt) ─> [Zama Relayer] ─> [KMS + Coprocessor]
                                                 public decrypt results → confirmSearch / submitReveal
Optional: indexer (Ponder/The Graph) for lobby + match history; keeper bot for timeouts & confirmations
```

## 12. Gas / limits
- Per search: O(1) targeted, O(H) open-box, O(H) proximity
- Per hide with no stacking: O(H²) worst case. Cap H at 15 and batch if needed
- Profile in mock mode, then on Sepolia; tune `maxPlayers` and `B` caps from the results

## 13. Testing
- Mock-mode unit tests: each phase, all modes, every revert
- ACL tests: seeker can't decrypt `posOf`; hider A can't decrypt hider B
- Property tests: counts match plaintext simulation over random boards; clamp and collision logic correct
- Leak tests: storage + events reveal no position before reveal (except confirmed hits)
- Timeout/griefing tests with time travel
- Sepolia E2E with 4–6 wallets plus a Playwright-scripted demo

## 14. Full scope / extensions (you decide what to cut)
- Multiple seekers (team vs team) with shared encrypted knowledge
- Decoys: hiders place an encrypted decoy box that counts as a "false positive" in open-box mode
- Traps: a hider-placed trap box costs the seeker 2 attempts if searched
- Power-ups: seeker "x-ray" (open 2×2 area count), hider "smoke" (blocks proximity once)
- Map themes with walls (impassable boxes) for adjacency moves
- Tournament mode across rooms with an ELO ladder
- Spectator predictions on public outcomes
- Replay NFT of the round's board

## 15. Demo script (3 min)
1. 5 players join → seeker spin
2. Hiders hide → Etherscan shows only ciphertext handles
3. Seeker tries to read storage/decrypt → ACL denial
4. Targeted miss (private) → open-box count → targeted hit (public confirmation)
5. Move window: a hider escapes using an adjacent move
6. Reveal flips all boxes, scores, payout

## 16. Success criteria
- No position observable before reveal except confirmed hits
- All modes working on Sepolia
- Polished, template-based UI

> ## ✅ Final reminder: grab a good-looking UI template and build all screens on top of it.
