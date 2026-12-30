export function formatINR(amount: number, decimals = 0): string {
  const num = Number(amount) || 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(num);
}

export function formatSignedINR(amount: number, type: 'income' | 'expense', decimals = 2): string {
  const prefix = type === 'income' ? '+' : '-';
  return `${prefix}${formatINR(Math.abs(amount), decimals)}`;
}
