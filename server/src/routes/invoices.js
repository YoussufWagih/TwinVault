import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const createInvoiceSchema = z.object({
  organizationId: z.string().uuid(),
  invoiceNumber: z.string().trim().min(1).max(100),
  invoiceDate: z.string().date().optional().nullable(),
  buyerName: z.string().max(200).optional().nullable(),
  supplierName: z.string().max(200).optional().nullable(),
  factoryName: z.string().max(200).optional().nullable(),
  factoryRegion: z.string().max(200).optional().nullable(),
  material: z.string().max(300).optional().nullable(),
  sku: z.string().max(100).optional().nullable(),
  unitCost: z.number().finite().nonnegative().optional().nullable(),
  netSpend: z.number().finite().nonnegative().optional().nullable(),
  marginPercent: z.number().finite().min(0).max(100).optional().nullable(),
  capacity: z.string().max(200).optional().nullable(),
  certifications: z.array(z.string().max(100)).max(50).optional(),
  internships: z.array(z.string().max(160)).max(50).optional(),
  industry: z.string().max(160).optional().nullable(),
  privateTags: z.array(z.string().max(100)).max(100).optional(),
  ocrNotes: z.string().max(10000).optional().nullable(),
  lineItems: z.array(z.object({
    description: z.string().max(500).nullable().optional(),
    quantity: z.number().finite().nonnegative().nullable().optional(),
    unitPrice: z.number().finite().nonnegative().nullable().optional(),
    amount: z.number().finite().nonnegative().nullable().optional(),
  })).max(100).optional(),
});

const invoiceColumns = [
  'id', 'organization_id', 'invoice_number', 'invoice_date', 'buyer_name',
  'supplier_name', 'factory_name', 'factory_region', 'material', 'sku',
  'unit_cost', 'net_spend', 'margin_percent', 'capacity', 'certifications',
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

    const limit = Math.min(
      Math.max(Number.parseInt(req.query.limit ?? '50', 10) || 50, 1),
      100
    );

    const { data, error } = await req.supabase
      .from('invoices')
      .select(invoiceColumns)
      .eq('organization_id', organizationId.data)
      .order('invoice_date', { ascending: false, nullsFirst: false })
      .limit(limit);

    if (error) throw error;

    return res.json({ invoices: data ?? [] });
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
  const row = {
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
    net_spend: input.netSpend ?? null,
    margin_percent: input.marginPercent ?? null,
    capacity: input.capacity ?? null,
    certifications: input.certifications ?? [],
    internships: input.internships ?? [],
    industry: input.industry ?? null,
    private_tags: input.privateTags ?? [],
    ocr_notes: input.ocrNotes ?? null,
    line_items: input.lineItems ?? [],
    created_by: req.user.id,
  };

  try {
    const { data, error } = await req.supabase
      .from('invoices')
      .insert(row)
      .select(invoiceColumns)
      .single();

    if (error) throw error;
    return res.status(201).json({ invoice: data });
  } catch (error) {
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
