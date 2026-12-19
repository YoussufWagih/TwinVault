import { lineAmount, lineTotal } from '../../../shared/invoice.js';
import { Router } from 'express';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';

const router = Router();
const bucket = 'private-invoices';
// The currently used Azure F0 tier accepts up to 4 MiB per analysis.
// Private archival storage has a separate, larger limit.
const defaultOcrMaxMiB = 4;
// Azure F0 silently processes only the first two pages of larger PDFs.
const maxOcrPdfPages = 2;
const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex');
const jpegSignature = Buffer.from('ffd8ff', 'hex');
const archiveMaxMiB = 25;
const bytesPerMiB = 1024 * 1024;

function ocrMaxMiB() {
  const configured = Number(process.env.AZURE_DOCUMENT_INTELLIGENCE_MAX_FILE_MIB);
  return Number.isInteger(configured) && configured >= 1 && configured <= archiveMaxMiB
    ? configured
    : defaultOcrMaxMiB;
}
const apiVersion = '2024-11-30';
const pollIntervalMs = 1500;
const maxPollAttempts = 60;

function readField(fields, key) {
  const field = fields?.[key];
  if (!field) return null;
  if (typeof field.valueString === 'string') return field.valueString;
  if (typeof field.valueDate === 'string') return field.valueDate;
  if (typeof field.valueNumber === 'number') return field.valueNumber;
  if (typeof field.valueInteger === 'number') return field.valueInteger;
  if (typeof field.valueCurrency?.amount === 'number') return field.valueCurrency.amount;
  if (typeof field.content === 'string') return field.content;
  return null;
}

const monthNames = ['january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december'];

const egyptianMonthNames = [
  ['يناير'], ['فبراير'], ['مارس'], ['ابريل'], ['مايو'], ['يونيو', 'يونيه'],
  ['يوليو', 'يوليه'], ['اغسطس'], ['سبتمبر'], ['اكتوبر'], ['نوفمبر'], ['ديسمبر'],
];

function normalizeOcrText(value) {
  return value.normalize('NFKC')
    .replace(/[٠-٩۰-۹]/g, char => String(char.charCodeAt(0) - (char <= '٩' ? 0x660 : 0x6f0)))
    .replace(/[أإآ]/g, 'ا')
    .replace(/[\p{M}\p{Cf}ـ]/gu, '').trim();
}

function calendarDate(year, month, day) {
  if (year < 1 || month < 1 || month > 12 || day < 1) return null;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

export function normalizeInvoiceDate(field) {
  if (!field) return null;

  for (const candidate of [field.valueDate, field.valueString, field.content]) {
    if (typeof candidate !== 'string') continue;
    const value = normalizeOcrText(candidate);
    const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/i);
    if (iso) {
      const normalized = calendarDate(...iso.slice(1, 4).map(Number));
      if (normalized) return normalized;
      continue;
    }

    // Read the printed calendar day directly. Date.parse interprets named-month
    // dates at local midnight, which can move them back a day when converted to UTC.
    const arabic = value.match(/^(\d{1,2})\s+(\p{Script=Arabic}+)\s+(\d{4})(?:\s*م)?$/u);
    if (arabic) {
      const [, day, name, year] = arabic;
      const month = egyptianMonthNames.findIndex(names => names.includes(name)) + 1;
      const normalized = calendarDate(Number(year), month, Number(day));
      if (normalized) return normalized;
      continue;
    }
    const dayFirst = value.match(/^(\d{1,2})\s+([a-z]+)\.?,?\s+(\d{4})$/i);
    const monthFirst = value.match(/^([a-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})$/i);
    if (!dayFirst && !monthFirst) continue;
    const [, day, name, year] = dayFirst || [null, monthFirst[2], monthFirst[1], monthFirst[3]];
    const month = monthNames.findIndex((full) => full === name.toLowerCase() || full.slice(0, 3) === name.toLowerCase()) + 1;
    const normalized = calendarDate(Number(year), month, Number(day));
    if (normalized) return normalized;
  }

  return null;
}

function readLineItem(item, key) {
  const field = item?.valueObject?.[key];
  if (!field) return null;
  if (typeof field.valueString === 'string') return field.valueString;
  if (typeof field.valueNumber === 'number') return field.valueNumber;
  if (typeof field.valueInteger === 'number') return field.valueInteger;
  if (typeof field.valueCurrency?.amount === 'number') return field.valueCurrency.amount;
  if (typeof field.content === 'string') return field.content;
  return null;
}

