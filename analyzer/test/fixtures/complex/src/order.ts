export function classify(n: number, flag: boolean): string {
  if (n > 10 && flag) {
    return "big";
  } else if (n > 5 || flag) {
    return "medium";
  }
  for (let i = 0; i < n; i++) {
    if (i === 3) return "three";
  }
  return n > 0 ? "small" : "zero";
}

export function noop(): void {}

export const pick = (x: number) => (x > 0 ? "pos" : "neg");
