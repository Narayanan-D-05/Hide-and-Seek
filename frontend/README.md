# Hide & Seek: frontend

Next.js 16 app for the confidential hide-and-seek game on Zama fhEVM (Sepolia). Everything on screen is read from, or sent to, the deployed contracts. There is no mock data.

## Run

```bash
npm install
npm run dev        # regenerates src/lib/generated/contracts.ts from ../contracts first
npm run build && npm start
```

`npm run gen` rebuilds the ABI and the factory address from `../contracts/artifacts` and `../contracts/deployments/sepolia.json`. Nothing is copied by hand.

Optional environment (`.env.local`):

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SEPOLIA_RPC` | A dedicated Sepolia RPC. The free public ones work but serve slightly stale reads, which the app retries around. |
| `NEXT_PUBLIC_SITE_URL` | Absolute URL for social previews. |
| `NEXT_PUBLIC_DEV_WALLETS=1` and `DEV_KEYS_FILE` | `npm run dev` only: shows a "Dev key" box and a picker for throwaway keys listed in a JSON file. Without both, `/api/dev-wallets` returns 404. |

Dev wallets only exist in `npm run dev`. A production build (`npm run build`) removes the key panel and the `/api/dev-wallets` route no matter what is in `.env.local`.

## Screens

| Route | What it does |
|---|---|
| `/` | Landing page with a Three.js scene (hairline crates, one beam). Static poster for reduced motion or no WebGL. Room count is read live from the factory. |
| `/play` | Rooms from the factory, with players, phase and stake. |
| `/create` | Room settings with a live preview of boxes and attempts, same formulas as the contract. |
| `/room/[address]` | The whole game, driven by the room's phase: lobby, seeker draw, hiding, seeking, move windows, reveal, results, withdraw. |

Every permissionless step is offered to whoever is connected, because nothing else will do it: close joining, draw and reveal the seeker, auto-hide, skip an idle turn, close a move window, reveal the round, start the next round, cancel a stalled room.

## How privacy works in the browser

- Hiding spots and moves are encrypted client-side with the Zama relayer SDK before they are sent. The SDK (WASM) loads only when a player first needs it, never on the landing page.
- Results are decrypted with user decryption. The wallet signs once per room per browser session; the keypair and signature are cached in `sessionStorage`.
- The seeker draw and the end-of-round reveal use public decryption, and the contract verifies the key service's signature on-chain.
- Time-gated buttons appear 13 seconds after the local deadline, because the latest Sepolia block can trail the browser clock.

## Design

Hallmark theme "Darkroom" (print-black ground, hairline Sofia Sans Extra Condensed over Barlow, zero radius, one amber beam), with the Astryx design system for the theme provider, toasts and dialogs. `npx hallmark` lint: `node .claude/skills/hallmark/scripts/sloplint.mjs src --genre atmospheric --scope page`.
