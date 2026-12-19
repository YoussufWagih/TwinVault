import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const bucket = 'private-invoices';
const allowedTypes = ['application/pdf', 'image/jpeg', 'image/png'];
const maxFileSize = 25 * 1024 * 1024;

const createDocumentSchema = z.object({
  organizationId: z.string().uuid(),
  invoiceId: z.string().uuid().optional().nullable(),
  storagePath: z.string().min(1).max(512),
  originalFilename: z.string().trim().min(1).max(255),
  contentType: z.enum(allowedTypes),
  sizeBytes: z.number().int().positive().max(maxFileSize),
});

const documentColumns = 'id, organization_id, invoice_id, storage_path, original_filename, content_type, size_bytes, uploaded_by, created_at';

router.get('/', async (req, res, next) => {
  try {
    const parsed = z.string().uuid().safeParse(req.query.organizationId);
    if (!parsed.success) {
      return res.status(400).json({ error: 'A valid organization ID is required.' });
    }

    const { data, error } = await req.supabase
      .from('documents')
      .select(documentColumns)
      .eq('organization_id', parsed.data)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) throw error;
    return res.json({ documents: data ?? [] });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  const parsed = createDocumentSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid document metadata.', details: parsed.error.flatten() });
  }

  const input = parsed.data;
  const expectedPrefix = `${input.organizationId}/${req.user.id}/`;
  if (!input.storagePath.startsWith(expectedPrefix)
    || input.storagePath.includes('..')
    || !allowedTypes.includes(input.contentType)
    || input.sizeBytes > maxFileSize) {
    return res.status(400).json({ error: 'The uploaded file metadata is not valid.' });
  }

  try {
    const { data, error } = await req.supabase
      .from('documents')
      .insert({
        organization_id: input.organizationId,
        invoice_id: input.invoiceId ?? null,
        storage_path: input.storagePath,
        original_filename: input.originalFilename,
        content_type: input.contentType,
        size_bytes: input.sizeBytes,
        uploaded_by: req.user.id,
      })
      .select(documentColumns)
      .single();

    if (!error) return res.status(201).json({ document: data });
    if (error.code !== '23505') throw error;

    // The storage path is unique. A retry after a lost response can recover
    // the same row, but only through the current user's normal RLS permissions.
    const { data: existing, error: lookupError } = await req.supabase
      .from('documents')
      .select(documentColumns)
      .eq('organization_id', input.organizationId)
      .eq('uploaded_by', req.user.id)
      .eq('storage_path', input.storagePath)
      .maybeSingle();

    if (lookupError) throw lookupError;
    if (!existing || existing.original_filename !== input.originalFilename
      || existing.content_type !== input.contentType || existing.size_bytes !== input.sizeBytes
      || (input.invoiceId != null && input.invoiceId !== existing.invoice_id)) {
      return res.status(409).json({ error: 'Could not confirm this file registration.' });
    }
    return res.json({ document: existing });
  } catch (error) {
    return next(error);
  }
});

router.get('/:documentId/download', async (req, res, next) => {
  const parsed = z.string().uuid().safeParse(req.params.documentId);
  if (!parsed.success) {
    return res.status(400).json({ error: 'A valid document ID is required.' });
  }

  try {
    const { data: document, error: lookupError } = await req.supabase
      .from('documents')
      .select('storage_path, original_filename')
      .eq('id', parsed.data)
      .single();

    if (lookupError) throw lookupError;

    const { data, error } = await req.supabase
      .storage
      .from(bucket)
      .createSignedUrl(document.storage_path, 60, {
        download: document.original_filename,
      });

    if (error) throw error;
    return res.json({ signedUrl: data.signedUrl });
  } catch (error) {
    return next(error);
  }
});

export default router;
