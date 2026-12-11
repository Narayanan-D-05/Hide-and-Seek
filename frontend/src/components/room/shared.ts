import type { Hex } from "viem";
import type { RoomData } from "@/lib/game";
import type { useAction } from "@/components/ui";

export interface Ctx {
  room: RoomData;
  me?: `0x${string}`;
  seat: number;          // -1 when the wallet is not in the room
  isSeeker: boolean;
  isHider: boolean;
  act: ReturnType<typeof useAction>;
  refresh: () => Promise<unknown>;
}
export const lc = (h: Hex | string) => h.toLowerCase();
export const ZERO = /^0x0+$/;
