import { localDate, lineAmount } from '../../shared/invoice.js';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '../lib/api';
import { Boxes, PackagePlus, Users, Warehouse, ArrowLeftRight, RefreshCw, Plus, CheckCircle2, AlertTriangle, History, Factory } from 'lucide-react';

const panel = 'rounded-2xl border border-slate-800 bg-slate-900 p-4';
const field = 'w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-indigo-500';
const reversibleTypes = new Set(['purchase', 'sale', 'transfer', 'adjustment']);
const label = 'mb-1.5 block text-xs font-medium text-slate-400';

export default function InventoryWorkspace({ accessToken, organizationId, canPost, isArabic = false }) {
  const t = (en, ar) => isArabic ? ar : en;
  const [tab, setTab] = useState('overview');
  const [items, setItems] = useState([]);
  const [partners, setPartners] = useState([]);
  const [locations, setLocations] = useState([]);
  const [transactions, setTransactions] = useState([]);
  const [balances, setBalances] = useState([]);
  const [movements, setMovements] = useState([]);
  const [historyCursors, setHistoryCursors] = useState({ transactions: null, movements: null });
  const [historyBusy, setHistoryBusy] = useState(null);
  const [historyError, setHistoryError] = useState(null);
  const olderRequest = useRef(null);
  const [productionOrders, setProductionOrders] = useState([]);
  const [billsOfMaterials, setBillsOfMaterials] = useState([]);
  const [bomForm, setBomForm] = useState({ finishedItemId: '', lines: [{ componentItemId: '', quantityPerUnit: '1' }] });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [itemForm, setItemForm] = useState({ name: '', sku: '', itemType: 'raw_material', baseUnit: 'pcs', reorderLevel: '0' });
  const [partnerForm, setPartnerForm] = useState({ name: '', partnerType: 'supplier', phone: '', email: '' });
  const [locationForm, setLocationForm] = useState({ name: '', locationType: 'warehouse', address: '' });
  const [opening, setOpening] = useState({ itemId: '', locationId: '', quantity: '' });
  const [txLines, setTxLines] = useState([{ itemId: '', quantity: '1', unitPrice: '' }]);
  const [txForm, setTxForm] = useState(() => ({
    transactionType: 'purchase', transactionDate: localDate(),
    partnerId: '', sourceLocationId: '', destinationLocationId: '', referenceNumber: '',
    itemId: '', quantity: '1', unitPrice: '', currencyCode: 'USD', notes: ''
  }));
  const [productionForm, setProductionForm] = useState(() => ({
    productionDate: localDate(), orderNumber: '', batchNumber: '',
    sourceLocationId: '', outputLocationId: '', finishedItemId: '', plannedQuantity: '1',
    producedQuantity: '1', notes: ''
  }));
  const [productionMaterials, setProductionMaterials] = useState([{ itemId: '', quantityConsumed: '1', unitCost: '' }]);

  const [revision, setRevision] = useState(0);
  const load = useCallback(() => {
    olderRequest.current?.abort();
    olderRequest.current = null;
    setHistoryBusy(null);
    setHistoryError(null);
    setLoading(true);
    setRevision(n => n + 1);
  }, []);

  useEffect(() => {
    if (!accessToken || !organizationId) return;
    let ignore = false;
    async function fetchInventory() {
      try {
        const q = `?organizationId=${encodeURIComponent(organizationId)}`;
        const [i, p, l, tx, stock, movementHistory, production, bom] = await Promise.all([
          apiRequest('/api/v1/inventory/items' + q, { accessToken }),
          apiRequest('/api/v1/inventory/partners' + q, { accessToken }),
          apiRequest('/api/v1/inventory/locations' + q, { accessToken }),
          apiRequest('/api/v1/inventory/transactions' + q, { accessToken }),
          apiRequest('/api/v1/inventory/stock' + q, { accessToken }),
          apiRequest('/api/v1/inventory/movements' + q, { accessToken }),
          apiRequest('/api/v1/inventory/production-orders' + q, { accessToken }),
          apiRequest('/api/v1/inventory/bills-of-materials' + q, { accessToken }),
        ]);
        if (ignore) return;
        setError('');
        setHistoryBusy(null);
        setHistoryError(null);
        setItems(i.items || []); setPartners(p.partners || []); setLocations(l.locations || []);
        setTransactions(tx.transactions || []); setBalances(stock.balances || []); setMovements(movementHistory.movements || []);
        setHistoryCursors({ transactions: tx.nextCursor ?? null, movements: movementHistory.nextCursor ?? null });
        setProductionOrders(production.productionOrders || []); setBillsOfMaterials(bom.billsOfMaterials || []);
      } catch (e) { if (!ignore) setError(e.message || 'Could not load inventory.'); }
      finally { if (!ignore) setLoading(false); }
    }
    void fetchInventory();
    return () => {
      ignore = true;
      olderRequest.current?.abort();
      olderRequest.current = null;
    };
  }, [accessToken, organizationId, revision]);

  const loadOlder = async (kind) => {
    const cursor = historyCursors[kind];
    if (!cursor || olderRequest.current || loading || !accessToken || !organizationId) return;
    const request = new AbortController();
    olderRequest.current = request;
    setHistoryBusy(kind);
    setHistoryError(null);
    try {
      const q = new URLSearchParams({ organizationId, cursor });
      const payload = await apiRequest('/api/v1/inventory/' + kind + '?' + q, {
        accessToken, signal: request.signal,
      });
      if (request.signal.aborted) return;
      const setRows = kind === 'transactions' ? setTransactions : setMovements;
      setRows(rows => {
        const seen = new Set(rows.map(row => row.id));
        return [...rows, ...(payload[kind] ?? []).filter(row => !seen.has(row.id))];
      });
      setHistoryCursors(current => ({ ...current, [kind]: payload.nextCursor ?? null }));
    } catch (e) {
      if (!request.signal.aborted) setHistoryError({
        kind, message: e.message || t('Could not load older records.', 'تعذر تحميل السجلات الأقدم.'),
      });
    } finally {
      if (olderRequest.current === request) {
        olderRequest.current = null;
        if (!request.signal.aborted) setHistoryBusy(null);
      }
    }
  };

  const historyControls = (kind) => (
    <div className="mt-3 space-y-2">
      {historyError?.kind === kind && <p className="text-sm text-red-300" role="alert">{historyError.message}</p>}
      {historyCursors[kind] && <button type="button" disabled={Boolean(historyBusy)} onClick={() => loadOlder(kind)}
        className="min-h-11 w-full rounded-lg border border-slate-700 px-3 py-2 text-sm font-semibold text-slate-200 hover:bg-slate-800 disabled:opacity-60 sm:w-auto">
        {historyBusy === kind ? t('Loading…', 'جارٍ التحميل…') : t('Load older records', 'تحميل السجلات الأقدم')}
      </button>}
    </div>
  );

  const itemById = useMemo(() => Object.fromEntries(items.map(x => [x.id, x])), [items]);
  const locationById = useMemo(() => Object.fromEntries(locations.map(x => [x.id, x])), [locations]);
  const itemsInStock = new Set(balances.filter(row => Number(row.quantity || 0) > 0).map(row => row.itemId)).size;
  const stockByItem = balances.reduce((totals, row) => {
    totals[row.itemId] = (totals[row.itemId] || 0) + Number(row.quantity || 0);
    return totals;
  }, {});
  const lowStock = items.filter(item => item.is_active && (stockByItem[item.id] || 0) <= Number(item.reorder_level || 0))
    .map(item => ({ itemId: item.id, quantity: stockByItem[item.id] || 0, item }));
  const stockRows = balances.map(row => ({ ...row, item: itemById[row.itemId], location: locationById[row.locationId] }))
    .filter(row => row.item && row.location);

  const submit = async (path, body, success) => {
    setBusy(true); setError(''); setNotice('');
    try { await apiRequest(path, { accessToken, method: 'POST', body }); setNotice(success); load(); return true; }
    catch (e) { setError(e.message || 'The operation failed.'); return false; }
    finally { setBusy(false); }
  };

  const addItem = async (e) => {
    e.preventDefault();
    const saved = await submit('/api/v1/inventory/items', {
      organizationId, name: itemForm.name, sku: itemForm.sku || null, itemType: itemForm.itemType,
      baseUnit: itemForm.baseUnit, reorderLevel: Number(itemForm.reorderLevel || 0),
    }, t('Item added to the catalog.', 'تمت إضافة الصنف إلى الكتالوج.'));
    if (saved) setItemForm({ name: '', sku: '', itemType: 'raw_material', baseUnit: 'pcs', reorderLevel: '0' });
  };
  const addPartner = async (e) => {
    e.preventDefault();
    const saved = await submit('/api/v1/inventory/partners', { organizationId, ...partnerForm, email: partnerForm.email || null, phone: partnerForm.phone || null },
      t('Business partner added.', 'تمت إضافة جهة التعامل.'));
    if (saved) setPartnerForm({ name: '', partnerType: 'supplier', phone: '', email: '' });
  };
  const addLocation = async (e) => {
    e.preventDefault();
    const saved = await submit('/api/v1/inventory/locations', { organizationId, ...locationForm, address: locationForm.address || null },
      t('Storage location added.', 'تمت إضافة موقع التخزين.'));
    if (saved) setLocationForm({ name: '', locationType: 'warehouse', address: '' });
  };
  const addTransaction = async (e) => {
    e.preventDefault();
    const type = txForm.transactionType;
    const lines = txLines.map(line => ({
      itemId: line.itemId, quantity: Number(line.quantity),
      unitPrice: line.unitPrice === '' ? null : Number(line.unitPrice),
      lineTotal: line.unitPrice === '' ? null : lineAmount(line.quantity, line.unitPrice),
    }));
    const body = {
      organizationId, transactionType: type, transactionDate: txForm.transactionDate,
      partnerId: txForm.partnerId || null,
      sourceLocationId: ['sale', 'transfer'].includes(type) ? txForm.sourceLocationId || null : null,
      destinationLocationId: ['purchase', 'transfer'].includes(type) ? txForm.destinationLocationId || null : null,
      referenceNumber: txForm.referenceNumber || null, currencyCode: txForm.currencyCode,
      notes: txForm.notes || null, lines,
    };
    const saved = await submit('/api/v1/inventory/transactions', body, t('Draft saved. A manager can post it to update stock.', 'تم حفظ المسودة. يمكن للمدير ترحيلها لتحديث المخزون.'));
    if (saved) {
      setTab('transactions');
      setTxForm(current => ({ ...current, referenceNumber: '', notes: '' }));
      setTxLines([{ itemId: '', quantity: '1', unitPrice: '' }]);
    }
  };
  const postTransaction = async (id) => {
    if (!window.confirm(t('Post this transaction? This permanently records its stock movements.', 'هل تريد ترحيل هذه المعاملة؟ سيؤدي ذلك إلى تسجيل حركات المخزون نهائياً.'))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await apiRequest(`/api/v1/inventory/transactions/${id}/post`, { accessToken, method: 'POST' });
      setNotice(t('Transaction posted and stock balances updated.', 'تم ترحيل المعاملة وتحديث أرصدة المخزون.'));
      load();
    } catch (e) { setError(e.message || 'Could not post transaction.'); }
    finally { setBusy(false); }
  };

  const reverseTransaction = async (id) => {
    if (!window.confirm(t(
      'Reverse this transaction and undo its stock changes? The original transaction and its reversal will stay in history.',
      'هل تريد عكس هذه المعاملة وإلغاء أثرها على المخزون؟ ستبقى المعاملة الأصلية وحركات العكس في السجل.'
    ))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await apiRequest(`/api/v1/inventory/transactions/${id}/reverse`, {
        accessToken, method: 'POST', body: { organizationId },
      });
      setNotice(t('Transaction reversed and stock balances updated.', 'تم عكس المعاملة وتحديث أرصدة المخزون.'));
      load();
    } catch (e) { setError(e.message || t('Could not reverse the transaction.', 'تعذّر عكس المعاملة.')); }
    finally { setBusy(false); }
  };

  const applyBillOfMaterials = (finishedItemId, plannedQuantity) => {
    const lines = billsOfMaterials.filter(line => line.finished_item_id === finishedItemId);
    if (lines.length) setProductionMaterials(lines.map(line => ({
      itemId: line.component_item_id,
      quantityConsumed: String(Number(line.quantity_per_unit) * Number(plannedQuantity || 1)),
      unitCost: '',
    })));
    else setProductionMaterials([{ itemId: '', quantityConsumed: '1', unitCost: '' }]);
  };

  const saveBillOfMaterials = async (e) => {
    e.preventDefault();
    const saved = await submit('/api/v1/inventory/bills-of-materials', {
      organizationId, finishedItemId: bomForm.finishedItemId,
      lines: bomForm.lines.map(line => ({ componentItemId: line.componentItemId, quantityPerUnit: Number(line.quantityPerUnit) })),
    }, t('Bill of materials saved.', 'تم حفظ قائمة المواد.'));
    if (saved) setBomForm({ finishedItemId: '', lines: [{ componentItemId: '', quantityPerUnit: '1' }] });
  };

  const addProductionOrder = async (e) => {
    e.preventDefault();
    const body = {
      organizationId, ...productionForm,
      plannedQuantity: Number(productionForm.plannedQuantity),
      producedQuantity: Number(productionForm.producedQuantity),
      orderNumber: productionForm.orderNumber || null,
      batchNumber: productionForm.batchNumber || null,
      notes: productionForm.notes || null,
      materials: productionMaterials.map(line => ({
        itemId: line.itemId, quantityConsumed: Number(line.quantityConsumed),
        unitCost: line.unitCost === '' ? null : Number(line.unitCost),
      })),
    };
    const saved = await submit('/api/v1/inventory/production-orders', body,
      t('Production order draft created. Post it when production is complete.', 'تم إنشاء مسودة أمر الإنتاج. رحّله عند اكتمال الإنتاج.'));
    if (saved) {
      setTab('production');
      setProductionForm(current => ({ ...current, orderNumber: '', batchNumber: '', notes: '' }));
      setProductionMaterials([{ itemId: '', quantityConsumed: '1', unitCost: '' }]);
    }
  };
  const postProductionOrder = async (id) => {
    if (!window.confirm(t('Post this production order? Raw materials will be consumed and finished goods added to stock.', 'هل تريد ترحيل أمر الإنتاج؟ سيتم استهلاك المواد الخام وإضافة المنتجات النهائية للمخزون.'))) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await apiRequest(`/api/v1/inventory/production-orders/${id}/post`, { accessToken, method: 'POST' });
      setNotice(t('Production posted. Material stock was consumed and finished goods were received.', 'تم ترحيل الإنتاج واستهلاك المواد الخام واستلام المنتجات النهائية.'));
      load();
    } catch (e) { setError(e.message || 'Could not post production order.'); }
    finally { setBusy(false); }
  };

  const recordOpening = async (event) => {
    event.preventDefault();
    if (busy || !canPost) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await apiRequest('/api/v1/inventory/opening-stock', {
        method: 'POST', accessToken,
        body: { organizationId, itemId: opening.itemId, locationId: opening.locationId, quantity: Number(opening.quantity) },
      });
      setOpening({ itemId: '', locationId: '', quantity: '' });
      setNotice(t('Opening stock recorded. No purchase was created.', 'تم تسجيل المخزون الافتتاحي دون إنشاء عملية شراء.'));
      load();
    } catch (e) {
      setError(e.code === 'OPENING_STOCK_EXISTS'
        ? t('This item already has stock history at that location.', 'لهذا الصنف سجل مخزون في هذا الموقع بالفعل.')
        : (e.message || t('Could not record opening stock.', 'تعذر تسجيل المخزون الافتتاحي.')));
    } finally { setBusy(false); }
  };

  const tabs = [
    ['overview', Boxes, t('Overview', 'نظرة عامة')],
    ['transactions', ArrowLeftRight, t('Transactions', 'المعاملات')],
    ...(canPost ? [['opening', PackagePlus, t('Opening stock', 'المخزون الافتتاحي')]] : []),
    ...(canPost ? [['bom', PackagePlus, t('Bills of materials', 'قوائم المواد')]] : []),
    ['production', Factory, t('Production', 'الإنتاج')],
    ['movements', History, t('Stock history', 'سجل حركة المخزون')],
    ['items', PackagePlus, t('Items', 'الأصناف')],
    ['locations', Warehouse, t('Warehouses', 'المخازن')],
    ['partners', Users, t('Partners', 'جهات التعامل')],
  ];
  const selectClass = field;
  const transactionLabel = (type) => ({ purchase: t('Purchase', 'شراء'), sale: t('Sale', 'بيع'), transfer: t('Transfer', 'تحويل'), adjustment: t('Adjustment', 'تسوية'), production: t('Production', 'إنتاج') }[type] || type);

  return (
    <section className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-indigo-400 text-xs font-semibold uppercase tracking-wider"><Boxes className="w-4 h-4" />{t('Operations', 'العمليات')}</div>
          <h2 className="mt-1 text-xl font-bold text-white">{t('Inventory & Transactions', 'المخزون والمعاملات')}</h2>
          <p className="mt-1 text-sm text-slate-400">{t('Track purchases, sales, stock and multiple storage locations.', 'تابع المشتريات والمبيعات والمخزون ومواقع التخزين المتعددة.')}</p>
        </div>
        <button type="button" onClick={load} disabled={loading || busy} className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800 disabled:opacity-50"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />{t('Refresh', 'تحديث')}</button>
      </div>

      {error && <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />{error}</div>}
      {notice && <div role="status" className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-300"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />{notice}</div>}

      <label className="block md:hidden">
        <span className={label}>{t('Operations view', 'عرض العمليات')}</span>
        <select className={field} value={tab} onChange={e => setTab(e.target.value)}>
          {tabs.map(([id, , title]) => <option key={id} value={id}>{title}</option>)}
        </select>
      </label>
      <div className="hidden md:flex flex-wrap gap-2 pb-1">
        {tabs.map(([id, Icon, title]) => <button key={id} type="button" onClick={() => setTab(id)} className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${tab === id ? 'bg-indigo-600 text-white' : 'border border-slate-800 bg-slate-900 text-slate-400 hover:text-white'}`}><Icon className="h-4 w-4" />{title}</button>)}
      </div>

      {loading ? <div className={`${panel} py-10 text-center text-sm text-slate-400`}>{t('Loading inventory data…', 'جارٍ تحميل بيانات المخزون…')}</div> : null}

      {!loading && canPost && tab === 'opening' && <form className={panel} onSubmit={recordOpening}>
        <h3 className="font-semibold text-white">{t('Record opening stock', 'تسجيل المخزون الافتتاحي')}</h3>
        <p className="mt-2 text-sm text-slate-400">{t('Enter stock you already have, before recording other movements for this item at this location. No supplier, price, or purchase is recorded.', 'أدخل الكمية الموجودة لديك قبل تسجيل حركات أخرى لهذا الصنف في هذا الموقع. لن يُسجّل مورد أو سعر أو عملية شراء.')}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <label><span className={label}>{t('Item', 'الصنف')}</span>
            <select className={field} required value={opening.itemId} onChange={e => setOpening({...opening, itemId: e.target.value})}>
              <option value="">{t('Select item', 'اختر الصنف')}</option>
              {items.filter(item => item.is_active).map(item => <option key={item.id} value={item.id}>{item.name}{item.sku ? ' · ' + item.sku : ''}</option>)}
            </select>
          </label>
          <label><span className={label}>{t('Location', 'الموقع')}</span>
            <select className={field} required value={opening.locationId} onChange={e => setOpening({...opening, locationId: e.target.value})}>
              <option value="">{t('Select location', 'اختر الموقع')}</option>
              {locations.filter(location => location.is_active).map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
            </select>
          </label>
          <label><span className={label}>{t('Counted quantity', 'الكمية الفعلية')}</span>
            <input className={field} type="number" inputMode="decimal" min="0.0001" max="999999999.9999" step="0.0001" required value={opening.quantity} onChange={e => setOpening({...opening, quantity: e.target.value})} />
          </label>
        </div>
        <button type="submit" disabled={busy} className="mt-4 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{t('Post opening stock', 'ترحيل المخزون الافتتاحي')}</button>
      </form>}

      {!loading && tab === 'overview' && <>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            [t('Catalog items', 'الأصناف'), items.length],
            [t('Items in stock', 'أصناف متوفرة'), itemsInStock.toLocaleString()],
            [t('Storage locations', 'مواقع التخزين'), locations.length],
            [t('Low-stock alerts', 'تنبيهات انخفاض المخزون'), lowStock.length],
          ].map(([title, value]) => <div key={title} className={panel}><div className="text-xs text-slate-400">{title}</div><div className="mt-2 text-2xl font-bold text-white">{value}</div></div>)}
        </div>
        <div className={panel}>
          <div className="mb-3 flex items-center justify-between"><h3 className="font-semibold text-white">{t('Stock by location', 'المخزون حسب الموقع')}</h3><button onClick={() => setTab('transactions')} className="text-xs font-semibold text-indigo-400">{t('View transactions', 'عرض المعاملات')}</button></div>
          {stockRows.length ? <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="py-2">{t('Item', 'الصنف')}</th><th>{t('SKU', 'رمز الصنف')}</th><th>{t('Location', 'الموقع')}</th><th className="text-right">{t('On hand', 'المتاح')}</th></tr></thead><tbody>{stockRows.map(row => <tr key={row.itemId + row.locationId} className="border-t border-slate-800 text-slate-300"><td className="py-3 font-medium text-white">{row.item.name}</td><td>{row.item.sku || '—'}</td><td>{row.location.name}</td><td className="text-right tabular-nums">{Number(row.quantity).toLocaleString()} {row.item.base_unit}</td></tr>)}</tbody></table></div> : <p className="py-6 text-center text-sm text-slate-500">{movements.length ? t('No stock on hand. See Stock history for posted movements.', 'لا يوجد مخزون متاح. راجع سجل المخزون للاطلاع على الحركات المرحّلة.') : t('No stock movements yet. Add items and record your first purchase.', 'لا توجد حركات مخزون بعد. أضف أصنافاً وسجّل أول عملية شراء.')}</p>}
        </div>
        {lowStock.length > 0 && <div className={panel}><h3 className="mb-2 font-semibold text-amber-300">{t('Reorder attention', 'تنبيه إعادة الطلب')}</h3>{lowStock.map(row => <p key={row.itemId + row.locationId} className="py-1 text-sm text-slate-300">{row.item.name}: {row.quantity} / {row.item.reorder_level} {row.item.base_unit}</p>)}</div>}
      </>}

      {!loading && tab === 'items' && <div className="grid gap-4 lg:grid-cols-[minmax(260px,0.8fr)_1.2fr]">
        <form onSubmit={addItem} className={`${panel} space-y-3`}><h3 className="font-semibold text-white">{t('Add catalog item', 'إضافة صنف')}</h3>
          <div><label className={label}>{t('Item name', 'اسم الصنف')}</label><input className={field} required maxLength={200} value={itemForm.name} onChange={e => setItemForm({...itemForm, name:e.target.value})} /></div>
          <div><label className={label}>SKU</label><input className={field} value={itemForm.sku} onChange={e => setItemForm({...itemForm, sku:e.target.value})} /></div>
          <div><label className={label}>{t('Item type', 'نوع الصنف')}</label><select className={selectClass} value={itemForm.itemType} onChange={e => setItemForm({...itemForm,itemType:e.target.value})}><option value="raw_material">{t('Raw material', 'مواد خام')}</option><option value="finished_good">{t('Finished good', 'منتج نهائي')}</option><option value="traded_good">{t('Traded good', 'بضاعة للتجارة')}</option></select></div>
          <div className="grid grid-cols-2 gap-2"><div><label className={label}>{t('Base unit', 'وحدة القياس')}</label><input className={field} required value={itemForm.baseUnit} onChange={e => setItemForm({...itemForm,baseUnit:e.target.value})} placeholder="pcs, kg, m" /></div><div><label className={label}>{t('Reorder level', 'حد إعادة الطلب')}</label><input className={field} type="number" min="0" step="0.0001" value={itemForm.reorderLevel} onChange={e => setItemForm({...itemForm,reorderLevel:e.target.value})} /></div></div>
          <button disabled={busy} className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50"><Plus className="mr-1 inline h-4 w-4" />{t('Add item', 'إضافة الصنف')}</button>
        </form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Item catalog', 'كتالوج الأصناف')} ({items.length})</h3>{items.length ? <div className="divide-y divide-slate-800">{items.map(item => <div key={item.id} className="flex items-center justify-between gap-3 py-3"><div><p className="font-medium text-white">{item.name}</p><p className="text-xs text-slate-500">{item.sku || t('No SKU', 'بدون رمز')} · {item.item_type.replace('_',' ')} · {item.base_unit}</p></div><span className="text-xs text-slate-400">{t('Reorder at', 'إعادة الطلب عند')} {item.reorder_level}</span></div>)}</div> : <p className="py-6 text-sm text-slate-500">{t('No items added yet.', 'لم تتم إضافة أصناف بعد.')}</p>}</div>
      </div>}

      {!loading && tab === 'locations' && <div className="grid gap-4 lg:grid-cols-[minmax(260px,0.8fr)_1.2fr]">
        <form onSubmit={addLocation} className={`${panel} space-y-3`}><h3 className="font-semibold text-white">{t('Add storage location', 'إضافة موقع تخزين')}</h3><div><label className={label}>{t('Location name', 'اسم الموقع')}</label><input className={field} required value={locationForm.name} onChange={e=>setLocationForm({...locationForm,name:e.target.value})} placeholder={t('Main warehouse', 'المخزن الرئيسي')} /></div><div><label className={label}>{t('Location type', 'نوع الموقع')}</label><select className={field} value={locationForm.locationType} onChange={e=>setLocationForm({...locationForm,locationType:e.target.value})}><option value="warehouse">{t('Warehouse', 'مخزن')}</option><option value="factory">{t('Factory', 'مصنع')}</option><option value="retail">{t('Retail', 'متجر')}</option><option value="port">{t('Port', 'ميناء')}</option><option value="other">{t('Other', 'أخرى')}</option></select></div><div><label className={label}>{t('Address (optional)', 'العنوان (اختياري)')}</label><input className={field} value={locationForm.address} onChange={e=>setLocationForm({...locationForm,address:e.target.value})} /></div><button disabled={busy} className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">{t('Add location', 'إضافة الموقع')}</button></form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Storage locations', 'مواقع التخزين')} ({locations.length})</h3>{locations.map(location=><div key={location.id} className="border-b border-slate-800 py-3"><p className="font-medium text-white">{location.name}</p><p className="text-xs text-slate-500">{location.location_type} {location.address ? '· '+location.address : ''}</p></div>)}{!locations.length && <p className="py-6 text-sm text-slate-500">{t('Add your first warehouse or storage location.', 'أضف أول مخزن أو موقع تخزين.')}</p>}</div>
      </div>}

      {!loading && tab === 'partners' && <div className="grid gap-4 lg:grid-cols-[minmax(260px,0.8fr)_1.2fr]">
        <form onSubmit={addPartner} className={`${panel} space-y-3`}><h3 className="font-semibold text-white">{t('Add business partner', 'إضافة جهة تعامل')}</h3><div><label className={label}>{t('Company / partner name', 'اسم الشركة / الجهة')}</label><input className={field} required value={partnerForm.name} onChange={e=>setPartnerForm({...partnerForm,name:e.target.value})} /></div><div><label className={label}>{t('Partner type', 'نوع الجهة')}</label><select className={field} value={partnerForm.partnerType} onChange={e=>setPartnerForm({...partnerForm,partnerType:e.target.value})}><option value="supplier">{t('Supplier', 'مورد')}</option><option value="customer">{t('Customer', 'عميل')}</option><option value="both">{t('Both', 'كلاهما')}</option></select></div><div><label className={label}>{t('Phone (optional)', 'الهاتف (اختياري)')}</label><input className={field} value={partnerForm.phone} onChange={e=>setPartnerForm({...partnerForm,phone:e.target.value})} /></div><div><label className={label}>{t('Email (optional)', 'البريد الإلكتروني (اختياري)')}</label><input className={field} type="email" value={partnerForm.email} onChange={e=>setPartnerForm({...partnerForm,email:e.target.value})} /></div><button disabled={busy} className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white">{t('Add partner', 'إضافة الجهة')}</button></form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Suppliers & customers', 'الموردون والعملاء')} ({partners.length})</h3>{partners.map(partner=><div key={partner.id} className="border-b border-slate-800 py-3"><p className="font-medium text-white">{partner.name}</p><p className="text-xs text-slate-500">{partner.partner_type} {partner.phone ? '· '+partner.phone : ''}</p></div>)}{!partners.length && <p className="py-6 text-sm text-slate-500">{t('No partners added yet.', 'لم تتم إضافة جهات تعامل بعد.')}</p>}</div>
      </div>}

      {!loading && tab === 'transactions' && <div className="space-y-4">
        <form onSubmit={addTransaction} className={`${panel} space-y-3`}><div className="flex items-center justify-between"><h3 className="font-semibold text-white">{t('Record a transaction', 'تسجيل معاملة')}</h3><span className="text-xs text-slate-500">{t('Creates a draft first', 'تنشئ مسودة أولاً')}</span></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><div><label className={label}>{t('Type', 'النوع')}</label><select className={field} value={txForm.transactionType} onChange={e=>setTxForm({...txForm,transactionType:e.target.value,partnerId:'',sourceLocationId:'',destinationLocationId:''})}><option value="purchase">{t('Purchase / receive', 'شراء / استلام')}</option><option value="sale">{t('Sale / dispatch', 'بيع / صرف')}</option><option value="transfer">{t('Warehouse transfer', 'تحويل بين المخازن')}</option></select></div><div><label className={label}>{t('Date', 'التاريخ')}</label><input className={field} type="date" required value={txForm.transactionDate} onChange={e=>setTxForm({...txForm,transactionDate:e.target.value})} /></div><div><label className={label}>{t('Reference / invoice no.', 'المرجع / رقم الفاتورة')}</label><input className={field} value={txForm.referenceNumber} onChange={e=>setTxForm({...txForm,referenceNumber:e.target.value})} /></div><div><label className={label}>{t('Currency', 'العملة')}</label><select className={field} value={txForm.currencyCode} onChange={e=>setTxForm({...txForm,currencyCode:e.target.value})}><option>USD</option><option>EGP</option><option>EUR</option><option>GBP</option><option>SAR</option><option>AED</option></select></div></div>
          {txForm.transactionType !== 'transfer' && <div><label className={label}>{t('Supplier / customer', 'المورد / العميل')}</label><select required={txForm.transactionType!=='transfer'} className={field} value={txForm.partnerId} onChange={e=>setTxForm({...txForm,partnerId:e.target.value})}><option value="">{t('Select partner', 'اختر جهة التعامل')}</option>{partners.filter(p=>p.partner_type==='both'||p.partner_type===(txForm.transactionType==='purchase'?'supplier':'customer')).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></div>}
          <div className="grid gap-3 sm:grid-cols-2">{['sale','transfer'].includes(txForm.transactionType) && <div><label className={label}>{t('From location','من الموقع')}</label><select required className={field} value={txForm.sourceLocationId} onChange={e=>setTxForm({...txForm,sourceLocationId:e.target.value})}><option value="">{t('Select location','اختر الموقع')}</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}{['purchase','transfer'].includes(txForm.transactionType) && <div><label className={label}>{t('Destination / receiving location', 'الموقع المستلم')}</label><select required className={field} value={txForm.destinationLocationId} onChange={e=>setTxForm({...txForm,destinationLocationId:e.target.value})}><option value="">{t('Select destination','اختر الوجهة')}</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select></div>}</div>
          <div className="space-y-2"><div className="flex items-center justify-between"><label className={label}>{t('Transaction items', 'أصناف المعاملة')}</label><button type="button" onClick={() => setTxLines(current => [...current, { itemId: '', quantity: '1', unitPrice: '' }])} className="text-xs font-semibold text-indigo-400">+ {t('Add another item', 'إضافة صنف آخر')}</button></div>{txLines.map((line,index)=><div key={index} className="grid gap-2 rounded-xl border border-slate-800 p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]"><div><label className={label}>{t('Item', 'الصنف')}</label><select required className={field} value={line.itemId} onChange={e=>setTxLines(current=>current.map((row,i)=>i===index?{...row,itemId:e.target.value}:row))}><option value="">{t('Select item','اختر الصنف')}</option>{items.filter(i=>i.is_active).map(i=><option key={i.id} value={i.id}>{i.name} ({i.base_unit})</option>)}</select></div><div><label className={label}>{t('Quantity', 'الكمية')}</label><input required min="0.0001" step="0.0001" type="number" className={field} value={line.quantity} onChange={e=>setTxLines(current=>current.map((row,i)=>i===index?{...row,quantity:e.target.value}:row))} /></div><div><label className={label}>{t('Unit price', 'سعر الوحدة')}</label><input min="0" step="0.0001" type="number" className={field} value={line.unitPrice} onChange={e=>setTxLines(current=>current.map((row,i)=>i===index?{...row,unitPrice:e.target.value}:row))} /></div><div className="flex items-end"><button type="button" disabled={txLines.length===1} onClick={()=>setTxLines(current=>current.filter((_,i)=>i!==index))} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-400 disabled:opacity-30">{t('Remove','حذف')}</button></div></div>)}</div>
          <div><label className={label}>{t('Notes', 'ملاحظات')}</label><input className={field} value={txForm.notes} onChange={e=>setTxForm({...txForm,notes:e.target.value})} /></div>
          <button disabled={busy || !items.length || !locations.length} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{t('Save transaction draft', 'حفظ مسودة المعاملة')}</button>
          {(!items.length || !locations.length) && <p className="text-xs text-amber-300">{t('Add at least one item and one storage location before recording transactions.', 'أضف صنفاً واحداً وموقع تخزين واحداً على الأقل قبل تسجيل المعاملات.')}</p>}
        </form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Transaction history', 'سجل المعاملات')}</h3>{transactions.length ? <div className="space-y-2">{transactions.map(tx=><div key={tx.id} className="flex flex-col gap-2 rounded-xl border border-slate-800 p-3 sm:flex-row sm:items-center sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-white">{tx.transaction_type === 'adjustment' && tx.status !== 'draft' && tx.reference_number === 'OPENING-STOCK' ? t('Opening stock', 'المخزون الافتتاحي') : transactionLabel(tx.transaction_type)}</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${tx.status==='posted'?'bg-emerald-500/10 text-emerald-300':'bg-amber-500/10 text-amber-300'}`}>{tx.status === 'void' ? t('Reversed', 'معكوسة') : tx.status}</span></div><p className="mt-1 text-xs text-slate-500">{tx.reference_number || tx.id.slice(0,8)} · {tx.transaction_date} · {tx.business_transaction_lines?.length || 0} {t('line(s)','بند')}</p><p className="mt-1 text-xs text-slate-400">{tx.business_transaction_lines?.map(line=>`${itemById[line.item_id]?.name || 'Item'} × ${line.quantity}`).join(', ')}</p></div>{canPost && tx.status==='draft' && <button disabled={busy} onClick={()=>postTransaction(tx.id)} className="shrink-0 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{t('Post & update stock','ترحيل وتحديث المخزون')}</button>}{canPost && tx.status === 'posted' && reversibleTypes.has(tx.transaction_type) && <button disabled={busy} onClick={() => reverseTransaction(tx.id)} className="shrink-0 rounded-lg border border-slate-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{t('Reverse transaction', 'عكس المعاملة')}</button>}</div>)}</div> : <p className="py-6 text-sm text-slate-500">{t('No transactions recorded yet.', 'لم يتم تسجيل معاملات بعد.')}</p>}{historyControls('transactions')}</div>
      </div>}

      {!loading && tab === 'bom' && <div className="space-y-4">
        <form onSubmit={saveBillOfMaterials} className={`${panel} space-y-3`}>
          <div><h3 className="font-semibold text-white">{t('Define a product recipe', 'تعريف مكونات المنتج')}</h3><p className="mt-1 text-xs text-slate-500">{t('Enter the quantity of each component needed to make one unit of the finished product.', 'أدخل كمية كل مكون لازمة لإنتاج وحدة واحدة من المنتج النهائي.')}</p></div>
          <div><label className={label}>{t('Finished product', 'المنتج النهائي')}</label><select required className={field} value={bomForm.finishedItemId} onChange={e=>setBomForm({...bomForm,finishedItemId:e.target.value})}><option value="">{t('Select finished good', 'اختر المنتج النهائي')}</option>{items.filter(item=>item.is_active && item.item_type==='finished_good').map(item=><option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}</select></div>
          <div className="space-y-2"><div className="flex items-center justify-between"><label className={label}>{t('Components per unit', 'المكونات لكل وحدة')}</label><button type="button" onClick={()=>setBomForm(current=>({...current,lines:[...current.lines,{componentItemId:'',quantityPerUnit:'1'}]}))} className="text-xs font-semibold text-indigo-400">+ {t('Add component','إضافة مكون')}</button></div>
            {bomForm.lines.map((line,index)=><div key={index} className="grid gap-2 rounded-xl border border-slate-800 p-3 sm:grid-cols-[minmax(0,2fr)_1fr_auto]"><div><label className={label}>{t('Raw material / component','المادة الخام / المكون')}</label><select required className={field} value={line.componentItemId} onChange={e=>setBomForm(current=>({...current,lines:current.lines.map((row,i)=>i===index?{...row,componentItemId:e.target.value}:row)}))}><option value="">{t('Select component','اختر المكون')}</option>{items.filter(item=>item.is_active && item.item_type!=='finished_good' && item.id!==bomForm.finishedItemId).map(item=><option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}</select></div><div><label className={label}>{t('Quantity per finished unit','الكمية لكل وحدة منتجة')}</label><input required type="number" min="0.000001" step="0.000001" className={field} value={line.quantityPerUnit} onChange={e=>setBomForm(current=>({...current,lines:current.lines.map((row,i)=>i===index?{...row,quantityPerUnit:e.target.value}:row)}))} /></div><div className="flex items-end"><button type="button" disabled={bomForm.lines.length===1} onClick={()=>setBomForm(current=>({...current,lines:current.lines.filter((_,i)=>i!==index)}))} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-400 disabled:opacity-30">{t('Remove','حذف')}</button></div></div>)}
          </div>
          <button disabled={busy || !items.some(item=>item.is_active && item.item_type==='finished_good')} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{t('Save bill of materials','حفظ قائمة المواد')}</button>
        </form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Saved product recipes','قوائم المواد المحفوظة')}</h3>{billsOfMaterials.length ? <div className="space-y-2">{Object.entries(billsOfMaterials.reduce((groups,line)=>{(groups[line.finished_item_id] ||= []).push(line);return groups;},{})).map(([finishedId,lines])=><div key={finishedId} className="rounded-xl border border-slate-800 p-3"><p className="font-semibold text-white">{itemById[finishedId]?.name || t('Finished product','منتج نهائي')}</p><ul className="mt-2 space-y-1 text-sm text-slate-400">{lines.map(line=><li key={line.id}>{itemById[line.component_item_id]?.name || t('Component','مكون')} — {Number(line.quantity_per_unit).toLocaleString()} {t('per unit','لكل وحدة')}</li>)}</ul><button type="button" onClick={()=>setBomForm({finishedItemId:finishedId,lines:lines.map(line=>({componentItemId:line.component_item_id,quantityPerUnit:String(line.quantity_per_unit)}))})} className="mt-3 text-xs font-semibold text-indigo-400">{t('Edit recipe','تعديل القائمة')}</button></div>)}</div> : <p className="py-6 text-sm text-slate-500">{t('No bills of materials saved yet.','لا توجد قوائم مواد محفوظة بعد.')}</p>}</div>
      </div>}

      {!loading && tab === 'production' && <div className="space-y-4">
        <form onSubmit={addProductionOrder} className={`${panel} space-y-3`}>
          <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-white">{t('Create production order', 'إنشاء أمر إنتاج')}</h3><span className="text-xs text-slate-500">{t('Draft first · stock changes only on posting', 'مسودة أولاً · يتغير المخزون عند الترحيل فقط')}</span></div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><label className={label}>{t('Production date', 'تاريخ الإنتاج')}</label><input required type="date" className={field} value={productionForm.productionDate} onChange={e=>setProductionForm({...productionForm,productionDate:e.target.value})} /></div>
            <div><label className={label}>{t('Order number', 'رقم أمر الإنتاج')}</label><input className={field} value={productionForm.orderNumber} onChange={e=>setProductionForm({...productionForm,orderNumber:e.target.value})} /></div>
            <div><label className={label}>{t('Batch number', 'رقم الدفعة')}</label><input className={field} value={productionForm.batchNumber} onChange={e=>setProductionForm({...productionForm,batchNumber:e.target.value})} /></div>
            <div><label className={label}>{t('Finished product', 'المنتج النهائي')}</label><select required className={field} value={productionForm.finishedItemId} onChange={e=>{setProductionForm({...productionForm,finishedItemId:e.target.value});applyBillOfMaterials(e.target.value,productionForm.plannedQuantity);}}><option value="">{t('Select finished good', 'اختر المنتج النهائي')}</option>{items.filter(item=>item.is_active && item.item_type==='finished_good').map(item=><option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}</select></div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><label className={label}>{t('Raw material location', 'موقع المواد الخام')}</label><select required className={field} value={productionForm.sourceLocationId} onChange={e=>setProductionForm({...productionForm,sourceLocationId:e.target.value})}><option value="">{t('Select location', 'اختر الموقع')}</option>{locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
            <div><label className={label}>{t('Finished goods location', 'موقع المنتج النهائي')}</label><select required className={field} value={productionForm.outputLocationId} onChange={e=>setProductionForm({...productionForm,outputLocationId:e.target.value})}><option value="">{t('Select location', 'اختر الموقع')}</option>{locations.map(location=><option key={location.id} value={location.id}>{location.name}</option>)}</select></div>
            <div><label className={label}>{t('Planned quantity', 'الكمية المخططة')}</label><input required type="number" min="0.0001" step="0.0001" className={field} value={productionForm.plannedQuantity} onChange={e=>{setProductionForm({...productionForm,plannedQuantity:e.target.value});if(productionForm.finishedItemId)applyBillOfMaterials(productionForm.finishedItemId,e.target.value);}} /></div>
            <div><label className={label}>{t('Produced quantity', 'الكمية المنتجة')}</label><input required type="number" min="0.0001" step="0.0001" className={field} value={productionForm.producedQuantity} onChange={e=>setProductionForm({...productionForm,producedQuantity:e.target.value})} /></div>
          </div>
          <div className="space-y-2"><div className="flex items-center justify-between"><label className={label}>{t('Materials consumed', 'المواد المستهلكة')}</label><button type="button" onClick={()=>setProductionMaterials(current=>[...current,{itemId:'',quantityConsumed:'1',unitCost:''}])} className="text-xs font-semibold text-indigo-400">+ {t('Add material', 'إضافة مادة')}</button></div>
            {productionMaterials.map((line,index)=><div key={index} className="grid gap-2 rounded-xl border border-slate-800 p-3 sm:grid-cols-[minmax(0,2fr)_1fr_1fr_auto]">
              <div><label className={label}>{t('Material', 'المادة')}</label><select required className={field} value={line.itemId} onChange={e=>setProductionMaterials(current=>current.map((row,i)=>i===index?{...row,itemId:e.target.value}:row))}><option value="">{t('Select material', 'اختر المادة')}</option>{items.filter(item=>item.is_active && item.item_type!=='finished_good').map(item=><option key={item.id} value={item.id}>{item.name} ({item.base_unit})</option>)}</select></div>
              <div><label className={label}>{t('Quantity used', 'الكمية المستهلكة')}</label><input required type="number" min="0.0001" step="0.0001" className={field} value={line.quantityConsumed} onChange={e=>setProductionMaterials(current=>current.map((row,i)=>i===index?{...row,quantityConsumed:e.target.value}:row))} /></div>
              <div><label className={label}>{t('Unit cost (optional)', 'تكلفة الوحدة (اختياري)')}</label><input type="number" min="0" step="0.0001" className={field} value={line.unitCost} onChange={e=>setProductionMaterials(current=>current.map((row,i)=>i===index?{...row,unitCost:e.target.value}:row))} /></div>
              <div className="flex items-end"><button type="button" disabled={productionMaterials.length===1} onClick={()=>setProductionMaterials(current=>current.filter((_,i)=>i!==index))} className="rounded-lg border border-slate-700 px-3 py-2 text-xs text-slate-400 disabled:opacity-30">{t('Remove','حذف')}</button></div>
            </div>)}
          </div>
          <div><label className={label}>{t('Notes', 'ملاحظات')}</label><input className={field} value={productionForm.notes} onChange={e=>setProductionForm({...productionForm,notes:e.target.value})} /></div>
          <button disabled={busy || !items.some(item=>item.is_active && item.item_type==='finished_good') || !locations.length} className="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{t('Save production draft', 'حفظ مسودة الإنتاج')}</button>
          {!items.some(item=>item.is_active && item.item_type==='finished_good') && <p className="text-xs text-amber-300">{t('Add a finished-good item to your catalog before creating a production order.', 'أضف منتجاً نهائياً إلى الكتالوج قبل إنشاء أمر إنتاج.')}</p>}
        </form>
        <div className={panel}><h3 className="mb-3 font-semibold text-white">{t('Production orders', 'أوامر الإنتاج')}</h3>{productionOrders.length ? <div className="space-y-2">{productionOrders.map(order=><div key={order.id} className="flex flex-col gap-2 rounded-xl border border-slate-800 p-3 sm:flex-row sm:items-center sm:justify-between"><div><div className="flex flex-wrap items-center gap-2"><span className="font-semibold text-white">{order.order_number || order.batch_number || order.id.slice(0,8)}</span><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${order.status==='posted'?'bg-emerald-500/10 text-emerald-300':'bg-amber-500/10 text-amber-300'}`}>{order.status}</span></div><p className="mt-1 text-xs text-slate-500">{order.production_date} · {t('Planned','مخطط')}: {Number(order.planned_quantity).toLocaleString()} · {t('Produced','منتج')}: {Number(order.produced_quantity).toLocaleString()}</p><p className="mt-1 text-xs text-slate-400">{itemById[order.finished_item_id]?.name || t('Finished good','منتج نهائي')} · {order.production_order_materials?.map(line=>`${itemById[line.item_id]?.name || t('Material','مادة')} × ${line.quantity_consumed}`).join(', ')}</p></div>{canPost && order.status==='draft' && <button disabled={busy} onClick={()=>postProductionOrder(order.id)} className="shrink-0 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{t('Post production & update stock','ترحيل الإنتاج وتحديث المخزون')}</button>}</div>)}</div> : <p className="py-6 text-sm text-slate-500">{t('No production orders recorded yet.', 'لا توجد أوامر إنتاج مسجلة بعد.')}</p>}</div>
      </div>}

      {!loading && tab === 'movements' && <div className={panel}>
        <div className="mb-3 flex items-center justify-between gap-2"><div><h3 className="font-semibold text-white">{t('Stock movement ledger', 'سجل حركات المخزون')}</h3><p className="mt-1 text-xs text-slate-500">{t('Posted movements are retained for auditability. Load older entries below.', 'يتم الاحتفاظ بالحركات المرحلة للمراجعة. حمّل السجلات الأقدم أدناه.')}</p></div><span className="text-xs text-slate-400">{movements.length} {t('records','سجل')}</span></div>
        {movements.length ? <div className="overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="text-xs text-slate-500"><tr><th className="py-2">{t('Date','التاريخ')}</th><th>{t('Item','الصنف')}</th><th>{t('Location','الموقع')}</th><th>{t('Reason','السبب')}</th><th className="text-right">{t('Quantity change','تغير الكمية')}</th><th className="text-right">{t('Unit cost','تكلفة الوحدة')}</th></tr></thead><tbody>{movements.map(movement=><tr key={movement.id} className="border-t border-slate-800 text-slate-300"><td className="py-3 whitespace-nowrap">{new Date(movement.created_at).toLocaleString(isArabic ? 'ar-EG' : 'en-US')}</td><td className="font-medium text-white">{itemById[movement.item_id]?.name || t('Unknown item','صنف غير معروف')}</td><td>{locationById[movement.location_id]?.name || '—'}</td><td>{({purchase_received:t('Purchase received','استلام مشتريات'),sale_dispatched:t('Sale dispatched','صرف مبيعات'),transfer_in:t('Transfer in','تحويل وارد'),transfer_out:t('Transfer out','تحويل صادر'),production_consumed:t('Production consumed','استهلاك إنتاج'),production_output:t('Production output','ناتج إنتاج'),adjustment:t('Adjustment','تسوية'),opening_count:t('Opening stock','المخزون الافتتاحي'),customer_return:t('Customer return','مرتجع عميل'),supplier_return:t('Supplier return','مرتجع مورد'),transaction_reversal:t('Transaction reversal','عكس معاملة')}[movement.movement_reason] || movement.movement_reason)}</td><td className={`text-right font-semibold tabular-nums ${Number(movement.quantity_delta)>0?'text-emerald-300':'text-rose-300'}`}>{Number(movement.quantity_delta)>0?'+':''}{Number(movement.quantity_delta).toLocaleString()}</td><td className="text-right tabular-nums">{movement.unit_cost == null ? '—' : Number(movement.unit_cost).toLocaleString()}</td></tr>)}</tbody></table></div> : <p className="py-8 text-center text-sm text-slate-500">{t('No stock movements yet. Post a purchase, sale or transfer to create the first ledger entries.', 'لا توجد حركات مخزون بعد. رحّل عملية شراء أو بيع أو تحويل لإنشاء أول قيود المخزون.')}</p>}
        {historyControls('movements')}
      </div>}
    </section>
  );
}
