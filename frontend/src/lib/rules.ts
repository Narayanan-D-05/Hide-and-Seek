/** Mirrors HideSeekRoom.closeJoining: boxes and attempts for a given player count. */
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export function preview(players: number, mult: number, attemptMode: number, fixed: number, ratioPct: number) {
  const h = players - 1;
  const b = clamp(mult * h, 6, 64);
  let a = attemptMode === 0 ? h + Math.floor((b - h) / 2) : attemptMode === 1 ? fixed : Math.ceil((b * ratioPct) / 100);
  a = clamp(a || 1, 1, 250);
  return { boxes: b, attempts: a, cols: Math.ceil(Math.sqrt(b)) };
}

