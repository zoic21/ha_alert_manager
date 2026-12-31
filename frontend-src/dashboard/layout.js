// The measured width is the host's content box, independent of the current
// layout. Switching to the band must never change the threshold back.
export const TILE_HEIGHT = 56;
export const TILE_GAP = 12;
export const STACK_WIDTH = 520;
export const OVERFLOW_WIDTH = 64;
const TILE_WIDTH = 220;
const BAND_ITEM_WIDTH = 183;

export function dashboardLayout(width, count, limit, startup = false) {
  const maximum = Math.min(count, limit);
  const reserved = startup ? OVERFLOW_WIDTH + TILE_GAP : 0;
  const band = width > 0 && count > 1
    && count * TILE_WIDTH + (count - 1) * TILE_GAP + reserved > width;
  if (!band) return { band, visible: maximum };
  if (width <= STACK_WIDTH) return { band, visible: Math.min(maximum, 3) };

  // Only reserve a place for +N if the cap or the available space needs it.
  const overflow = startup || count > maximum || count * BAND_ITEM_WIDTH > width;
  const space = width - (overflow ? OVERFLOW_WIDTH : 0);
  return { band, visible: Math.min(maximum, Math.floor(space / BAND_ITEM_WIDTH)) };
}
