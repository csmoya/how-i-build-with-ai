export function simple(a) {
  return a + 1;
}
export function branchy(a, b) {
  if (a && b) return 1;
  if (a || b) return 2;
  return a ?? b ? 3 : 4;
}
export function looped(list) {
  let n = 0;
  for (const x of list) {
    switch (x) {
      case 1: n += 1; break;
      case 2: n += 2; break;
      default: n += 0;
    }
  }
  try { n ||= 1; } catch { n = 0; }
  return list.map((y) => y * 2).length + n;
}
