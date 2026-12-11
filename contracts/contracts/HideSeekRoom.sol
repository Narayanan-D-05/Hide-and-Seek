// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, euint8, ebool, externalEuint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title HideSeekRoom — confidential hide & seek on Zama fhEVM.
/// @notice One room = one match (N players, `rounds` rounds, one seeker per round).
///         Hiding positions only ever exist as ciphertext until the round reveal.
/// @dev Deployed as an EIP-1167 clone by HideSeekFactory. Clones never run constructors, so
///      `initialize` wires the FHE coprocessor itself (ZamaEthereumConfig's constructor would not run).
contract HideSeekRoom {
    // ───────────────────────────── types ─────────────────────────────
    enum Phase {
        Joining,
        SeekerSelect,
        Hiding,
        Seeking,
        Moving,
        AwaitingReveal,
        Revealed,
        Finished,
        Cancelled
    }
    enum SearchMode {
        Targeted,
        OpenBox,
        Hybrid
    }
    enum AttemptMode {
        Formula,
        Fixed,
        Ratio
    }
    enum SeekerMode {
        Rotation,
        Random
    }
    enum Kind {
        Targeted,
        OpenBox,
        XRay,
        Skipped
    }

    struct Config {
        uint8 minPlayers; // >= 3
        uint8 maxPlayers; // <= 16
        uint8 boxMultiplier; // >= 2, default 3
        AttemptMode attemptMode;
        uint8 fixedAttempts;
        uint16 ratioBps; // for Ratio: attempts = ceil(B * ratioBps / 10000)
        SearchMode mode;
        SeekerMode seekerMode;
        bool proximityHints;
        uint8 proximityEvery; // every Nth attempt carries a proximity hint
        bool allowStacking;
        uint8 moveEvery; // 0 = no move windows
        bool adjacentMovesOnly;
        uint8 rounds;
        uint64 joinDeadline; // absolute timestamp
        uint32 hideDuration; // seconds after the round starts
        uint32 turnTimeout; // seconds per seeker attempt
        uint32 moveWindow; // seconds a move window stays open
        uint256 stake; // wei per player
    }

    struct SearchRecord {
        Kind kind;
        uint8 hider;
        uint8 box;
        uint64 at;
        ebool hit; // Targeted
        euint8 count; // OpenBox / XRay
        euint8 prox; // proximity hint (initialised only if hinted)
        bool hinted;
    }

    struct HiderResult {
        uint8 pos;
        bool found;
        uint8 foundAt; // 1-indexed attempt of first catch; 0 if never
    }

    // ───────────────────────────── constants ─────────────────────────────
    uint8 public constant MAX_PLAYERS = 16;
    uint8 public constant MAX_BOXES = 64;
    uint8 public constant MIN_BOXES = 6;
    uint32 public constant STALL_TIMEOUT = 2 days;

    // ───────────────────────────── errors ─────────────────────────────
    error AlreadyInitialized();
    error BadConfig();
    error WrongPhase(Phase have);
    error WrongStake();
    error AlreadyJoined();
    error RoomFull();
    error NotPlayer();
    error NotSeeker();
    error NotHider();
    error TooEarly();
    error TooLate();
    error BadArgument();
    error ModeDisabled();
    error NoAttemptsLeft();
    error AlreadyDone();
    error NothingToClaim();
    error TransferFailed();

    // ───────────────────────────── events ─────────────────────────────
    event RoomCreated(address indexed host, uint8 minPlayers, uint8 maxPlayers, uint256 stake);
    event Joined(address indexed player, uint8 seat);
    event JoiningClosed(uint8 players, uint8 boxes, uint8 cols, uint8 attempts, uint8 rounds);
    event SeekerRequested(bytes32 handle);
    event SeekerChosen(uint8 round, uint8 seat);
    event Hid(uint8 seat);
    event AutoHid(uint8 seat);
    event SeekingStarted(uint8 round);
    event Searched(uint16 idx, uint8 kind, uint8 hider, uint8 box, bool hinted);
    event MoveWindow(uint8 window, bool open);
    event Moved(uint8 seat);
    event Smoked(uint8 seat);
    event RoundEnded(uint8 round, uint8 attemptsUsed);
    event Revealed(uint8 round, uint8[] seats, uint8[] positions, bool[] found, uint8[] foundAt);
    event ScoreUpdated(uint8 seat, uint16 total);
    event Payout(address indexed player, uint256 amount);
    event Cancelled(string reason);

    // ───────────────────────────── storage ─────────────────────────────
    bool private _initialized;
    Config public cfg;
    address public host;
    Phase public phase;

    address[] public players;
    mapping(address => uint8) private _seatPlus1;

    uint8 public round; // current round index
    uint8 public totalRounds;
    uint8 public seekerSeat;
    uint8 public boxes;
    uint8 public cols;
    uint8 public attempts;
    uint8 public attemptsUsed;

    uint64 public hideDeadline;
    uint64 public turnDeadline;
    uint64 public moveDeadline;
    uint64 public stallDeadline;
    uint8 public moveWindowId;
    euint8 private _seekerHandle;
    bool public seekerRequested;

    uint8 public hiddenCount;
    mapping(uint8 => bool) public hidden;
    mapping(uint8 => euint8) private _pos;
    mapping(uint8 => euint8) private _px;
    mapping(uint8 => euint8) private _py;
    mapping(uint8 => ebool) private _found;
    mapping(uint8 => euint8) private _foundAt;
    euint8[] private _occ; // sorted occupied boxes (only when !allowStacking)

    mapping(uint8 => uint8) public movedInWindow; // seat -> window id (+0) last moved; 0 = never
    mapping(uint8 => bool) public smokeUsed;
    mapping(uint8 => bool) public smokeActive;
    bool public xrayUsed;

    mapping(uint16 => SearchRecord) private _searches; // key = round*256 + idx
    mapping(uint16 => HiderResult) public results; // key = round*16 + seat

    mapping(uint8 => uint16) public score;
    mapping(address => uint256) public claimable;
    bool public payoutsComputed;

    // ───────────────────────────── modifiers ─────────────────────────────
    modifier inPhase(Phase p) {
        if (phase != p) revert WrongPhase(phase);
        _;
    }

    modifier onlySeeker() {
        if (_seat(msg.sender) != seekerSeat) revert NotSeeker();
        _;
    }

    modifier onlyHider() {
        uint8 s = _seat(msg.sender);
        if (s == seekerSeat) revert NotHider();
        _;
    }

    // ───────────────────────────── init ─────────────────────────────
    constructor() {
        _initialized = true; // lock the implementation itself
    }

    function initialize(address host_, Config calldata c) external payable {
        if (_initialized) revert AlreadyInitialized();
        _initialized = true;
        // Clone storage has no coprocessor config: set it here (constructor of ZamaEthereumConfig never runs).
        FHE.setCoprocessor(ZamaConfig.getEthereumCoprocessorConfig());

        if (
            c.minPlayers < 3 ||
            c.maxPlayers > MAX_PLAYERS ||
            c.minPlayers > c.maxPlayers ||
            c.boxMultiplier < 2 ||
            c.rounds == 0 ||
            c.joinDeadline <= block.timestamp ||
            c.hideDuration == 0 ||
            c.turnTimeout == 0 ||
            (c.proximityHints && c.proximityEvery == 0) ||
            (c.moveEvery > 0 && c.moveWindow == 0) ||
            (c.attemptMode == AttemptMode.Fixed && c.fixedAttempts == 0) ||
            (c.attemptMode == AttemptMode.Ratio && (c.ratioBps == 0 || c.ratioBps > 10000)) ||
            uint8(c.mode) > uint8(SearchMode.Hybrid) ||
            uint8(c.attemptMode) > uint8(AttemptMode.Ratio) ||
            uint8(c.seekerMode) > uint8(SeekerMode.Random)
        ) revert BadConfig();
        if (msg.value != c.stake) revert WrongStake();

        cfg = c;
        host = host_;
        phase = Phase.Joining;
        _join(host_);
        emit RoomCreated(host_, c.minPlayers, c.maxPlayers, c.stake);
    }

    // ───────────────────────────── joining ─────────────────────────────
    function join() external payable inPhase(Phase.Joining) {
        if (block.timestamp >= cfg.joinDeadline) revert TooLate();
        if (msg.value != cfg.stake) revert WrongStake();
        if (players.length >= cfg.maxPlayers) revert RoomFull();
        _join(msg.sender);
    }

    function _join(address p) private {
        if (_seatPlus1[p] != 0) revert AlreadyJoined();
        players.push(p);
        _seatPlus1[p] = uint8(players.length);
        emit Joined(p, uint8(players.length - 1));
    }

    /// @notice Anyone can close joining once the room is full, or the deadline passed with enough players.
    function closeJoining() external inPhase(Phase.Joining) {
        uint8 n = uint8(players.length);
        bool full = n == cfg.maxPlayers;
        if (!full && block.timestamp < cfg.joinDeadline) revert TooEarly();
        if (n < cfg.minPlayers) revert BadArgument(); // use cancelUnderfilled()

        uint8 h = n - 1;
        uint256 b = uint256(cfg.boxMultiplier) * h;
        if (b < MIN_BOXES) b = MIN_BOXES;
        if (b > MAX_BOXES) b = MAX_BOXES;
        boxes = uint8(b);
        cols = _ceilSqrt(uint8(b));

        uint256 a;
        if (cfg.attemptMode == AttemptMode.Formula) a = h + (b - h) / 2;
        else if (cfg.attemptMode == AttemptMode.Fixed) a = cfg.fixedAttempts;
        else a = (b * cfg.ratioBps + 9999) / 10000;
        if (a == 0) a = 1;
        if (a > 250) a = 250;
        attempts = uint8(a);

        totalRounds = cfg.rounds > n ? n : cfg.rounds;
        emit JoiningClosed(n, boxes, cols, attempts, totalRounds);

        if (cfg.seekerMode == SeekerMode.Rotation) {
            _startRound(0);
        } else {
            phase = Phase.SeekerSelect;
            stallDeadline = uint64(block.timestamp) + STALL_TIMEOUT;
        }
    }

    function cancelUnderfilled() external inPhase(Phase.Joining) {
        if (block.timestamp < cfg.joinDeadline) revert TooEarly();
        if (players.length >= cfg.minPlayers) revert BadArgument();
        _cancel("underfilled");
    }

    // ───────────────────────────── seeker selection ─────────────────────────────
    /// @notice Random mode: draws an encrypted random seat and makes it publicly decryptable.
    function requestSeeker() external inPhase(Phase.SeekerSelect) {
        if (seekerRequested) revert AlreadyDone();
        seekerRequested = true;
        euint8 r = FHE.rem(FHE.randEuint8(), uint8(players.length));
        FHE.allowThis(r);
        FHE.makePubliclyDecryptable(r);
        _seekerHandle = r;
        emit SeekerRequested(FHE.toBytes32(r));
    }

    /// @notice Submit the KMS-signed public decryption of the seeker handle (anyone can).
    function submitSeeker(bytes calldata abiCleartext, bytes calldata proof) external inPhase(Phase.SeekerSelect) {
        if (!seekerRequested) revert TooEarly();
        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(_seekerHandle);
        FHE.checkSignatures(handles, abiCleartext, proof);
        if (abiCleartext.length != 32) revert BadArgument();
        uint256 seat = abi.decode(abiCleartext, (uint256));
        if (seat >= players.length) revert BadArgument();
        _startRound(uint8(seat));
    }

    // ───────────────────────────── round start ─────────────────────────────
    function _startRound(uint8 seeker) private {
        seekerSeat = seeker;
        attemptsUsed = 0;
        hiddenCount = 0;
        xrayUsed = false;
        delete _occ;
        uint8 n = uint8(players.length);
        for (uint8 s = 0; s < n; s++) {
            hidden[s] = false;
            smokeUsed[s] = false;
            smokeActive[s] = false;
            movedInWindow[s] = 0;
            _pos[s] = euint8.wrap(0);
            _px[s] = euint8.wrap(0);
            _py[s] = euint8.wrap(0);
            _found[s] = ebool.wrap(0);
            _foundAt[s] = euint8.wrap(0);
        }
        moveWindowId = 0;
        _touch();
        phase = Phase.Hiding;
        hideDeadline = uint64(block.timestamp) + cfg.hideDuration;
        emit SeekerChosen(round, seeker);
    }

    // ───────────────────────────── hiding ─────────────────────────────
    function hide(externalEuint8 encBox, bytes calldata proof) external inPhase(Phase.Hiding) onlyHider {
        uint8 s = _seat(msg.sender);
        if (hidden[s]) revert AlreadyDone();
        if (block.timestamp >= hideDeadline) revert TooLate();
        _place(s, FHE.fromExternal(encBox, proof));
        emit Hid(s);
    }

    /// @notice After the hide deadline anyone can assign an encrypted random box to hiders that stalled.
    function autoHide(uint8[] calldata seats) external inPhase(Phase.Hiding) {
        if (block.timestamp < hideDeadline) revert TooEarly();
        for (uint256 i = 0; i < seats.length; i++) {
            uint8 s = seats[i];
            if (s >= players.length || s == seekerSeat || hidden[s]) revert BadArgument();
            _place(s, FHE.randEuint8());
            emit AutoHid(s);
            if (phase != Phase.Hiding) break;
        }
    }

    function _place(uint8 s, euint8 b) private {
        b = FHE.rem(b, boxes); // clamp into [0, boxes) without leaking validity
        if (!cfg.allowStacking) b = _resolveCollision(b);

        euint8 px = FHE.rem(b, cols);
        euint8 py = FHE.div(b, cols);
        // Initial "not found"/0 must NOT be trivial-encrypted constants: constants share one handle across
        // hiders, and public decryption de-duplicates handles. Deriving them from the (unique) position handle
        // keeps every reveal handle distinct.
        ebool f = FHE.ne(b, b);
        euint8 fa = FHE.sub(b, b);
        _pos[s] = b;
        _px[s] = px;
        _py[s] = py;
        _found[s] = f;
        _foundAt[s] = fa;
        FHE.allowThis(b);
        FHE.allowThis(px);
        FHE.allowThis(py);
        FHE.allowThis(f);
        FHE.allowThis(fa);
        FHE.allow(b, players[s]); // hider may verify their final box
        FHE.allow(f, players[s]);
        hidden[s] = true;
        hiddenCount++;
        _touch();
        if (hiddenCount == players.length - 1) _beginSeeking();
    }

    /// @dev Oblivious collision resolution. Keeps `b` if free, otherwise the (b mod F)-th free box where
    ///      F = boxes - occupied. Uses the rank identity: with sorted occupied p_0<p_1<.., the m-th free box is
    ///      m + #{ j : p_j - j <= m }. All terms are independent => shallow circuit (no O(H^2) chain).
    function _resolveCollision(euint8 b) private returns (euint8) {
        uint256 k = _occ.length;
        euint8 q = b;
        if (k > 0) {
            ebool clash = FHE.eq(b, _occ[0]);
            for (uint256 j = 1; j < k; j++) clash = FHE.or(clash, FHE.eq(b, _occ[j]));

            euint8 m = FHE.rem(b, uint8(boxes - k));
            euint8 fb = m;
            for (uint256 j = 0; j < k; j++) {
                ebool le = FHE.le(FHE.sub(_occ[j], uint8(j)), m);
                fb = FHE.add(fb, FHE.asEuint8(le));
            }
            q = FHE.select(clash, fb, b);
        }
        // oblivious sorted insertion of q
        euint8 cur = q;
        for (uint256 j = 0; j < k; j++) {
            euint8 x = _occ[j];
            euint8 lo = FHE.min(x, cur);
            cur = FHE.max(x, cur);
            FHE.allowThis(lo);
            _occ[j] = lo;
        }
        FHE.allowThis(cur);
        _occ.push(cur);
        return q;
    }

    function _beginSeeking() private {
        _touch();
        phase = Phase.Seeking;
        turnDeadline = uint64(block.timestamp) + cfg.turnTimeout;
        emit SeekingStarted(round);
    }

    // ───────────────────────────── seeking ─────────────────────────────
    /// @notice Targeted guess "hider `hiderSeat` is in `box`". The guess is public; the result is private.
    function search(uint8 hiderSeat, uint8 box) external inPhase(Phase.Seeking) onlySeeker {
        if (cfg.mode == SearchMode.OpenBox) revert ModeDisabled();
        if (attemptsUsed >= attempts) revert NoAttemptsLeft();
        if (hiderSeat >= players.length || hiderSeat == seekerSeat || box >= boxes) revert BadArgument();

        uint16 idx = attemptsUsed;
        SearchRecord storage r = _searches[_key(idx)];
        r.kind = Kind.Targeted;
        r.hider = hiderSeat;
        r.box = box;
        r.at = uint64(block.timestamp);

        ebool hit = FHE.eq(_pos[hiderSeat], box);
        _markFound(hiderSeat, hit, idx);
        r.hit = hit;
        FHE.allowThis(hit);
        FHE.allow(hit, msg.sender);
        FHE.allow(hit, players[hiderSeat]);

        bool hinted = _maybeHint(r, box, idx);
        emit Searched(idx, uint8(Kind.Targeted), hiderSeat, box, hinted);
        _afterAttempt();
    }

    /// @notice Open a box. Seeker privately learns how many unfound hiders are there (not who).
    ///         In pure OpenBox mode the hiders in the box are also tagged (found).
    function openBox(uint8 box) external inPhase(Phase.Seeking) onlySeeker {
        if (cfg.mode == SearchMode.Targeted) revert ModeDisabled();
        if (attemptsUsed >= attempts) revert NoAttemptsLeft();
        if (box >= boxes) revert BadArgument();

        uint16 idx = attemptsUsed;
        SearchRecord storage r = _searches[_key(idx)];
        r.kind = Kind.OpenBox;
        r.box = box;
        r.at = uint64(block.timestamp);

        euint8 count = FHE.asEuint8(0);
        bool tag = cfg.mode == SearchMode.OpenBox;
        uint8 n = uint8(players.length);
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            ebool inBox = FHE.eq(_pos[s], box);
            ebool counted = FHE.and(inBox, FHE.not(_found[s]));
            count = FHE.add(count, FHE.asEuint8(counted));
            if (tag) _markFound(s, inBox, idx);
        }
        r.count = count;
        FHE.allowThis(count);
        FHE.allow(count, msg.sender);

        bool hinted = _maybeHint(r, box, idx);
        emit Searched(idx, uint8(Kind.OpenBox), 0, box, hinted);
        _afterAttempt();
    }

    /// @notice Power-up (once per round, costs one attempt): count unfound hiders in the 2x2 area whose
    ///         top-left corner is column `x`, row `y`.
    function xray(uint8 x, uint8 y) external inPhase(Phase.Seeking) onlySeeker {
        if (xrayUsed) revert AlreadyDone();
        if (attemptsUsed >= attempts) revert NoAttemptsLeft();
        if (x >= cols || uint16(y) * cols >= boxes) revert BadArgument();
        xrayUsed = true;

        uint16 idx = attemptsUsed;
        SearchRecord storage r = _searches[_key(idx)];
        r.kind = Kind.XRay;
        r.box = y * cols + x;
        r.at = uint64(block.timestamp);

        euint8 count = FHE.asEuint8(0);
        uint8 n = uint8(players.length);
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            ebool inX = FHE.and(FHE.ge(_px[s], x), FHE.le(_px[s], x + 1));
            ebool inY = FHE.and(FHE.ge(_py[s], y), FHE.le(_py[s], y + 1));
            ebool counted = FHE.and(FHE.and(inX, inY), FHE.not(_found[s]));
            count = FHE.add(count, FHE.asEuint8(counted));
        }
        r.count = count;
        FHE.allowThis(count);
        FHE.allow(count, msg.sender);
        emit Searched(idx, uint8(Kind.XRay), 0, r.box, false);
        _afterAttempt();
    }

    /// @notice Seeker ends the round early (the contract cannot know "all found": that is encrypted).
    function endSeeking() external inPhase(Phase.Seeking) onlySeeker {
        _endSeeking();
    }

    /// @notice Seeker idle past `turnTimeout`: anyone burns one attempt.
    function skipTurn() external inPhase(Phase.Seeking) {
        if (block.timestamp <= turnDeadline) revert TooEarly();
        uint16 idx = attemptsUsed;
        SearchRecord storage r = _searches[_key(idx)];
        r.kind = Kind.Skipped;
        r.at = uint64(block.timestamp);
        emit Searched(idx, uint8(Kind.Skipped), 0, 0, false);
        _afterAttempt();
    }

    function _markFound(uint8 s, ebool hit, uint16 idx) private {
        ebool wasFound = _found[s];
        ebool isNew = FHE.and(hit, FHE.not(wasFound));
        euint8 fa = FHE.select(isNew, FHE.asEuint8(uint8(idx + 1)), _foundAt[s]);
        ebool nf = FHE.or(wasFound, hit);
        _foundAt[s] = fa;
        _found[s] = nf;
        FHE.allowThis(fa);
        FHE.allowThis(nf);
        FHE.allow(nf, players[s]); // a hider can always check whether they were caught
    }

    function _maybeHint(SearchRecord storage r, uint8 box, uint16 idx) private returns (bool) {
        if (!cfg.proximityHints || (idx + 1) % cfg.proximityEvery != 0) return false;
        euint8 d = _proximity(box);
        r.prox = d;
        r.hinted = true;
        FHE.allowThis(d);
        FHE.allow(d, msg.sender);
        return true;
    }

    /// @dev Manhattan distance from `box` to the nearest unfound, non-smoked hider (255 = none).
    function _proximity(uint8 box) private returns (euint8 best) {
        uint8 bx = box % cols;
        uint8 by = box / cols;
        best = FHE.asEuint8(255);
        uint8 n = uint8(players.length);
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            if (smokeActive[s]) {
                smokeActive[s] = false; // smoke is consumed by the next hint
                continue;
            }
            euint8 dx = FHE.sub(FHE.max(_px[s], bx), FHE.min(_px[s], bx));
            euint8 dy = FHE.sub(FHE.max(_py[s], by), FHE.min(_py[s], by));
            euint8 d = FHE.select(_found[s], FHE.asEuint8(255), FHE.add(dx, dy));
            best = FHE.min(best, d);
        }
    }

    function _afterAttempt() private {
        _touch();
        attemptsUsed++;
        if (attemptsUsed >= attempts) {
            _endSeeking();
        } else if (cfg.moveEvery > 0 && attemptsUsed % cfg.moveEvery == 0) {
            phase = Phase.Moving;
            moveWindowId++;
            moveDeadline = uint64(block.timestamp) + cfg.moveWindow;
            emit MoveWindow(moveWindowId, true);
        } else {
            turnDeadline = uint64(block.timestamp) + cfg.turnTimeout;
        }
    }

    // ───────────────────────────── power-up: smoke ─────────────────────────────
    /// @notice Hider power-up (once per round): the next proximity hint ignores this hider.
    function useSmoke() external onlyHider {
        if (phase != Phase.Seeking && phase != Phase.Moving) revert WrongPhase(phase);
        if (!cfg.proximityHints) revert ModeDisabled();
        uint8 s = _seat(msg.sender);
        if (smokeUsed[s]) revert AlreadyDone();
        smokeUsed[s] = true;
        smokeActive[s] = true;
        emit Smoked(s);
    }

    // ───────────────────────────── moves ─────────────────────────────
    function move(externalEuint8 encNewBox, bytes calldata proof) external inPhase(Phase.Moving) onlyHider {
        uint8 s = _seat(msg.sender);
        if (block.timestamp >= moveDeadline) revert TooLate();
        if (movedInWindow[s] == moveWindowId) revert AlreadyDone();
        movedInWindow[s] = moveWindowId;

        euint8 nb = FHE.rem(FHE.fromExternal(encNewBox, proof), boxes);
        euint8 nx = FHE.rem(nb, cols);
        euint8 ny = FHE.div(nb, cols);

        ebool ok = FHE.not(_found[s]); // found hiders are frozen
        if (cfg.adjacentMovesOnly) {
            euint8 ddx = FHE.sub(FHE.max(nx, _px[s]), FHE.min(nx, _px[s]));
            euint8 ddy = FHE.sub(FHE.max(ny, _py[s]), FHE.min(ny, _py[s]));
            ok = FHE.and(ok, FHE.le(FHE.add(ddx, ddy), 1));
        }
        if (!cfg.allowStacking) {
            uint8 n = uint8(players.length);
            for (uint8 o = 0; o < n; o++) {
                if (o == s || o == seekerSeat) continue;
                ok = FHE.and(ok, FHE.ne(nb, _pos[o]));
            }
        }
        euint8 p = FHE.select(ok, nb, _pos[s]);
        euint8 px = FHE.select(ok, nx, _px[s]);
        euint8 py = FHE.select(ok, ny, _py[s]);
        _pos[s] = p;
        _px[s] = px;
        _py[s] = py;
        FHE.allowThis(p);
        FHE.allowThis(px);
        FHE.allowThis(py);
        FHE.allow(p, msg.sender);
        _touch();
        emit Moved(s);
    }

    function closeMoveWindow() external inPhase(Phase.Moving) {
        if (block.timestamp < moveDeadline) revert TooEarly();
        _touch();
        phase = Phase.Seeking;
        turnDeadline = uint64(block.timestamp) + cfg.turnTimeout;
        emit MoveWindow(moveWindowId, false);
    }

    // ───────────────────────────── end of round & reveal ─────────────────────────────
    function _endSeeking() private {
        phase = Phase.AwaitingReveal;
        stallDeadline = uint64(block.timestamp) + STALL_TIMEOUT;
        uint8 n = uint8(players.length);
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            FHE.makePubliclyDecryptable(_pos[s]);
            FHE.makePubliclyDecryptable(_found[s]);
            FHE.makePubliclyDecryptable(_foundAt[s]);
        }
        emit RoundEnded(round, attemptsUsed);
    }

    /// @notice Handles to publicly decrypt for the reveal, in the exact order `submitReveal` expects:
    ///         for each hider seat ascending: pos, found, foundAt.
    function revealHandles() public view returns (bytes32[] memory h) {
        uint8 n = uint8(players.length);
        h = new bytes32[]((n - 1) * 3);
        uint256 i;
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            h[i++] = FHE.toBytes32(_pos[s]);
            h[i++] = FHE.toBytes32(_found[s]);
            h[i++] = FHE.toBytes32(_foundAt[s]);
        }
    }

    /// @notice Anyone may submit the KMS-signed decryption of `revealHandles()`.
    function submitReveal(bytes calldata abiCleartexts, bytes calldata proof) external inPhase(Phase.AwaitingReveal) {
        uint8 n = uint8(players.length);
        uint8 h = n - 1;
        if (abiCleartexts.length != uint256(h) * 96) revert BadArgument();
        FHE.checkSignatures(revealHandles(), abiCleartexts, proof);

        uint8[] memory seats = new uint8[](h);
        uint8[] memory poss = new uint8[](h);
        bool[] memory fnd = new bool[](h);
        uint8[] memory fat = new uint8[](h);
        uint8 foundCount;
        uint256 w;
        for (uint8 s = 0; s < n; s++) {
            if (s == seekerSeat) continue;
            uint8 i = s < seekerSeat ? s : s - 1;
            w = i;
            seats[i] = s;
            poss[i] = uint8(_word(abiCleartexts, w * 3));
            fnd[i] = _word(abiCleartexts, w * 3 + 1) != 0;
            fat[i] = uint8(_word(abiCleartexts, w * 3 + 2));
            if (fnd[i]) {
                foundCount++;
                // hider caught: +1 per seeker attempt survived
                score[s] += fat[i] > 0 ? uint16(fat[i] - 1) : 0;
            } else {
                score[s] += 10; // never found
            }
            results[uint16(round) * 16 + s] = HiderResult(poss[i], fnd[i], fat[i]);
        }
        uint16 seekerPts = uint16(foundCount) * 10;
        if (foundCount == h) seekerPts += 2 * uint16(attempts - attemptsUsed);
        score[seekerSeat] += seekerPts;

        for (uint8 s = 0; s < n; s++) emit ScoreUpdated(s, score[s]);
        emit Revealed(round, seats, poss, fnd, fat);

        if (round + 1 < totalRounds) {
            phase = Phase.Revealed;
        } else {
            _finalize();
        }
    }

    function _word(bytes calldata d, uint256 i) private pure returns (uint256 v) {
        assembly {
            v := calldataload(add(d.offset, mul(i, 32)))
        }
    }

    /// @notice Anyone starts the next round after a reveal; the seeker rotates.
    function startNextRound() external inPhase(Phase.Revealed) {
        round++;
        _startRound(uint8((seekerSeat + 1) % players.length));
    }

    // ───────────────────────────── payouts ─────────────────────────────
    function _finalize() private {
        phase = Phase.Finished;
        uint256 pot = cfg.stake * players.length;
        if (pot == 0 || payoutsComputed) return;
        payoutsComputed = true;

        uint8 n = uint8(players.length);
        uint8[] memory order = new uint8[](n);
        for (uint8 i = 0; i < n; i++) order[i] = i;
        // insertion sort by score desc, ties -> lower seat (stable)
        for (uint8 i = 1; i < n; i++) {
            uint8 cur = order[i];
            uint8 j = i;
            while (j > 0 && score[order[j - 1]] < score[cur]) {
                order[j] = order[j - 1];
                j--;
            }
            order[j] = cur;
        }
        uint16[3] memory bps = [uint16(5000), 3000, 2000];
        uint256 paid;
        for (uint8 r = 0; r < 3; r++) {
            uint256 amt = (pot * bps[r]) / 10000;
            claimable[players[order[r]]] += amt;
            paid += amt;
            emit Payout(players[order[r]], amt);
        }
        if (pot > paid) claimable[players[order[0]]] += pot - paid; // rounding dust
    }

    function withdraw() external {
        uint256 amt = claimable[msg.sender];
        if (amt == 0) revert NothingToClaim();
        claimable[msg.sender] = 0;
        (bool ok, ) = msg.sender.call{value: amt}("");
        if (!ok) revert TransferFailed();
    }

    // ───────────────────────────── failsafe ─────────────────────────────
    /// @notice If the reveal (or random seeker) is not submitted within STALL_TIMEOUT, refund every stake.
    function cancelStalled() external {
        // any in-progress phase can be refunded once nothing has happened for STALL_TIMEOUT
        if (phase < Phase.SeekerSelect || phase > Phase.Revealed) revert WrongPhase(phase);
        if (block.timestamp < stallDeadline) revert TooEarly();
        _cancel("stalled");
    }

    function _touch() private {
        stallDeadline = uint64(block.timestamp) + STALL_TIMEOUT;
    }

    function _cancel(string memory reason) private {
        phase = Phase.Cancelled;
        uint256 st = cfg.stake;
        if (st > 0) for (uint256 i = 0; i < players.length; i++) claimable[players[i]] += st;
        emit Cancelled(reason);
    }

    // ───────────────────────────── views ─────────────────────────────
    function playerCount() external view returns (uint256) {
        return players.length;
    }

    function seatOf(address p) public view returns (uint8) {
        uint8 s = _seatPlus1[p];
        if (s == 0) revert NotPlayer();
        return s - 1;
    }

    function isPlayer(address p) external view returns (bool) {
        return _seatPlus1[p] != 0;
    }

    /// @notice Ciphertext handles of a search result (seeker/hider can user-decrypt per the ACL).
    function getSearch(
        uint8 rnd,
        uint8 idx
    )
        external
        view
        returns (Kind kind, uint8 hider, uint8 box, uint64 at, bytes32 hit, bytes32 count, bytes32 prox, bool hinted)
    {
        SearchRecord storage r = _searches[uint16(rnd) * 256 + idx];
        return (
            r.kind,
            r.hider,
            r.box,
            r.at,
            FHE.toBytes32(r.hit),
            FHE.toBytes32(r.count),
            FHE.toBytes32(r.prox),
            r.hinted
        );
    }

    /// @notice Handles for the caller-facing decrypts of a hider's own state.
    function getHiderHandles(uint8 seat) external view returns (bytes32 pos, bytes32 found) {
        return (FHE.toBytes32(_pos[seat]), FHE.toBytes32(_found[seat]));
    }

    function seekerHandle() external view returns (bytes32) {
        return FHE.toBytes32(_seekerHandle);
    }

    function _seat(address p) private view returns (uint8) {
        uint8 s = _seatPlus1[p];
        if (s == 0) revert NotPlayer();
        return s - 1;
    }

    function _key(uint16 idx) private view returns (uint16) {
        return uint16(round) * 256 + idx;
    }

    function _ceilSqrt(uint8 x) private pure returns (uint8 r) {
        while (uint16(r) * r < x) r++;
    }
}
