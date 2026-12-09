import { useEffect, useState } from 'react';
import { apiRequest } from '../lib/api';

const button = 'rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50';
const field = 'rounded-lg border border-slate-700 bg-slate-950 p-2 text-sm text-white min-w-0';
const base = '/api/v1/organizations';

export default function WorkspaceTeam({ accessToken, workspaceId, memberships, onSelect, t, locked }) {
  const [invitations, setInvitations] = useState([]);
  const [members, setMembers] = useState([]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [version, setVersion] = useState(0);
  const current = memberships.find(m => m.organizations?.id === workspaceId);
  const canManage = ['admin', 'owner'].includes(current?.role);
  const teamPath = base + '/' + workspaceId + '/team';

  useEffect(() => {
    let ignore = false;
    apiRequest(base + '/invitations', { accessToken })
      .then(data => { if (!ignore) setInvitations(data.invitations || []); })
      .catch(err => { if (!ignore) setError(err.message); });
    return () => { ignore = true; };
  }, [accessToken, version]);

  useEffect(() => {
    if (!expanded || !canManage) return;
    let ignore = false;
    apiRequest(teamPath, { accessToken })
      .then(data => { if (!ignore) setMembers(data.members || []); })
      .catch(err => { if (!ignore) setError(err.message); });
    return () => { ignore = true; };
  }, [accessToken, teamPath, expanded, canManage, version]);

  async function act(body, form) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (body.action === 'accept') {
        const data = await apiRequest(base + '/invitations/' + body.id + '/accept', { accessToken, method: 'POST' });
        onSelect(data.organizationId, true);
      } else {
        await apiRequest(teamPath, { accessToken, method: 'POST', body });
        form?.reset();
        setNotice(body.action === 'invite'
          ? t('Invitation saved for 7 days. Ask them to sign in with that verified email. No email was sent.',
            'الدعوة متاحة لمدة ٧ أيام. اطلب منه تسجيل الدخول بنفس البريد المؤكد. لم يتم إرسال رسالة.')
          : t('Team updated.', 'تم تحديث الفريق.'));
      }
      setVersion(n => n + 1);
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  const roleName = {
    employee: t('Employee', 'موظف'), manager: t('Manager', 'مدير'),
    owner: t('Owner', 'مالك'), admin: t('Admin', 'مسؤول'),
  };
  if (!error && !invitations.length && !canManage && memberships.length < 2) return null;
  return <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900 p-4 text-slate-100">
    <div className="flex flex-wrap items-center justify-between gap-3">
      {memberships.length > 1 && <label className="flex min-w-0 items-center gap-2 text-sm">
        {t('Workspace', 'مساحة العمل')}
        <select value={workspaceId} disabled={busy || locked} className={field} onChange={e => onSelect(e.target.value)}>
          {memberships.map(({ organizations: org }) => <option key={org.id} value={org.id}>{org.name}</option>)}
        </select>
      </label>}
      {canManage && <button type="button" className="text-sm font-semibold text-indigo-300" aria-expanded={expanded}
        onClick={() => { setExpanded(!expanded); setNotice(''); }}>{expanded ? t('Close team', 'إغلاق الفريق') : t('Manage team', 'إدارة الفريق')}</button>}
    </div>
    {invitations.map(invite => <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <span>{invite.workspace_name} · {roleName[invite.role]}</span>
      <button type="button" disabled={busy || locked} className={button}
        onClick={() => act({ action: 'accept', id: invite.id })}>{t('Join workspace', 'انضم لمساحة العمل')}</button>
    </div>)}
    {expanded && canManage && <>
      <p className="text-sm text-slate-300">{t('Invite by verified email. The invitation appears here when they sign in. Managers can post stock changes.',
        'استخدم البريد المؤكد. تظهر الدعوة للعضو عند تسجيل الدخول. يمكن للمديرين ترحيل حركات المخزون.')}</p>
      <form className="flex flex-col gap-2 sm:flex-row" onSubmit={e => {
        e.preventDefault();
        const form = e.currentTarget;
        act({ action: 'invite', ...Object.fromEntries(new FormData(form)) }, form);
      }}>
        <input className={field + ' flex-1'} type="email" name="email" required aria-label={t('Work email', 'بريد العمل')} placeholder="name@company.com" />
        <select className={field} name="role" aria-label={t('Role', 'الدور')}>
          <option value="employee">{roleName.employee}</option><option value="manager">{roleName.manager}</option>
        </select>
        <button className={button} disabled={busy}>{t('Invite', 'دعوة')}</button>
      </form>
      {members.map(member => <div key={member.id} className="flex flex-wrap items-center gap-3 border-t border-slate-700 pt-3 text-sm">
        <span className="flex-1 break-all">{member.email}</span>
        <span>{roleName[member.role]}</span>
        {member.status === 'pending' ? <>
          <span>{t('Expires', 'تنتهي')} {member.expires_at.slice(0, 10)}</span>
          <button disabled={busy} onClick={() => act({ action: 'revoke', id: member.id })}>{t('Revoke', 'إلغاء الدعوة')}</button>
        </> : ['employee', 'manager'].includes(member.role) && <>
          <button disabled={busy} className="text-indigo-300" onClick={() => {
            const role = member.role === 'manager' ? 'employee' : 'manager';
            if (window.confirm(t('Change role for ', 'تغيير دور ') + member.email + ' → ' + roleName[role] + '?'))
              act({ action: 'role', id: member.id, role });
          }}>{t('Change role', 'تغيير الدور')}</button>
          <button disabled={busy} className="text-amber-300" onClick={() => {
            const suspended = member.status === 'suspended';
            if (window.confirm((suspended ? t('Restore access for ', 'استعادة وصول ') : t('Suspend access for ', 'تعليق وصول ')) + member.email + '?'))
              act({ action: suspended ? 'restore' : 'suspend', id: member.id });
          }}>{member.status === 'suspended' ? t('Restore', 'استعادة') : t('Suspend', 'تعليق')}</button>
        </>}
      </div>)}
    </>}
    {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
  </section>;
}
