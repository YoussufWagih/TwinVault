export const catalog = Object.freeze({
  plates: { label: 'Steel backing plates', unit: 'pcs', reorder: 100 },
  compound: { label: 'Friction compound', unit: 'kg', reorder: 60 },
  pads: { label: 'Finished brake pad sets', unit: 'sets', reorder: 20 },
});
export const opening = Object.freeze({ plates: 240, compound: 48, pads: 36 });

export function applyMovement(state, { kind, item, quantity, at }) {
  if (!Object.hasOwn(catalog, item) || !['delivery', 'sale'].includes(kind)
    || !Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
    throw new Error('Select an item and enter a whole quantity from 1 to 9,999.');
  }
  const delta = kind === 'delivery' ? quantity : -quantity;
  const balance = state.stock[item] + delta;
  if (balance < 0) throw new Error('Not enough stock to ship that quantity.');
  return {
    stock: { ...state.stock, [item]: balance },
    movements: [{ kind, item, quantity, at }, ...state.movements],
  };
}

export function loadMovements(movements = []) {
  let state = { stock: { ...opening }, movements: [] };
  for (const movement of movements) state = applyMovement(state, movement);
  return state;
}
