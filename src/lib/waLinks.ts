/**
 * Normalizes an Indonesian or international phone number into a wa.me URL.
 * Returns https://wa.me/ when no valid phone digits are provided.
 */
export function buildWaMeUrl(rawPhone: string): string {
  let digits = rawPhone.replace(/\D/g, '');
  if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`;
  }
  if (digits.length < 7) {
    return 'https://wa.me/';
  }
  return `https://wa.me/${digits}`;
}
