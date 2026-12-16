import { lineAmount } from '../../../shared/invoice.js';
import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const organizationIdSchema = z.string().uuid();

function historyPage(query, dateSchema) {
  const cursorSchema = z.string().max(90).transform(value => value.split('~'))
    .pipe(z.tuple([dateSchema, z.string().uuid()]));
  return z.object({
    organizationId: organizationIdSchema,
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: cursorSchema.optional(),
  }).safeParse(query);
}

async function readHistory(supabase, table, columns, dateColumn, { organizationId, limit, cursor }) {
  let query = supabase.from(table).select(columns).eq('organization_id', organizationId);
  // Both cursor values are strictly validated before entering the PostgREST filter.
  if (cursor) {
    const [date, id] = cursor;
    query = query.or(`${dateColumn}.lt.${date},and(${dateColumn}.eq.${date},id.lt.${id})`);
  }
  const { data, error } = await query.order(dateColumn, { ascending: false })
    .order('id', { ascending: false }).limit(limit + 1);
  if (error) throw error;
  const rows = (data ?? []).slice(0, limit);
  const last = data?.length > limit ? rows.at(-1) : null;
  return { rows, nextCursor: last ? `${last[dateColumn]}~${last.id}` : null };
}

const partnerSchema = z.object({
  organizationId: organizationIdSchema,
  name: z.string().trim().min(1).max(200),
  partnerType: z.enum(['supplier', 'customer', 'both']),
  email: z.string().email().max(254).optional().nullable(),
  phone: z.string().max(50).optional().nullable(),
  address: z.string().max(500).optional().nullable(),
  taxIdentifier: z.string().max(100).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
});

const itemSchema = z.object({
  organizationId: organizationIdSchema,
  sku: z.string().trim().max(100).optional().nullable(),
  name: z.string().trim().min(1).max(200),
  itemType: z.enum(['raw_material', 'finished_good', 'traded_good']),
  baseUnit: z.string().trim().min(1).max(32),
  description: z.string().max(2000).optional().nullable(),
  reorderLevel: z.number().finite().nonnegative().optional(),
});

const locationSchema = z.object({
  organizationId: organizationIdSchema,
  name: z.string().trim().min(1).max(160),
  locationType: z.enum(['warehouse', 'factory', 'retail', 'port', 'other']).optional(),
  address: z.string().max(500).optional().nullable(),
});

const transactionSchema = z.object({
  organizationId: organizationIdSchema,
  transactionType: z.enum(['purchase', 'sale', 'transfer', 'adjustment', 'production']),
  transactionDate: z.string().date().optional().nullable(),
  partnerId: z.string().uuid().optional().nullable(),
  sourceLocationId: z.string().uuid().optional().nullable(),
  destinationLocationId: z.string().uuid().optional().nullable(),
  currencyCode: z.string().regex(/^[A-Z]{3}$/).default('USD'),
  referenceNumber: z.string().trim().max(120).optional().nullable(),
  notes: z.string().max(5000).optional().nullable(),
  lines: z.array(z.object({
    itemId: z.string().uuid(),
    quantity: z.number().finite().positive(),
    unitPrice: z.number().finite().nonnegative().optional().nullable(),
    lineTotal: z.number().finite().nonnegative().optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
  })).min(1).max(200),
});

const billOfMaterialsSchema = z.object({
  organizationId: organizationIdSchema,
  finishedItemId: z.string().uuid(),
  lines: z.array(z.object({
    componentItemId: z.string().uuid(),
    quantityPerUnit: z.number().finite().positive(),
  })).min(1).max(200),
});

const productionOrderSchema = z.object({
  organizationId: organizationIdSchema,
  orderNumber: z.string().trim().max(120).optional().nullable(),
  productionDate: z.string().date().optional().nullable(),
  batchNumber: z.string().trim().max(120).optional().nullable(),
  sourceLocationId: z.string().uuid(),
  outputLocationId: z.string().uuid(),
  finishedItemId: z.string().uuid(),
  plannedQuantity: z.number().finite().positive(),
  producedQuantity: z.number().finite().positive(),
  notes: z.string().max(5000).optional().nullable(),
  materials: z.array(z.object({
    itemId: z.string().uuid(),
    quantityConsumed: z.number().finite().positive(),
    unitCost: z.number().finite().nonnegative().optional().nullable(),
  })).min(1).max(200),
});

