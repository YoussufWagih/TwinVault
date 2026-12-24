export function blankInvoice(sourceDocumentId = null) {
  return {
    currencyCode: '', sourceDocumentId,
    invoiceNumber: '',
    invoiceDate: '',
    buyerName: '',
    supplierName: '',
    factoryName: '',
    factoryRegion: '',
    material: '',
    sku: '',
    unitCost: '',
    netSpend: '',
    marginPercent: '',
    industry: '',
    capacity: '',
    ocrNotes: '',
    lineItems: [],
  };
}
