export const cls = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export function formatCount(value: number): string {
  return value >= 10_000 ? `${(value / 10_000).toFixed(1)}万` : String(value);
}