function sendValidationError(res, parsed, message) {
  return res.status(400).json({ error: message, details: parsed.error.flatten() });
}

router.get('/partners', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    const { data, error } = await req.supabase.from('business_partners')
      .select('id,organization_id,name,partner_type,email,phone,address,tax_identifier,notes,is_active,created_at')
      .eq('organization_id', parsed.data).order('name').limit(500);
    if (error) throw error;
    return res.json({ partners: data ?? [] });
  } catch (error) { return next(error); }
});

router.post('/partners', async (req, res, next) => {
  const parsed = partnerSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid partner data.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.from('business_partners').insert({
      organization_id: input.organizationId, name: input.name, partner_type: input.partnerType,
      email: input.email ?? null, phone: input.phone ?? null, address: input.address ?? null,
      tax_identifier: input.taxIdentifier ?? null, notes: input.notes ?? null, created_by: req.user.id,
    }).select('*').single();
    if (error) throw error;
    return res.status(201).json({ partner: data });
  } catch (error) { return next(error); }
});

router.get('/items', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    const { data, error } = await req.supabase.from('inventory_items')
      .select('id,organization_id,sku,name,item_type,base_unit,description,reorder_level,is_active,created_at')
      .eq('organization_id', parsed.data).order('name').limit(1000);
    if (error) throw error;
    return res.json({ items: data ?? [] });
  } catch (error) { return next(error); }
});

router.post('/items', async (req, res, next) => {
  const parsed = itemSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid inventory item data.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.from('inventory_items').insert({
      organization_id: input.organizationId, sku: input.sku || null, name: input.name,
      item_type: input.itemType, base_unit: input.baseUnit, description: input.description ?? null,
      reorder_level: input.reorderLevel ?? 0, created_by: req.user.id,
    }).select('*').single();
    if (error) throw error;
    return res.status(201).json({ item: data });
  } catch (error) {
    if (error?.code === '23505') return res.status(409).json({ error: 'That SKU is already in use in this workspace.' });
    return next(error);
  }
});

router.get('/locations', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    const { data, error } = await req.supabase.from('storage_locations')
      .select('id,organization_id,name,location_type,address,is_active,created_at')
      .eq('organization_id', parsed.data).order('name').limit(500);
    if (error) throw error;
    return res.json({ locations: data ?? [] });
  } catch (error) { return next(error); }
});

router.post('/locations', async (req, res, next) => {
  const parsed = locationSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid storage location data.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.from('storage_locations').insert({
      organization_id: input.organizationId, name: input.name,
      location_type: input.locationType ?? 'warehouse', address: input.address ?? null,
      created_by: req.user.id,
    }).select('*').single();
    if (error) throw error;
    return res.status(201).json({ location: data });
  } catch (error) {
    if (error?.code === '23505') return res.status(409).json({ error: 'A location with that name already exists in this workspace.' });
    return next(error);
  }
});

router.get('/transactions', async (req, res, next) => {
  const parsed = historyPage(req.query, z.iso.date());
  if (!parsed.success) return res.status(400).json({ error: 'Invalid transaction history page.' });
  try {
    const { rows, nextCursor } = await readHistory(req.supabase, 'business_transactions',
      'id,organization_id,transaction_type,status,reference_number,transaction_date,partner_id,source_location_id,destination_location_id,currency_code,notes,created_by,created_at,business_transaction_lines(id,item_id,quantity,unit_price,line_total,notes)',
      'transaction_date', parsed.data);
    return res.json({ transactions: rows, nextCursor });
  } catch (error) { return next(error); }
});

router.post('/opening-stock', async (req, res, next) => {
  const parsed = z.strictObject({
    organizationId: organizationIdSchema,
    itemId: z.string().uuid(),
    locationId: z.string().uuid(),
    quantity: z.number().finite().min(0.0001).max(999999999.9999),
  }).safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid opening stock count.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.rpc('record_opening_stock', {
      input_organization_id: input.organizationId,
      input_item_id: input.itemId,
      input_location_id: input.locationId,
      input_quantity: input.quantity,
    });
    if (error?.code === '42501') return res.status(403).json({ error: 'Only inventory managers can record opening stock.' });
    if (error?.code === '23505') return res.status(409).json({
      code: 'OPENING_STOCK_EXISTS', error: 'This item already has stock history at that location.',
    });
    if (error?.code === '22023') return res.status(400).json({ error: error.message });
    if (error) throw error;
    return res.status(201).json({ transactionId: data, status: 'posted' });
  } catch (error) { return next(error); }
});

