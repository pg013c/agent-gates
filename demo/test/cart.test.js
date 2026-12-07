import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addItem, createCart, subtotal } from '../src/cart.js';

test('suma pustego koszyka to 0', () => {
  assert.equal(subtotal(createCart()), 0);
});

test('ta sama pozycja dodana dwa razy zwiększa ilość', () => {
  const cart = createCart();
  addItem(cart, { sku: 'kubek', price: 2500 });
  addItem(cart, { sku: 'kubek', price: 2500, quantity: 2 });
  assert.equal(cart.items.length, 1);
  assert.equal(subtotal(cart), 7500);
});

test('ujemna cena jest odrzucana', () => {
  assert.throws(() => addItem(createCart(), { sku: 'x', price: -1 }));
});
