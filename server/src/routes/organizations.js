import { Router } from 'express';
import { z } from 'zod';

const router = Router();
const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(160),
});

router.get('/', async (req, res, next) => {
  try {
    const { data, error } = await req.supabase
      .from('organization_memberships')
      .select('role,status,created_at,organizations(id,name,created_at)')
      .eq('user_id', req.user.id)
      .eq('status', 'active');

    if (error) throw error;
    return res.json({ organizations: data ?? [] });
  } catch (error) {
    return next(error);
  }
});

router.post('/', async (req, res, next) => {
  const parsed = createOrganizationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid organization name.', details: parsed.error.flatten() });
  }

  try {
    const { data, error } = await req.supabase.rpc('create_organization_for_current_user', {
      organization_name: parsed.data.name,
    });
    if (error) throw error;
    return res.status(201).json({ organizationId: data });
  } catch (error) {
    return next(error);
  }
});

export default router;