router.post('/transactions', async (req, res, next) => {
  const parsed = transactionSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid transaction data.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.rpc('create_business_transaction', {
      input_organization_id: input.organizationId,
      input_transaction_type: input.transactionType,
      input_transaction_date: input.transactionDate ?? null,
      input_partner_id: input.partnerId ?? null,
      input_source_location_id: input.sourceLocationId ?? null,
      input_destination_location_id: input.destinationLocationId ?? null,
      input_currency_code: input.currencyCode,
      input_reference_number: input.referenceNumber ?? null,
      input_notes: input.notes ?? null,
      input_lines: input.lines.map((line) => ({
        itemId: line.itemId, quantity: line.quantity, unitPrice: line.unitPrice ?? null,
        lineTotal: lineAmount(line.quantity, line.unitPrice), notes: line.notes ?? null,
      })),
    });
    if (error) {
      if (error.code === '42501') return res.status(403).json({ error: 'You do not have permission to create transactions in this workspace.' });
      if (['22023', '23503', '23514', '22P02'].includes(error.code)) {
        return res.status(400).json({ error: error.message || 'The transaction data is invalid.' });
      }
      throw error;
    }
    return res.status(201).json({ transactionId: data, status: 'draft' });
  } catch (error) { return next(error); }
});

router.post('/transactions/:transactionId/post', async (req, res, next) => {
  const parsed = z.string().uuid().safeParse(req.params.transactionId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid transaction ID is required.' });
  try {
    const { data, error } = await req.supabase.rpc('post_business_transaction', {
      target_transaction_id: parsed.data,
    });
    if (error) {
      if (['42501'].includes(error.code)) return res.status(403).json({ error: 'You do not have permission to post this transaction.' });
      if (['22023', 'P0002'].includes(error.code)) return res.status(400).json({ error: error.message });
      throw error;
    }
    return res.json({ result: data });
  } catch (error) { return next(error); }
});

router.post('/transactions/:transactionId/reverse', async (req, res, next) => {
  const parsed = z.object({ transactionId: z.string().uuid(), organizationId: organizationIdSchema })
    .safeParse({ transactionId: req.params.transactionId, organizationId: req.body?.organizationId });
  if (!parsed.success) return res.status(400).json({ error: 'Valid workspace and transaction IDs are required.' });
  try {
    const { data, error } = await req.supabase.rpc('reverse_business_transaction', {
      input_organization_id: parsed.data.organizationId,
      target_transaction_id: parsed.data.transactionId,
    });
    if (error) {
      if (error.code === '42501') return res.status(403).json({ error: 'You do not have permission to reverse this transaction.' });
      if (error.code === 'P0002') return res.status(404).json({ error: 'Transaction not found in this workspace.' });
      if (error.code === '23514') return res.status(409).json({ error: 'Not enough stock remains at the original receiving location to reverse this transaction.' });
      if (error.code === '22023') return res.status(409).json({ error: 'This transaction cannot be reversed.' });
      throw error;
    }
    return res.json({ result: data });
  } catch (error) { return next(error); }
});

router.get('/bills-of-materials', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    const { data, error } = await req.supabase.from('bill_of_material_lines')
      .select('id,organization_id,finished_item_id,component_item_id,quantity_per_unit,notes,created_at')
      .eq('organization_id', parsed.data)
      .order('finished_item_id').order('created_at');
    if (error) throw error;
    return res.json({ billsOfMaterials: data ?? [] });
  } catch (error) { return next(error); }
});

router.post('/bills-of-materials', async (req, res, next) => {
  const parsed = billOfMaterialsSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid bill of materials.');
  const input = parsed.data;
  const componentIds = input.lines.map((line) => line.componentItemId);
  if (new Set(componentIds).size !== componentIds.length) {
    return res.status(400).json({ error: 'Each component can appear only once in a bill of materials.' });
  }
  try {
    const { data, error } = await req.supabase.rpc('save_bill_of_material', {
      input_organization_id: input.organizationId,
      input_finished_item_id: input.finishedItemId,
      input_lines: input.lines.map((line) => ({
        componentItemId: line.componentItemId,
        quantityPerUnit: line.quantityPerUnit,
      })),
    });
    if (error) {
      if (error.code === '42501') return res.status(403).json({ error: 'Only workspace managers can edit bills of materials.' });
      if (['22023', '23503', '23514', '22P02'].includes(error.code)) return res.status(400).json({ error: error.message || 'The bill of materials is invalid.' });
      throw error;
    }
    return res.json({ savedComponents: data });
  } catch (error) { return next(error); }
});

