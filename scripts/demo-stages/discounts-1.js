// Kody rabatowe: kod → funkcja(suma) → nowa suma. Kwoty w groszach.

const DISCOUNTS = {
  // Rabat zaokrąglony w dół, więc klient nigdy nie dostaje więcej niż 10%.
  ZIMA10: (total) => total - Math.floor(total / 10),
};

export function applyDiscount(total, code) {
  return DISCOUNTS[code](total);
}