export function normalizeInvoiceCurrency(fields) {
  const total = fields?.InvoiceTotal;
  const codeField = readField(fields, 'CurrencyCode');
  const normalizeCode = code => {
    const trimmed = typeof code === 'string' ? code.trim().toUpperCase() : '';
    return /^[A-Z]{3}$/.test(trimmed) ? trimmed : null;
  };
  const modelCode = normalizeCode(total?.valueCurrency?.currencyCode);
  const statedCode = normalizeCode(codeField);
  const explicitEgp = [codeField, total?.content].some(value =>
    typeof value === 'string' &&
    /(?:^|[^\p{L}])(?:EGP|جنيه(?:ا)?\s+مصري(?:ا)?|ج\s*\.\s*م\.?)(?:$|[^\p{L}])/iu
      .test(normalizeOcrText(value))
  );
  // Don't infer a currency from a bare currency symbol or the workspace locale.
  // Conflicting signals should stay blank for human review.
  const codes = new Set([modelCode, statedCode, explicitEgp ? 'EGP' : null].filter(Boolean));
  return codes.size === 1 ? codes.values().next().value : null;
}

function normalizeInvoiceResult(result) {
  const document = result?.documents?.[0];
  const fields = document?.fields ?? {};
  const rawText = typeof result?.content === 'string' ? result.content.slice(0, 10000) : '';
  const lineItems = (fields.Items?.valueArray ?? []).slice(0, 100).map((item) => {
    const quantity = readLineItem(item, 'Quantity');
    const unitPrice = readLineItem(item, 'UnitPrice');
    const detectedAmount = readLineItem(item, 'Amount');
    const calculatedAmount = typeof quantity === 'number' && typeof unitPrice === 'number'
      ? lineAmount(quantity, unitPrice)
      : null;

    return {
      description: readLineItem(item, 'Description'),
      descriptionConfidence: item?.valueObject?.Description?.confidence ?? null,
      quantity,
      unitPrice,
      amount: detectedAmount ?? calculatedAmount,
    };
  });
  const materials = [...new Set(
    lineItems.map((item) => item.description?.trim()).filter(Boolean)
  )];
  const invoiceTotal = readField(fields, 'InvoiceTotal');
  const canCalculateTotal = lineItems.length > 0 && lineItems.every(
    (item) => typeof item.amount === 'number' && Number.isFinite(item.amount)
  );
  const calculatedTotal = canCalculateTotal
    ? lineTotal(lineItems)
    : null;

  return {
    invoiceNumber: readField(fields, 'InvoiceId'),
    invoiceDate: normalizeInvoiceDate(fields.InvoiceDate),
    buyerName: readField(fields, 'CustomerName'),
    supplierName: readField(fields, 'VendorName'),
    // A single invoice may contain many materials. Never represent only its first item.
    material: materials.length ? materials.join(', ') : null,
    // Unit cost is only meaningful as an invoice-level value for a single-item invoice.
    unitCost: lineItems.length === 1 ? lineItems[0].unitPrice : null,
    // Prefer the invoice's explicit total; use a complete line-item sum only as a fallback.
    netSpend: invoiceTotal ?? calculatedTotal,
    currencyCode: normalizeInvoiceCurrency(fields),
    lineItems,
    rawText,
    modelId: result?.modelId ?? 'prebuilt-invoice',
  };
}

