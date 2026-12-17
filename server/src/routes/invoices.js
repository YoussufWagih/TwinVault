import { lineAmount, lineTotal, INVOICE_MATERIAL_LIMIT } from '../../../shared/invoice.js';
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
  material: z.string().max(INVOICE_MATERIAL_LIMIT).optional().nullable(),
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

const invoiceVersionSchema = z.object({
  organizationId: z.string().uuid(),
  updatedAt: z.iso.datetime({ offset: true }),
});
const updateInvoiceSchema = createInvoiceSchema.omit({
  sourceDocumentId: true, certifications: true, internships: true, privateTags: true, confirmAdjustedTotal: true,
}).required().extend({
  updatedAt: invoiceVersionSchema.shape.updatedAt,
  confirmAdjustedTotal: z.boolean().optional(),
}).strict();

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

router.get('/:invoiceId', async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.invoiceId);
  const organizationId = z.string().uuid().safeParse(req.query.organizationId);
  if (!id.success || !organizationId.success) {
    return res.status(400).json({ error: 'A valid invoice and workspace are required.' });
  }
  try {
    const { data, error } = await req.supabase
      .from('invoices').select(invoiceColumns + ',documents(id,original_filename)')
      .eq('organization_id', organizationId.data).eq('id', id.data).maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: 'Invoice not found in this workspace.' });
    return res.json({ invoice: data });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  return saveInvoice(req, res, next);
});

router.patch('/:invoiceId', (req, res, next) => saveInvoice(req, res, next, req.params.invoiceId));

async function saveInvoice(req, res, next, invoiceId) {
  if (invoiceId !== undefined && !z.string().uuid().safeParse(invoiceId).success) {
    return res.status(400).json({ error: 'A valid invoice ID is required.' });
  }
  const parsed = (invoiceId ? updateInvoiceSchema : createInvoiceSchema).safeParse(req.body);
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
    net_spend: invoiceId ? input.netSpend : (input.netSpend ?? subtotal),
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
    if (invoiceId) {
      // Do not write ownership, tenant fields, source files or hidden annotations.
      const editable = { ...row };
      for (const key of ['organization_id', 'created_by', 'certifications', 'internships', 'private_tags']) {
        delete editable[key];
      }
      const { data, error } = await req.supabase.from('invoices').update(editable)
        .eq('organization_id', input.organizationId).eq('id', invoiceId)
        .eq('updated_at', input.updatedAt).select(invoiceColumns).maybeSingle();
      if (error) throw error;
      if (!data) return invoiceConflict(res);
      return res.json({ invoice: data });
    }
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
        error: error.message?.includes('invoices_org_supplier_invoice_number_uidx')
          ? 'An invoice with this number and supplier already exists in this workspace.'
          : 'An invoice with this invoice number already exists in this workspace.',
      });
    }
    return next(error);
  }
}

function invoiceConflict(res) {
  return res.status(409).json({
    error: 'The invoice changed or you do not have permission. Reload invoices and try again.',
  });
}

router.delete('/:invoiceId', async (req, res, next) => {
  const id = z.string().uuid().safeParse(req.params.invoiceId);
  const parsed = invoiceVersionSchema.strict().safeParse(req.body);
  if (!id.success || !parsed.success) {
    return res.status(400).json({ error: 'A valid invoice, workspace and version are required.' });
  }
  try {
    // RLS permits owner/admin only. The composite FK rejects an attached source
    // even if it was linked after the confirmation dialog opened.
    const { data, error } = await req.supabase.from('invoices').delete()
      .eq('organization_id', parsed.data.organizationId).eq('id', id.data)
      .eq('updated_at', parsed.data.updatedAt).select('id').maybeSingle();
    if (error?.code === '23503') {
      return res.status(409).json({ error: 'This invoice has a linked source file and was not deleted.' });
    }
    if (error) throw error;
    if (!data) return invoiceConflict(res);
    return res.json({ deletedId: data.id });
  } catch (error) {
    return next(error);
  }
});

export default router;
