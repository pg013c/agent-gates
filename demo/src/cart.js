// Koszyk sklepu: pozycje i suma. Kwoty w groszach, żeby uniknąć błędów zaokrągleń.

export function createCart() {
  return { items: [] };
}

export function addItem(cart, { sku, price, quantity = 1 }) {
  if (!Number.isInteger(price) || price < 0) throw new Error('Cena musi być nieujemną liczbą groszy');
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Ilość musi być dodatnią liczbą całkowitą');
  const existing = cart.items.find((i) => i.sku === sku);
  if (existing) existing.quantity += quantity;
  else cart.items.push({ sku, price, quantity });
  return cart;
}

export function subtotal(cart) {
  return cart.items.reduce((sum, i) => sum + i.price * i.quantity, 0);
}
