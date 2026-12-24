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
    return res.json({ organizations: data ?? [], ...(req.app.locals.readOnly && { readOnly: true }) });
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

async function teamRequest(req, res, next, name, args, key) {
  try {
    const { data, error } = await req.supabase.rpc(name, args);
    if (error) throw error;
    return res.json(key ? { [key]: data } : { saved: true });
  } catch (error) {
    if (error.code === '42501') return res.status(403).json({ error: 'Workspace administrator access required.' });
    if (error.code === 'P0002') return res.status(404).json({ error: 'This entry is unavailable or has expired.' });
    if (error.code === '23505') return res.status(409).json({ error: 'This account already belongs to the workspace.' });
    return next(error);
  }
}

router.get('/invitations', (req, res, next) =>
  teamRequest(req, res, next, 'my_workspace_invitations', {}, 'invitations'));

router.post('/invitations/:id/accept', (req, res, next) => {
  if (!z.uuid().safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid invitation.' });
  return teamRequest(req, res, next, 'accept_workspace_invitation', { invitation_id: req.params.id }, 'organizationId');
});

const role = z.enum(['employee', 'manager']);
const teamAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('invite'), email: z.string().trim().email().max(254), role }),
  z.object({ action: z.literal('role'), id: z.uuid(), role }),
  z.object({ action: z.enum(['suspend', 'restore', 'revoke']), id: z.uuid() }),
]);

router.get('/:id/team', (req, res, next) => {
  if (!z.uuid().safeParse(req.params.id).success) return res.status(400).json({ error: 'Invalid workspace.' });
  return teamRequest(req, res, next, 'workspace_team', { workspace_id: req.params.id }, 'members');
});

router.post('/:id/team', (req, res, next) => {
  const parsed = teamAction.safeParse(req.body);
  if (!z.uuid().safeParse(req.params.id).success || !parsed.success) {
    return res.status(400).json({ error: 'Invalid team request.' });
  }
  const { action, id, email, role: requestedRole } = parsed.data;
  return teamRequest(req, res, next, 'manage_workspace_team', {
    workspace_id: req.params.id, operation: action, target_id: id ?? null,
    recipient: email ?? null, desired_role: requestedRole ?? null,
  });
});

export default router;
