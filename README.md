# Hide & Seek, confidential

A hide-and-seek game on Zama fhEVM. Every hiding spot is ciphertext on-chain until the round ends. One seeker gets a limited number of guesses, and only the seeker can decrypt each answer.

- `contracts/`: Solidity contracts, deploy and end-to-end scripts for Sepolia. [Details](contracts/README.md)
- `frontend/`: Next.js app with a Three.js landing page and the full game UI. [Details](frontend/README.md)
- `PRD-Hide-and-Seek.md`: the original product spec. `PLAN.md`: what was built, what was verified, what is open.

Everything is tested against the real Sepolia deployment: real transactions, the real Zama relayer and key service. Run logs are in `contracts/evidence/`.

## Quick start

```bash
# contracts (optional: the app already points at the deployed factory)
cd contracts && npm install && npx hardhat compile

# app
cd frontend && npm install && npm run dev      # http://localhost:3000
```

## Secrets

No secret is committed. `.env` files are git-ignored; `contracts/.env.example` shows what is needed (a throwaway wallet mnemonic and an RPC URL). Use test wallets only.

## Deploying the app (Vercel)

Set the project's Root Directory to `frontend`. Recommended environment variables: `NEXT_PUBLIC_SEPOLIA_RPC` (a dedicated Sepolia RPC) and `NEXT_PUBLIC_SITE_URL`. Dev-wallet code is not included in production builds.

## License

Contracts are BSD-3-Clause-Clear (see `contracts/LICENSE`).
