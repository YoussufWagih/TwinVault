import { useEffect, useRef, useState } from 'react';
import { Download, LockKeyhole, RefreshCw } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { matchesLoadedInvoiceQuery } from '../lib/search';

const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-100 disabled:opacity-50';
const panel = 'rounded-xl border border-slate-200 bg-white p-4 [overflow-wrap:anywhere]';
const reasons = {
  opening_count: ['Opening count', 'رصيد افتتاحي'],
  purchase_received: ['Purchase received', 'استلام مشتريات'],
  sale_dispatched: ['Sale dispatched', 'شحن مبيعات'],
  transfer_in: ['Transfer in', 'تحويل وارد'],
  transfer_out: ['Transfer out', 'تحويل صادر'],
  production_consumed: ['Production input', 'استهلاك إنتاج'],
  production_output: ['Production output', 'إنتاج تام'],
  adjustment: ['Adjustment', 'تسوية'],
  customer_return: ['Customer return', 'مرتجع عميل'],
  supplier_return: ['Supplier return', 'مرتجع مورد'],
  transaction_reversal: ['Reversal', 'عكس المعاملة'],
};

// Use the existing user session, invoice pagination and RLS-scoped download API.
// Never mount a team editor, upload picker or posting form in this view.
export default function ReadOnlyWorkspace({
  t, language, setLanguage, organizations, organizationId, selectWorkspace, signOut,
  accessToken, money, records, loading, invoiceError, more, loadMore, reload, error,
}) {
  const [query, setQuery] = useState('');
  const [stock, setStock] = useState(false);
  const [downloading, setDownloading] = useState('');
  const [failed, setFailed] = useState(false);
  const download = useRef(null);
  useEffect(() => () => download.current?.abort(), [accessToken]);
  const visible = records.filter(r => r.organizationId === organizationId && matchesLoadedInvoiceQuery(r, query));
  const arabic = language === 'ar';

  async function getOriginal(id) {
    download.current?.abort();
    const current = new AbortController();
    download.current = current;
    setFailed(false);
    setDownloading(id);
    try {
      const { signedUrl } = await apiRequest('/api/v1/documents/' + id + '/download',
        { accessToken, signal: current.signal });
      if (!current.signal.aborted) window.location.assign(signedUrl);
    } catch {
      if (!current.signal.aborted) setFailed(true);
    } finally {
      if (current === download.current) setDownloading('');
    }
  }

  return <main lang={language} dir={arabic ? 'rtl' : 'ltr'} className="min-h-screen bg-slate-50 text-slate-900">
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-5 sm:py-9">
      <header className="flex flex-wrap items-center gap-2">
        <h1 className="me-auto text-xl font-bold tracking-tight">TwinVault</h1>
        <button className={button} onClick={() => setLanguage(arabic ? 'en' : 'ar')}>{t('عربي', 'English')}</button>
        <button className={button} onClick={signOut}>{t('Sign out', 'تسجيل الخروج')}</button>
      </header>
      <section className="flex gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
        <LockKeyhole size={20} className="mt-1 shrink-0" />
        <div><h2 className="font-semibold">{t('Read-only workspace', 'مساحة العمل للقراءة فقط')}</h2>
          <p className="mt-1 text-sm">{t('Changes are paused. You can check invoices and stock and download original files.',
            'تم إيقاف التعديلات مؤقتًا. يمكنك مراجعة الفواتير والمخزون وتنزيل الملفات الأصلية.')}</p>
        </div>
      </section>
      <div className="flex flex-wrap items-center gap-2">
        {organizations.length > 0 && <select className="min-h-11 min-w-0 max-w-full flex-1 rounded-lg border border-slate-300 bg-white px-3"
          aria-label={t('Workspace', 'مساحة العمل')} value={organizationId} onChange={e => selectWorkspace(e.target.value)}>
          {organizations.map(({ organizations: org }) => org && <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>}
        <button className={button} onClick={reload}><RefreshCw size={16} />{t('Refresh', 'تحديث')}</button>
      </div>
      {error ? <p role="alert">{error}</p> : !organizationId ? <p>{t('No active workspace.', 'لا توجد مساحة عمل نشطة.')}</p> : <>
        <nav className="flex gap-2">
          {[t('Invoices', 'الفواتير'), t('Stock history', 'سجل المخزون')].map((label, i) =>
            <button key={label} aria-pressed={stock === Boolean(i)} onClick={() => setStock(Boolean(i))}
              className={button + ' aria-pressed:border-indigo-700 aria-pressed:bg-indigo-700 aria-pressed:text-white'}>{label}</button>)}
        </nav>
        {stock ? <Stock {...{ organizationId, accessToken, language, t }} /> : <>
          <input type="search" className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3"
            aria-label={t('Search loaded invoices', 'بحث في الفواتير المحملة')} placeholder={t('Search loaded invoices', 'بحث في الفواتير المحملة')}
            value={query} onChange={e => setQuery(e.target.value)} />
          {failed && <p role="alert">{t('Download failed. Try again.', 'تعذر التنزيل. حاول مرة أخرى.')}</p>}
          {visible.map(r => <article className={panel} key={r.dbId}>
            <div className="flex flex-wrap justify-between gap-2">
              <h3 className="text-lg font-semibold"><bdi>{r.firmName || t('Supplier unspecified', 'المورد غير محدد')}</bdi></h3>
              <strong className="text-indigo-800" dir="ltr">{money(r.netSpend, r.currencyCode)}</strong>
            </div>
            <p className="mt-1 text-sm text-slate-600">{t('Invoice', 'فاتورة')} <bdi>{r.id}</bdi> · <bdi>{r.date || t('Undated', 'بلا تاريخ')}</bdi></p>
            {r.material && <p className="mt-2">{r.material}</p>}
            {r.documents.map(doc => <button key={doc.id} disabled={Boolean(downloading)} className={button + ' mt-3 me-2 max-w-full text-start'}
              onClick={() => getOriginal(doc.id)}><Download size={16} className="shrink-0" />
              <bdi>{doc.original_filename || t('Download original', 'تنزيل الأصل')}</bdi></button>)}
          </article>)}
          {invoiceError && <p role="alert">{invoiceError}</p>}
          {!visible.length && !loading && !invoiceError && <p>{t('No matching invoices.', 'لا توجد فواتير مطابقة.')}</p>}
          {loading && <p role="status">{t('Loading invoices…', 'جارٍ تحميل الفواتير…')}</p>}
          {more && !invoiceError && <button className={button} disabled={loading} onClick={loadMore}>{t('Older invoices', 'فواتير أقدم')}</button>}
        </>}
      </>}
    </div>
  </main>;
}

function Stock({ organizationId, accessToken, language, t }) {
  const [data, setData] = useState(null);
  const [cursor, setCursor] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const get = resource => apiRequest('/api/v1/inventory/' + resource + '?organizationId=' + encodeURIComponent(organizationId), {
      accessToken, signal: controller.signal,
    });
    Promise.all([get('items'), get('locations'), get('stock')]).then(([{ items }, { locations }, { balances }]) => {
      if (!controller.signal.aborted) setData({
        items: new Map(items.map(i => [i.id, i])), locations: new Map(locations.map(l => [l.id, l.name])), balances,
      });
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [organizationId, accessToken]);
  const [page, setPage] = useState(null);
  function changePage(next) {
    setPage(null);
    setCursor(next);
  }
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ organizationId, ...(cursor && { cursor }) });
    apiRequest('/api/v1/inventory/movements?' + params, { accessToken, signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setPage(result); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [organizationId, accessToken, cursor]);
  if (failed) return <p role="alert">{t('Could not load stock. Refresh to retry.', 'تعذر تحميل المخزون. اضغط تحديث للمحاولة مرة أخرى.')}</p>;
  if (!data) return <p role="status">{t('Loading stock…', 'جارٍ تحميل المخزون…')}</p>;
  function row(key, itemId, locationId, quantity, note) {
    const item = data.items.get(itemId);
    return <li key={key} className="flex flex-wrap justify-between gap-2 border-t border-slate-200 py-3">
      <span><bdi>{item?.name || itemId}{item?.sku && ' · ' + item.sku}</bdi> / <bdi>{data.locations.get(locationId) || locationId}</bdi>
        {note && <small className="block text-slate-600">{note}</small>}</span>
      <strong dir="ltr">{quantity} {item?.base_unit}</strong>
    </li>;
  }
  return <>
    <section className={panel}><h2 className="mb-3 text-lg font-semibold">{t('Stock by location', 'المخزون حسب الموقع')}</h2>
      {!data.balances.length && <p>{t('No outstanding balances.', 'لا توجد أرصدة حالية.')}</p>}
      <ul>{data.balances.map(b => row(b.itemId + ':' + b.locationId, b.itemId, b.locationId, b.quantity))}</ul>
    </section>
    <section className={panel}><h2 className="mb-3 text-lg font-semibold">{t('Movements', 'حركات المخزون')}</h2>
      {!page ? <p role="status">{t('Loading…', 'جارٍ التحميل…')}</p> : <>
        {!page.movements.length && <p>{t('No movements.', 'لا توجد حركات.')}</p>}
        <ul>{page.movements.map(m => row(m.id, m.item_id, m.location_id, m.quantity_delta,
          (Object.hasOwn(reasons, m.movement_reason) ? t(...reasons[m.movement_reason]) : m.movement_reason) +
          ' · ' + new Date(m.created_at).toLocaleString(language === 'ar' ? 'ar-EG' : 'en-US')))}</ul>
        <div className="flex flex-wrap gap-2">
          {cursor && <button className={button} onClick={() => changePage('')}>{t('Latest', 'الأحدث')}</button>}
          {page.nextCursor && <button className={button} onClick={() => changePage(page.nextCursor)}>{t('Older movements', 'حركات أقدم')}</button>}
        </div>
      </>}
    </section>
  </>;
}
