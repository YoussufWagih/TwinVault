import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import ocrRouter, { normalizeInvoiceCurrency, normalizeInvoiceDate } from '../src/routes/invoice-ocr.js';

test('keeps valid ISO invoice dates in YYYY-MM-DD format', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-06-02' }), '2030-06-02');
});

test('normalizes an ISO date-time value to its calendar date', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-06-02T00:00:00Z' }), '2030-06-02');
});

test('recognizes unambiguous month-name invoice dates', () => {
  assert.equal(normalizeInvoiceDate({ content: 'June 2, 2030' }), '2030-06-02');
  assert.equal(normalizeInvoiceDate({ valueString: '2 June 2030' }), '2030-06-02');
});

test('does not guess ambiguous numeric date formats', () => {
  assert.equal(normalizeInvoiceDate({ content: '06/02/2030' }), null);
});

test('rejects impossible ISO calendar dates', () => {
  assert.equal(normalizeInvoiceDate({ valueDate: '2030-02-30' }), null);
});

test('returns null when Azure did not provide a usable date', () => {
  assert.equal(normalizeInvoiceDate(null), null);
  assert.equal(normalizeInvoiceDate({ content: 'Invoice date not found' }), null);
});

test('validates leap years and named-month calendar dates without rolling over', () => {
  assert.equal(normalizeInvoiceDate({ content: 'Feb. 29, 2028' }), '2028-02-29');
  assert.equal(normalizeInvoiceDate({ content: '30 February 2030' }), null);
  assert.equal(normalizeInvoiceDate({ content: '2030-06-02 extra text' }), null);
});

test('reads Egyptian Arabic dates without guessing numeric order or Hijri equivalents', () => {
  assert.equal(normalizeInvoiceDate({ content: '١٣ مارس ٢٠٢٥' }), '2025-03-13');
  assert.equal(normalizeInvoiceDate({ content: '‏۲۹ فِبراير ۲۰۲۸ م' }), '2028-02-29');
  assert.equal(normalizeInvoiceDate({ content: '٥ أُكتوبر ٢٠٢٥' }), '2025-10-05');
  assert.equal(normalizeInvoiceDate({ content: '٢٠٢٥-٠٣-١٣' }), '2025-03-13');
  assert.equal(normalizeInvoiceDate({ content: '١٣/٣/٢٠٢٥' }), null);
  assert.equal(normalizeInvoiceDate({ content: '٣٠ فبراير ٢٠٢٥' }), null);
  assert.equal(normalizeInvoiceDate({ content: '١٣ رمضان ١٤٤٦' }), null);
});

test('recognizes EGP from explicit OCR currency fields but rejects ambiguity', () => {
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '٤٥٠٫٠٠ جنيه مصري' } }), 'EGP');
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '٤٥٠٫٠٠ ج.م.' } }), 'EGP');
  assert.equal(normalizeInvoiceCurrency({ CurrencyCode: { valueString: 'egp' } }), 'EGP');
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '450 EGP', valueCurrency: { currencyCode: 'EGP' } } }), 'EGP');
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '450 EGP', valueCurrency: { currencyCode: 'USD' } } }), null);
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '£450.00' } }), null);
  assert.equal(normalizeInvoiceCurrency({ InvoiceTotal: { content: '450.00' }, VendorName: { content: 'EGP Supplies' } }), null);
});

const png = await readFile(new URL('../../docs/fixtures/synthetic-invoice.png', import.meta.url));

