// Home Assistant cards can be shorter than their contents until Lit projects
// their slots. Retry a clamped position once, without undoing a later scroll.
export function restoreListScroll(scroller, top) {
  if (!scroller || !top) return;
  scroller.scrollTop = top;
  const clamped = scroller.scrollTop;
  if (clamped === top) return;
  globalThis.requestAnimationFrame?.(() => {
    if (scroller.isConnected && scroller.scrollTop === clamped) scroller.scrollTop = top;
  });
}
