import { readFileSync } from "node:fs";

/**
 * Dev only: lists throwaway test wallets from a local file so several wallets can be driven in several tabs
 * without pasting keys. Disabled (404) in production builds, and in dev unless NEXT_PUBLIC_DEV_WALLETS=1 and
 * DEV_KEYS_FILE are both set, so a deployed build never serves keys.
 */
export const dynamic = "force-dynamic";
const enabled = () => process.env.NODE_ENV !== "production" && process.env.NEXT_PUBLIC_DEV_WALLETS === "1" && !!process.env.DEV_KEYS_FILE;
const load = () => JSON.parse(readFileSync(process.env.DEV_KEYS_FILE!, "utf8")) as { i: number; address: string; key: string }[];

export async function GET(req: Request) {
  if (!enabled()) return new Response("Not found", { status: 404 });
  const idx = new URL(req.url).searchParams.get("i");
  const all = load();
  if (idx === null) return Response.json(all.map(({ i, address }) => ({ i, address })));
  const w = all.find((x) => String(x.i) === idx);
  return w ? Response.json({ key: w.key }) : new Response("Not found", { status: 404 });
}
