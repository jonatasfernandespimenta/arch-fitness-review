export function totalA(items: number[]) {
  let sum = 0;
  for (const i of items) { sum += i; }
  if (sum > 100) { sum = sum * 2; }
  return sum;
}
