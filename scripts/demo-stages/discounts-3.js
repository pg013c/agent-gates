// Kody rabatowe: kod → funkcja(suma) → nowa suma. Kwoty w groszach.

const DISCOUNTS = {
  // Rabat zaokrąglony w dół, więc klient nigdy nie dostaje więcej niż 10%.
  ZIMA10: (total) => total - Math.floor(total / 10),
  MINUS20: (total) => (total >= 10000 ? total - 2000 : total),
};

export function applyDiscount(total, code) {
  if (!Object.hasOwn(DISCOUNTS, code)) throw new Error('Nieznany kod rabatowy');
  return DISCOUNTS[code](total);
}
