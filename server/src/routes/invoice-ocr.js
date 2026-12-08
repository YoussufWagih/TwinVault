import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const bucket = 'private-invoices';
const maxFileSize = 25 * 1024 * 1024;
const apiVersion = '2024-11-30';
const pollIntervalMs = 1500;
const maxPollAttempts = 60;

function readField(fields, key) {
  const field = fields?.[key];
  if (!field) return null;
  if (typeof field.valueString === 'string') return field.valueString;
  if (typeof field.valueDate === 'string') return field.valueDate;
  if (typeof field.valueNumber === 'number') return field.valueNumber;
  if (typeof field.valueCurrency?.amount === 'number') return field.valueCurrency.amount;
  if (typeof field.content === 'string') return field.content;
  return null;
}

function readLineItem(item, key) {
  const field = item?.valueObject?.[key];
  if (!field) return null;
  if (typeof field.valueString === 'string') return field.valueString;
  if (typeof field.valueNumber === 'number') return field.valueNumber;
  if (typeof field.valueCurrency?.amount === 'number') return field.valueCurrency.amount;
  return null;
}

function normalizeInvoiceResult(result) {
  const document = result?.documents?.[0];
  const fields = document?.fields ?? {};
  const firstItem = fields.Items?.valueArray?.[0] ?? null;
  const rawText = typeof result?.content === 'string' ? result.content.slice(0, 10000) : '';

  return {
    invoiceNumber: readField(fields, 'InvoiceId'),
    invoiceDate: readField(fields, 'InvoiceDate'),
    buyerName: readField(fields, 'CustomerName'),
    supplierName: readField(fields, 'VendorName'),
    material: readLineItem(firstItem, 'Description'),
    unitCost: readLineItem(firstItem, 'UnitPrice'),
    netSpend: readField(fields, 'InvoiceTotal'),
    currencyCode: fields.InvoiceTotal?.valueCurrency?.currencyCode ?? readField(fields, 'CurrencyCode'),
    lineItems: (fields.Items?.valueArray ?? []).slice(0, 100).map((item) => ({
      description: readLineItem(item, 'Description'),
      quantity: readLineItem(item, 'Quantity'),
      unitPrice: readLineItem(item, 'UnitPrice'),
      amount: readLineItem(item, 'Amount'),
    })),
    rawText,
    modelId: result?.modelId ?? 'prebuilt-invoice',
  };
}

router.post('/:documentId/extract', async (req, res, next) => {
  const parsed = z.string().uuid().safeParse(req.params.documentId);
  if (!parsed.success) {
    return res.status(400).json({ error: 'A valid document ID is required.' });
  }

  const endpoint = process.env.AZURE_DOCUMENT_INTELLIGENCE_ENDPOINT?.trim().replace(/\/+$/, '');
  const apiKey = process.env.AZURE_DOCUMENT_INTELLIGENCE_KEY?.trim();
  if (!endpoint || !apiKey) {
    return res.status(503).json({
      error: 'Arabic and English invoice extraction is not configured yet. Add the Azure Document Intelligence endpoint and key to the API environment.',
    });
  }

  try {
    const { data: document, error: lookupError } = await req.supabase
      .from('documents')
      .select('id, organization_id, storage_path, original_filename, content_type, size_bytes')
      .eq('id', parsed.data)
      .single();

    if (lookupError) throw lookupError;
    if (document.size_bytes > maxFileSize) {
      return res.status(413).json({ error: 'This document exceeds the OCR file-size limit.' });
    }
    if (!['application/pdf', 'image/jpeg', 'image/png'].includes(document.content_type)) {
      return res.status(415).json({ error: 'Only PDF, JPG, and PNG files can be extracted.' });
    }

    const { data: file, error: downloadError } = await req.supabase
      .storage
      .from(bucket)
      .download(document.storage_path);
    if (downloadError) throw downloadError;

    const bytes = Buffer.from(await file.arrayBuffer());
    const analyzeUrl = new URL(
      `/documentintelligence/documentModels/prebuilt-invoice:analyze?api-version=${apiVersion}`,
      `${endpoint}/`
    );
    const analyzeResponse = await fetch(analyzeUrl, {
      method: 'POST',
      headers: {
        'Ocp-Apim-Subscription-Key': apiKey,
        'Content-Type': 'application/octet-stream',
      },
      body: bytes,
      signal: AbortSignal.timeout(30000),
    });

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
        headers: { 'Ocp-Apim-Subscription-Key': apiKey },
        signal: AbortSignal.timeout(15000),
      });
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

    return res.json({
      documentId: document.id,
      extraction: normalizeInvoiceResult(analysis.analyzeResult),
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
