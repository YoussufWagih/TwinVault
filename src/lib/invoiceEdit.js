// Keep the database's exact version including fractional seconds; Date would
// round it to milliseconds, causing false conflicts on PostgreSQL rows.
export function editInvoiceDraft(record) {
  const str = value => value == null ? '' : String(value);
  return {
    sourceDocumentId: null,
    currencyCode: str(record.currencyCode),
    invoiceNumber: record.id,
    invoiceDate: record.date,
    buyerName: record.buyer,
    supplierName: record.firmName,
    factoryName: record.factory,
    factoryRegion: record.factoryRegion,
    material: record.material,
    sku: record.sku,
    unitCost: str(record.unitCost),
    netSpend: str(record.netSpend),
    marginPercent: str(record.margin),
    industry: record.industry,
    capacity: record.capacity,
    ocrNotes: record.ocrNotes,
    lineItems: record.lineItems.map(item => ({
      description: str(item.description), quantity: str(item.quantity),
      unitPrice: str(item.unitPrice), amount: str(item.amount),
    })),
  };
}