router.post('/:documentId/extract', async (req, res, next) => {
  const parsed = z.string().uuid().safeParse(req.params.documentId);
  if (!parsed.success) {
    return res.status(400).json({ error: 'A valid document ID is required.' });
  }

  if (process.env.VITE_ENABLE_INVOICE_OCR !== 'true') {
    return res.status(503).json({
      error: 'Automatic extraction is not enabled. Your original is still saved. Choose Enter manually to link it to the invoice.',
    });
  }

  const endpoint = process.env.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT?.trim().replace(/\/+$/, '');
  const apiKey = process.env.AZURE_DOCUMENT_INTELLIGENCE_KEY?.trim();
  if (!endpoint || !apiKey) {
    return res.status(503).json({
      error: 'Automatic extraction is not available here yet. Your original is still saved. You can enter the invoice manually.',
    });
  }

  const maxMiB = ocrMaxMiB();
  const maxBytes = maxMiB * bytesPerMiB;
  const rejectLargeFile = () => res.status(413).json({
    error: `Automatic extraction supports files up to ${maxMiB} MB. Your original is still saved. Enter the invoice manually or upload a smaller scan.`,
  });

  try {
    const { data: document, error: lookupError } = await req.supabase
      .from('documents')
      .select('id, organization_id, storage_path, original_filename, content_type, size_bytes')
      .eq('id', parsed.data)
      .single();

    if (lookupError) throw lookupError;
    if (document.size_bytes > maxBytes) return rejectLargeFile();
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(document.content_type)) {
      return res.status(415).json({ error: 'Only PDF, JPG, and PNG files can be extracted.' });
    }

    const { data: file, error: downloadError } = await req.supabase
      .storage
      .from(bucket)
      .download(document.storage_path);
    if (downloadError) throw downloadError;

    // Check the stored object as well as the browser-supplied metadata.
    if (file.size > maxBytes) return rejectLargeFile();
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.byteLength > maxBytes) return rejectLargeFile();
    const manualEntry = (code, error) => res.status(422).json({
      code,
      error: `${error} Your original is still saved. Choose Enter manually to link it to the invoice.`,
    });

    let expectedPages = 1;
    if (document.content_type === 'application/pdf') {
      try {
        const pdf = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
        expectedPages = pdf.getPageCount();
      } catch {
        return manualEntry('OCR_PDF_UNREADABLE', 'The PDF page count could not be verified.');
      }
      if (!expectedPages) return manualEntry('OCR_PDF_UNREADABLE', 'The PDF page count could not be verified.');
      if (expectedPages > maxOcrPdfPages) {
        return manualEntry('OCR_PDF_PAGE_LIMIT', `Automatic extraction supports PDFs of up to ${maxOcrPdfPages} pages.`);
      }
    } else {
      const signature = document.content_type === 'image/png' ? pngSignature : jpegSignature;
      if (!bytes.subarray(0, signature.length).equals(signature)) {
        return manualEntry('OCR_IMAGE_FORMAT', 'The saved file does not match its image format.');
      }
    }

    const analyzeUrl = new URL(
      `/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=${apiVersion}`,
      `${endpoint}/`
    );
    const analyzeResponse = await fetch(analyzeUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        'Ocp-Apim-Subscription-Key': apiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: bytes,
      signal: AbortSignal.timeout(30000),
    });

    if (analyzeResponse.status === 429) {
      return res.status(429).json({ error: 'Automatic extraction is busy. Try again shortly or enter the invoice manually.' });
    }
    if (!analyzeResponse.ok) {
      const details = await analyzeResponse.json().catch(() => null);
      console.error('Azure invoice analysis request failed:', analyzeResponse.status, details?.error?.code);
      return res.status(502).json({ error: 'Azure could not start invoice extraction. Check the Azure resource configuration and document format.' });
    }

    const operationLocation = analyzeResponse.headers.get('operation-location');
    if (!operationLocation) {
      return res.status(502).json({ error: 'Azure did not return an extraction operation.' });
    }

    const operationUrl = new URL(operationLocation);
    if (operationUrl.origin !== new URL(endpoint).origin) {
      return res.status(502).json({ error: 'Azure returned an unexpected extraction endpoint.' });
    }

    let analysis;
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
      const pollResponse = await fetch(operationUrl, {
        redirect: 'error',
        headers: { 'Ocp-Apim-Subscription-Key': apiKey },
        signal: AbortSignal.timeout(15000),
      });
      if (pollResponse.status === 429) {
        return res.status(429).json({ error: 'Automatic extraction is busy. Try again shortly or enter the invoice manually.' });
      }
      if (!pollResponse.ok) {
        return res.status(502).json({ error: 'Azure could not return the extraction result.' });
      }

      analysis = await pollResponse.json();
      if (analysis.status === 'succeeded') break;
      if (analysis.status === 'failed') {
        console.error('Azure invoice extraction failed:', analysis.error?.code);
        return res.status(422).json({ error: 'Azure could not extract this invoice. Try a clearer scan or image.' });
      }
    }

    if (analysis?.status !== 'succeeded' || !analysis.analyzeResult) {
      return res.status(504).json({ error: 'Invoice extraction took too long. Please try again.' });
    }

    // Reject before normalizing: even the browser must not see partial rows,
    // since it can calculate a total from the returned line items.
    const pages = analysis.analyzeResult.pages;
    const pageNumbers = new Set(Array.isArray(pages) ? pages.map(page => page?.pageNumber) : []);
    if (!Array.isArray(pages) || pages.length !== expectedPages ||
      Array.from({ length: expectedPages }, (_, i) => i + 1).some(page => !pageNumbers.has(page))) {
      return manualEntry('OCR_INCOMPLETE', 'Automatic extraction could not verify that it read every page.');
    }

    return res.json({
      documentId: document.id,
      extraction: normalizeInvoiceResult(analysis.analyzeResult),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
