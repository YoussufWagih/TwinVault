import { catalog, loadMovements, applyMovement } from './ledger.mjs';

const key = 'twinvault-stock-demo-v1';
const get = (id) => document.getElementById(id);
const number = new Intl.NumberFormat('en');
const stamp = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' });
const seed = [
  { kind: 'delivery', item: 'plates', quantity: 20, at: '2026-12-07T08:00:00Z' },
  { kind: 'sale', item: 'pads', quantity: 6, at: '2026-12-08T11:00:00Z' },
];
let state = loadMovements(seed);
try {
  const saved = JSON.parse(localStorage.getItem(key));
  if (Array.isArray(saved) && saved.length <= 500 &&
    saved.every(x => typeof x.at === 'string' && Number.isFinite(Date.parse(x.at)))) {
    state = loadMovements(saved);
  }
} catch {
  // Invalid or unavailable browser storage should not block the demo.
}
function save() {
  try {
    localStorage.setItem(key, JSON.stringify([...state.movements].reverse()));
    return true;
  } catch {
    return false;
  }
}
function make(tag, content, className) {
  const el = document.createElement(tag);
  el.textContent = content;
  if (className) el.className = className;
  return el;
}
for (const [value, product] of Object.entries(catalog)) {
  const option = make('option', product.label);
  option.value = value;
  get('item').append(option);
}
function updateControls() {
  const { label, unit } = catalog[get('item').value];
  get('available').textContent = `${number.format(state.stock[get('item').value])} ${unit} on hand · ${label}`;
  get('save').textContent = get('kind').value === 'delivery' ? 'Record delivery' : 'Ship sale';
}
function render() {
  get('stock').replaceChildren(...Object.entries(catalog).map(([id, product]) => {
    const row = make('div', '', 'stock-row');
    const name = make('div', product.label, 'stock-name');
    if (state.stock[id] <= product.reorder) name.append(make('span', 'Low stock', 'meta warning'));
    row.append(name, make('span', `${number.format(state.stock[id])} ${product.unit}`, 'qty'));
    return row;
  }));
  get('history').replaceChildren(...state.movements.slice(0, 12).map(({ kind, item, quantity, at }) => {
    const row = make('li', '', 'movement-row');
    const label = make('div', catalog[item].label);
    label.append(make('span', `${kind === 'delivery' ? 'Delivery' : 'Sale'} · ${stamp.format(new Date(at))}`, 'meta'));
    row.append(label, make('span', `${kind === 'delivery' ? '+' : '−'}${number.format(quantity)} ${catalog[item].unit}`, 'qty'));
    return row;
  }));
  updateControls();
}
function notify(message, error = false) {
  get('notice').dataset.error = String(error);
  get('notice').textContent = message;
}
get('kind').addEventListener('change', () => {
  get('item').value = get('kind').value === 'sale' ? 'pads' : 'plates';
  notify('');
  updateControls();
});
get('item').addEventListener('change', updateControls);
get('movement').addEventListener('submit', (event) => {
  event.preventDefault();
  const item = get('item').value;
  const kind = get('kind').value;
  try {
    if (state.movements.length >= 500) throw new Error('Demo transaction limit reached. Reset sample data to start again.');
    state = applyMovement(state, { kind, item, quantity: Number(get('quantity').value), at: new Date().toISOString() });
    const saved = save();
    get('quantity').value = '';
    render();
    notify(`${kind === 'delivery' ? 'Delivery recorded' : 'Sale shipped'}. ${number.format(state.stock[item])} ${catalog[item].unit} now on hand.${saved ? '' : ' Changes won’t survive a reload.'}`);
  } catch (error) {
    notify(error.message, true);
  }
});
get('reset').addEventListener('click', () => {
  if (!confirm('Reset this demo and remove the sample transactions you entered?')) return;
  state = loadMovements(seed);
  save();
  get('movement').reset();
  render();
  notify('Sample data reset.');
});
render();
