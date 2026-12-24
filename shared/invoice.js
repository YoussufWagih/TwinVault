// Prices and quantities can contain fractions. Multiply decimal digits before
// rounding once, half up, to the two decimal places stored by the invoice ledger.
function decimal(value) {
  if (value == null || String(value).trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > Number.MAX_SAFE_INTEGER) return null;
  const [mantissa, exponent = '0'] = String(n).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
}

function cents(digits, scale) {
  if (scale <= 2) return digits * 10n ** BigInt(2 - scale);
  const divisor = 10n ** BigInt(scale - 2);
  return (digits + divisor / 2n) / divisor;
}

export function lineAmount(quantity, price) {
  const a = decimal(quantity);
  const b = decimal(price);
  if (!a || !b) return null;
  return Number(cents(a.digits * b.digits, a.scale + b.scale)) / 100;
}

export function lineTotal(items) {
  if (!items?.length) return null;
  let sum = 0n;
  for (const item of items) {
    const a = decimal(item.amount);
    if (!a) return null;
    sum += cents(a.digits, a.scale);
  }
  return Number(sum) / 100;
}

export function spendByCurrency(records) {
  const totals = new Map();
  for (const record of records) {
    const amount = decimal(record.netSpend);
    if (!amount) continue;
    const code = record.currencyCode || '';
    totals.set(code, (totals.get(code) || 0n) + cents(amount.digits, amount.scale));
  }
  return Array.from(totals, ([code, total]) => [code, Number(total) / 100]);
}

export function localDate() {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')].join('-');
}

export const INVOICE_MATERIAL_LIMIT = 300;

// Keep the search summary within the invoice field limit without changing the
// detailed lines. Do not split a Unicode code point at the truncation boundary.
export function summarizeInvoiceMaterials(items, fallback = '') {
  const names = [...new Set(items.map(item => String(item.description ?? '').trim()).filter(Boolean))];
  const summary = names.length ? names.join(', ') : String(fallback ?? '').trim();
  if (summary.length <= INVOICE_MATERIAL_LIMIT) return summary;
  let preview = '';
  for (const character of summary) {
    if (preview.length + character.length >= INVOICE_MATERIAL_LIMIT) break;
    preview += character;
  }
  return preview.trimEnd() + '…';
}