router.get('/production-orders', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    const { data, error } = await req.supabase.from('production_orders')
      .select('id,organization_id,order_number,status,production_date,batch_number,source_location_id,output_location_id,finished_item_id,planned_quantity,produced_quantity,notes,posted_at,created_at,production_order_materials(id,item_id,quantity_consumed,unit_cost)')
      .eq('organization_id', parsed.data)
      .order('production_date', { ascending: false })
      .limit(100);
    if (error) throw error;
    return res.json({ productionOrders: data ?? [] });
  } catch (error) { return next(error); }
});

router.post('/production-orders', async (req, res, next) => {
  const parsed = productionOrderSchema.safeParse(req.body);
  if (!parsed.success) return sendValidationError(res, parsed, 'Invalid production order data.');
  const input = parsed.data;
  try {
    const { data, error } = await req.supabase.rpc('create_production_order', {
      input_organization_id: input.organizationId,
      input_order_number: input.orderNumber ?? null,
      input_production_date: input.productionDate ?? null,
      input_batch_number: input.batchNumber ?? null,
      input_source_location_id: input.sourceLocationId,
      input_output_location_id: input.outputLocationId,
      input_finished_item_id: input.finishedItemId,
      input_planned_quantity: input.plannedQuantity,
      input_produced_quantity: input.producedQuantity,
      input_notes: input.notes ?? null,
      input_materials: input.materials.map((line) => ({
        itemId: line.itemId,
        quantityConsumed: line.quantityConsumed,
        unitCost: line.unitCost ?? null,
      })),
    });
    if (error) {
      if (error.code === '42501') return res.status(403).json({ error: 'You do not have permission to create production orders in this workspace.' });
      if (['22023', '23503', '23514', '22P02'].includes(error.code)) return res.status(400).json({ error: error.message || 'The production order data is invalid.' });
      throw error;
    }
    return res.status(201).json({ productionOrderId: data, status: 'draft' });
  } catch (error) { return next(error); }
});

router.post('/production-orders/:productionOrderId/post', async (req, res, next) => {
  const parsed = z.string().uuid().safeParse(req.params.productionOrderId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid production order ID is required.' });
  try {
    const { data, error } = await req.supabase.rpc('post_production_order', {
      target_production_order_id: parsed.data,
    });
    if (error) {
      if (error.code === '42501') return res.status(403).json({ error: 'You do not have permission to post this production order.' });
      if (['22023', 'P0002'].includes(error.code)) return res.status(400).json({ error: error.message });
      throw error;
    }
    return res.json({ result: data });
  } catch (error) { return next(error); }
});

router.get('/movements', async (req, res, next) => {
  const parsed = historyPage(req.query, z.iso.datetime({ offset: true }));
  if (!parsed.success) return res.status(400).json({ error: 'Invalid stock history page.' });
  try {
    const { rows, nextCursor } = await readHistory(req.supabase, 'stock_movements',
      'id,organization_id,transaction_id,transaction_line_id,item_id,location_id,quantity_delta,unit_cost,movement_reason,created_by,created_at',
      'created_at', parsed.data);
    return res.json({ movements: rows, nextCursor });
  } catch (error) { return next(error); }
});

router.get('/stock', async (req, res, next) => {
  const parsed = organizationIdSchema.safeParse(req.query.organizationId);
  if (!parsed.success) return res.status(400).json({ error: 'A valid organization ID is required.' });
  try {
    // Supabase caps result sets. Fetch in a stable order until the last page.
    const data = [];
    const size = 500;
    for (;;) {
      const { data: page, error } = await req.supabase.from('inventory_stock_balances')
        .select('item_id,location_id,quantity_on_hand')
        .eq('organization_id', parsed.data)
        .order('item_id').order('location_id')
        .range(data.length, data.length + size - 1);
      if (error) throw error;
      data.push(...(page ?? []));
      if (!page || page.length < size) break;
    }
    return res.json({
      balances: (data ?? []).map((row) => ({
        itemId: row.item_id,
        locationId: row.location_id,
        quantity: Number(row.quantity_on_hand),
      })),
    });
  } catch (error) { return next(error); }
});

export default router;
