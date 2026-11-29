/** Parse a typed currency amount into cents, including decimal-comma input. */
export function parseAmountCents(input: string): number | null {
  const cleaned = input.replace(/[\s\p{Sc}]/gu, '');
  if (!/^-?(?:\d[\d,.]*|\.\d+)$/.test(cleaned)) return null;
  const unsigned = cleaned.replace(/^-/, '');
  let normalized: string;
  if (unsigned.includes('.')) {
    // Commas before a decimal point must form thousands groups.
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)?\.\d*$/.test(unsigned)) return null;
    normalized = cleaned.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(unsigned)) {
    normalized = cleaned.replace(',', '.');
  } else {
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(unsigned)) return null;
    normalized = cleaned.replace(/,/g, '');
  }
  const [whole, fraction = ''] = normalized.replace(/^-/, '').split('.');
  // Round the decimal digits directly so amounts such as 10.075 avoid float rounding errors.
  const magnitude = BigInt(whole || '0') * 100n + BigInt((fraction + '00').slice(0, 2)) + (fraction[2] >= '5' ? 1n : 0n);
  if (magnitude > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(normalized.startsWith('-') ? -magnitude : magnitude);
}
