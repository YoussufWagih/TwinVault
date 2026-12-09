import { lineAmount, lineTotal } from '../../../shared/invoice.js';
import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const money = z.number().finite().nonnegative().max(90071992547409).refine(
  value => lineAmount(1, value) === value, 'Use at most two decimal places.'
);
const createInvoiceSchema = z.object({
  organizationId: z.string().uuid(),
  currencyCode: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).nullish(),
  sourceDocumentId: z.string().uuid().nullish(),
  confirmAdjustedTotal: z.boolean().optional(),
  invoiceNumber: z.string().trim().min(1).max(100),
  invoiceDate: z.string().date().optional().nullable(),
  buyerName: z.string().max(200).optional().nullable(),
  supplierName: z.string().max(200).optional().nullable(),
  factoryName: z.string().max(200).optional().nullable(),
  factoryRegion: z.string().max(200).optional().nullable(),
  material: z.string().max(300).optional().nullable(),
  sku: z.string().max(100).optional().nullable(),
  unitCost: z.number().finite().nonnegative().lt(1e10).optional().nullable(),
  netSpend: money.nullish(),
  marginPercent: z.number().finite().min(0).max(100).optional().nullable(),
  capacity: z.string().max(200).optional().nullable(),
  certifications: z.array(z.string().max(100)).max(50).optional(),
  internships: z.array(z.string().max(160)).max(50).optional(),
  industry: z.string().max(160).optional().nullable(),
  privateTags: z.array(z.string().max(100)).max(100).optional(),
  ocrNotes: z.string().max(10000).optional().nullable(),
  lineItems: z.array(z.object({
    description: z.string().max(500).nullable().optional(),
    quantity: z.number().finite().nonnegative().max(1e12).nullable().optional(),
    unitPrice: z.number().finite().nonnegative().max(1e12).nullable().optional(),
    amount: money.nullish(),
  })).max(100).optional(),
});

const invoiceColumns = [
  'id', 'organization_id', 'invoice_number', 'invoice_date', 'buyer_name',
  'supplier_name', 'factory_name', 'factory_region', 'material', 'sku',
  'unit_cost', 'currency_code', 'net_spend', 'margin_percent', 'capacity', 'certifications',
  'internships', 'industry', 'private_tags', 'ocr_notes', 'line_items', 'created_by',
  'created_at', 'updated_at',
].join(',');

router.get('/', async (req, res, next) => {
  try {
    const organizationId = z.string().uuid().safeParse(req.query.organizationId);

    if (!organizationId.success) {
      return res.status(400).json({
        error: 'A valid organization ID is required.',
      });
    }

    const page = z.object({
      limit: z.coerce.number().int().min(1).max(100).default(50),
      offset: z.coerce.number().int().min(0).max(2147483500).default(0),
    }).safeParse(req.query);
    if (!page.success) return res.status(400).json({ error: 'Invalid invoice page.' });
    const { limit, offset } = page.data;
    const { data, error } = await req.supabase
      .from('invoices')
      .select(invoiceColumns + ',documents(id,original_filename)')
      .eq('organization_id', organizationId.data)
      .order('invoice_date', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + limit);

    if (error) throw error;
    return res.json({ invoices: (data ?? []).slice(0, limit), hasMore: data?.length > limit });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  const parsed = createInvoiceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid invoice data.', details: parsed.error.flatten() });
  }

  const input = parsed.data;
  const lines = (input.lineItems || []).map(item => ({
    ...item, amount: item.amount ?? lineAmount(item.quantity, item.unitPrice),
  }));
  const subtotal = lineTotal(lines);
  if (lines.some(item => item.amount != null && !money.safeParse(item.amount).success)
      || (subtotal != null && !money.safeParse(subtotal).success)) {
    return res.status(400).json({ error: 'Line amounts exceed the supported range.' });
  }
  const adjusted = lines.some(item => {
    const calculated = lineAmount(item.quantity, item.unitPrice);
    return calculated != null && calculated !== item.amount;
  }) || (subtotal != null && input.netSpend != null && input.netSpend !== subtotal);
  if (adjusted && !input.confirmAdjustedTotal) {
    return res.status(400).json({ error: 'Review and confirm the adjusted totals before saving.' });
  }
  const row = {
    currency_code: input.currencyCode ?? null,
    organization_id: input.organizationId,
    invoice_number: input.invoiceNumber,
    invoice_date: input.invoiceDate ?? null,
    buyer_name: input.buyerName ?? null,
    supplier_name: input.supplierName ?? null,
    factory_name: input.factoryName ?? null,
    factory_region: input.factoryRegion ?? null,
    material: input.material ?? null,
    sku: input.sku ?? null,
    unit_cost: input.unitCost ?? null,
    net_spend: input.netSpend ?? subtotal,
    margin_percent: input.marginPercent ?? null,
    capacity: input.capacity ?? null,
    certifications: input.certifications ?? [],
    internships: input.internships ?? [],
    industry: input.industry ?? null,
    private_tags: input.privateTags ?? [],
    ocr_notes: input.ocrNotes ?? null,
    line_items: lines,
    created_by: req.user.id,
  };

  try {
    const { data, error } = input.sourceDocumentId
      ? await req.supabase.rpc('create_invoice_with_document', {
        invoice_data: row, source_document_id: input.sourceDocumentId,
      }).single()
      : await req.supabase.from('invoices').insert(row).select(invoiceColumns).single();

    if (error) throw error;
    return res.status(201).json({ invoice: data });
  } catch (error) {
    if (error?.code === 'P0002') {
      return res.status(409).json({ error: 'The file is unavailable or already linked. Refresh the file list.' });
    }
    // The invoice number is unique within each organization. Return a clear,
    // non-sensitive conflict instead of an opaque server error.
    if (error?.code === '23505') {
      return res.status(409).json({
        error: 'An invoice with this invoice number already exists in this workspace.',
      });
    }
    return next(error);
  }
});

export default router;
