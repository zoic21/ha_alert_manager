export function liveSignature(active) {
  const heights = [4,5,7,9,13,17,21,20,18,16,15,17,21,26,31,34,32,28,21,16,12,10,9,10,8,6,4];
  return `<span class="am-bars am-signature" aria-hidden="true">${heights.map((height, i) =>
    `<i style="height:${active ? height : 4}px;transform:translateY(${active ? Math.sin(i / 2.7) * 3 : 0}px)"></i>`).join("")}</span>`;
}
