import { RoomView } from "@/components/room/RoomView";
import type { Address } from "viem";

export default async function RoomPage({ params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  return <RoomView address={address as Address} />;
}
