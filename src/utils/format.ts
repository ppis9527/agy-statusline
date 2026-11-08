/** Like C printf("%.<digits>f"): exact binary value, ties to even (JS toFixed ties away from zero). */
export function formatFixed(value: number, digits: number): string {
  const exact = Math.abs(value).toFixed(Math.min(100, digits + 25));
  const tail = exact.slice(exact.length - 25);
  if (tail === `5${'0'.repeat(24)}`) {
    const kept = exact.slice(0, exact.length - 25).replace(/\.$/, '');
    const lastDigit = Number(kept[kept.length - 1]);
    if (lastDigit % 2 === 0) return `${value < 0 ? '-' : ''}${kept}`;
  }
  return value.toFixed(digits);
}
