import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMovement, loadMovements } from '../../public/demo/ledger.mjs';

const at = '2026-12-09T12:00:00Z';
const delivery = { kind: 'delivery', item: 'plates', quantity: 25, at };
const sale = { kind: 'sale', item: 'pads', quantity: 6, at };

test('demo records a delivery and a sale without changing opening stock', () => {
  const before = loadMovements();
  const after = applyMovement(applyMovement(before, delivery), sale);
  assert.equal(after.stock.plates, 265);
  assert.equal(after.stock.pads, 30);
  assert.equal(before.stock.plates, 240);
  assert.deepEqual(after.movements, [sale, delivery]);
  assert.deepEqual(after, loadMovements([delivery, sale]));
});

test('demo rejects overselling and invalid quantities and items', () => {
  const state = loadMovements();
  assert.throws(() => applyMovement(state, { ...sale, quantity: 37 }), /Not enough stock/);
  for (const quantity of [0, 1.5, 10000]) {
    assert.throws(() => applyMovement(state, { ...sale, quantity }), /whole quantity/);
  }
  assert.throws(() => applyMovement(state, { ...sale, item: 'unknown' }), /Select an item/);
});
