// The measured width is the host's content box, independent of the current
// layout. Switching to the band must never change the threshold back.
export const TILE_HEIGHT = 56;
export const TILE_GAP = 12;
export const STACK_WIDTH = 520;
export const OVERFLOW_WIDTH = 64;
const TILE_WIDTH = 220;

export function dashboardLayout(width, count, limit, startup = false) {
  const reserved = startup ? OVERFLOW_WIDTH + TILE_GAP : 0;
  const band = width > 0 && count > 1
    && count * TILE_WIDTH + (count - 1) * TILE_GAP + reserved > width;
  return { band, visible: band ? count : Math.min(count, limit) };
}