const runExtraction = async (t, {
  reportedSize, fileSize, limit, analyze, bytes = png, contentType = 'image/png', enabled = 'true',
} = {}) => {
  t.mock.property(process, 'env', {
    ...process.env,
    VITE_ENABLE_INVOICE_OCR: enabled,
    AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT: 'https://ocr.example.test',
    AZURE_DOCUMENT_INTELLIGENCE_KEY: 'synthetic-test-only',
    AZURE_DOCUMENT_INTELLIGENCE_MAX_FILE_MIB: limit ?? '',
  });
  const external = t.mock.method(globalThis, 'fetch', async (...args) => {
    assert.ok(analyze, 'The oversized file must never be sent to Azure');
    return analyze(...args);
  });
  let storageReads = 0;
  const request = {
    params: { documentId: 'a9d141d9-45fa-49a9-9671-5b744d5644bd' },
    supabase: {
      from: () => ({
        select: () => ({ eq: () => ({ single: async () => ({
          data: { id: 'test-document', size_bytes: reportedSize ?? bytes.length, content_type: contentType, storage_path: 'synthetic' },
        }) }) }),
      }),
      storage: {
        from: () => ({ download: async () => {
          storageReads += 1;
          const content = fileSize == null ? bytes : Buffer.concat([bytes], fileSize);
          return { data: new Blob([content]) };
        } }),
      },
    },
  };
  const response = {
    code: 200,
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  const extraction = ocrRouter.stack.find(({ route }) => route?.path === '/:documentId/extract').route.stack[0].handle;
  await extraction(request, response, (error) => { throw error; });
  return { code: response.code, data: response.data, storageReads, external: external.mock.callCount() };
};

test('oversize invoice metadata is rejected before reading storage or calling Azure', async (t) => {
  const result = await runExtraction(t, { reportedSize: 4 * 1024 * 1024 + 1 });
  assert.equal(result.code, 413);
  assert.match(result.data.error, /4 MB.*original is still saved.*manually/);
  assert.equal(result.storageReads, 0);
  assert.equal(result.external, 0);
});

test('the stored file size is checked independently of upload metadata', async (t) => {
  const result = await runExtraction(t, { fileSize: 4 * 1024 * 1024 + 1 });
  assert.equal(result.code, 413);
  assert.equal(result.storageReads, 1);
  assert.equal(result.external, 0);
});

test('a deliberately raised archive-bounded OCR limit still handles Azure throttling', async (t) => {
  const result = await runExtraction(t, {
    fileSize: 4 * 1024 * 1024 + 1,
    limit: '5',
    analyze: async (url, options) => {
      assert.equal(url.origin, 'https://ocr.example.test');
      assert.equal(options.redirect, 'error');
      assert.equal(options.body.byteLength, 4 * 1024 * 1024 + 1);
      return new Response(null, { status: 429 });
    },
  });
  assert.equal(result.code, 429);
  assert.match(result.data.error, /busy.*enter the invoice manually/);
  assert.equal(result.external, 1);
});

test('a synthetic Azure response completes the extraction flow without saving an invoice', async (t) => {
  const result = await runExtraction(t, {
    analyze: async (url, options) => {
      assert.equal(options.redirect, 'error');
      if (url.pathname.endsWith(':analyze')) {
        return new Response(null, { status: 202, headers: { 'operation-location': 'https://ocr.example.test/result' } });
      }
      assert.equal(url.pathname, '/result');
      return Response.json({
        status: 'succeeded',
        analyzeResult: { pages: [{ pageNumber: 1 }], documents: [{ fields: {
          InvoiceId: { valueString: 'TV-QA-FIXTURE' },
          InvoiceDate: { content: '١٣ مارس ٢٠٢٥' },
          InvoiceTotal: { valueCurrency: { amount: 450, currencyCode: 'EGP' } },
        } }] },
      });
    },
  });
  assert.equal(result.code, 200);
  assert.equal(result.data.extraction.invoiceNumber, 'TV-QA-FIXTURE');
  assert.equal(result.data.extraction.invoiceDate, '2025-03-13');
  assert.equal(result.data.extraction.netSpend, 450);
  assert.equal(result.data.extraction.currencyCode, 'EGP');
  assert.equal(result.external, 2);
});

test('the synthetic USD layout preserves date, three prices and dimensions; a missing date stays blank', async (t) => {
  for (const withDate of [true, false]) {
    await t.test(withDate ? 'date printed' : 'date omitted', async (subtest) => {
      const rows = [['Logo', 1, 500, 500], ['Banner (2x6m)', 2, 45, 90], ['Poster (1x2m)', 3, 55, 165]];
      const result = await runExtraction(subtest, {
        analyze: async (url) => {
          if (url.pathname.endsWith(':analyze')) {
            return new Response(null, { status: 202, headers: { 'operation-location': 'https://ocr.example.test/result' } });
          }
          return Response.json({
            status: 'succeeded',
            analyzeResult: { pages: [{ pageNumber: 1 }], documents: [{ fields: {
              InvoiceId: { valueString: withDate ? 'TV-USD-755' : 'TV-USD-756' },
              ...(withDate ? { InvoiceDate: { content: '02 June, 2030' } } : {}),
              InvoiceTotal: { valueCurrency: { amount: 755, currencyCode: 'USD' } },
              Items: { valueArray: rows.map(([description, quantity, unitPrice, amount]) => ({
                valueObject: {
                  Description: { valueString: description },
                  Quantity: { valueNumber: quantity },
                  UnitPrice: { valueCurrency: { amount: unitPrice } },
                  Amount: { valueCurrency: { amount } },
                },
              })) },
            } }] },
          });
        },
      });
      assert.equal(result.code, 200);
      const extraction = result.data.extraction;
      assert.equal(extraction.invoiceDate, withDate ? '2030-06-02' : null);
      assert.equal(extraction.currencyCode, 'USD');
      assert.equal(extraction.netSpend, 755);
      assert.equal(extraction.unitCost, null);
      assert.deepEqual(extraction.lineItems.map(({ description, quantity, unitPrice, amount }) =>
        [description, quantity, unitPrice, amount]), rows);
    });
  }
});

async function invoicePdf(amounts) {
  const pdf = await PDFDocument.create();
  amounts.forEach((amount, index) => {
    const page = pdf.addPage();
    page.drawText(`Synthetic invoice - line ${index + 1}: EGP ${amount}`, { x: 30, y: 700 });
  });
  return pdf.save();
}

const mockPdfAnalysis = (pageNumbers) => async (url) => {
  if (url.pathname.endsWith(':analyze')) {
    return new Response(null, {
      status: 202, headers: { 'operation-location': 'https://ocr.example.test/result' },
    });
  }
  return Response.json({
    status: 'succeeded',
    analyzeResult: {
      pages: pageNumbers.map(pageNumber => ({ pageNumber })),
      documents: [{ fields: {
        Items: { valueArray: [300, 150].map(amount => ({
          valueObject: { Amount: { valueCurrency: { amount, currencyCode: 'EGP' } } },
        })) },
      } }],
    },
  });
};

test('keeps a three-page PDF available for manual entry without calling Azure', async (t) => {
  const result = await runExtraction(t, {
    bytes: await invoicePdf([300, 150, 50]), contentType: 'application/pdf',
  });
  assert.equal(result.code, 422);
  assert.equal(result.data.code, 'OCR_PDF_PAGE_LIMIT');
  assert.match(result.data.error, /original is still saved.*Enter manually/);
  assert.equal(result.data.extraction, undefined);
  assert.equal(result.storageReads, 1);
  assert.equal(result.external, 0);
});

test('rejects an unreadable PDF and a PDF mislabeled as PNG', async (t) => {
  for (const [bytes, contentType, code] of [
    [Buffer.from('%PDF-1.7\n'), 'application/pdf', 'OCR_PDF_UNREADABLE'],
    [await invoicePdf([300, 150, 50]), 'image/png', 'OCR_IMAGE_FORMAT'],
  ]) {
    await t.test(code, async (subtest) => {
      const result = await runExtraction(subtest, { bytes, contentType });
      assert.equal(result.code, 422);
      assert.equal(result.data.code, code);
      assert.equal(result.data.extraction, undefined);
      assert.equal(result.external, 0);
    });
  }
});

test('does not return suggestions for incomplete Azure PDF results', async (t) => {
  const bytes = await invoicePdf([300, 150]);
  for (const pages of [[], [1], [1, 1], [1, 3]]) {
    await t.test(`received pages ${JSON.stringify(pages)}`, async (subtest) => {
      const result = await runExtraction(subtest, {
        bytes, contentType: 'application/pdf', analyze: mockPdfAnalysis(pages),
      });
      assert.equal(result.code, 422);
      assert.equal(result.data.code, 'OCR_INCOMPLETE');
      assert.equal(result.data.extraction, undefined);
      assert.equal(result.external, 2);
    });
  }
});

test('returns a two-page PDF suggestion only when Azure confirms both pages', async (t) => {
  const result = await runExtraction(t, {
    bytes: await invoicePdf([300, 150]), contentType: 'application/pdf',
    analyze: mockPdfAnalysis([1, 2]),
  });
  assert.equal(result.code, 200);
  assert.equal(result.data.extraction.netSpend, 450);
  assert.equal(result.data.extraction.lineItems.length, 2);
});


test('OCR remains off unless explicitly opted in, even with credentials present', async (t) => {
  const result = await runExtraction(t, { enabled: '' });
  assert.equal(result.code, 503);
  assert.match(result.data.error, /not enabled.*original is still saved.*Enter manually/);
  assert.equal(result.storageReads, 0);
  assert.equal(result.external, 0);
});
