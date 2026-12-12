import { createClientFromRequest } from '../shared/createClient.js';
import { authorize, getSettings } from '../shared/tenant.js';
import { writeAudit } from '../shared/audit.js';
import { str } from '../shared/utils.js';
import { db } from '../db/database.js';
import bcrypt from 'bcryptjs';
import { emailInOtherShop } from '../security/shopAccess.js';

const MIN_PASSWORD = 8;

/** True when the user is an active member of a shop other than this one (their password is not this admin's to change). */
async function belongsToOtherShop(userId, tenantId) {
  const res = await db.query(`
    SELECT 1 FROM "ShopMembership"
    WHERE data->>'user_id' = $1 AND COALESCE(data->>'tenant_id', data->>'shop_id') <> $2
      AND COALESCE((data->>'is_active')::boolean, false) = true
    LIMIT 1`, [String(userId), String(tenantId)]);
  return res.rows.length > 0;
}

// Manage Members — admin-only user/membership management for the single business.
// Actions: list, invite, update_role, deactivate, reactivate, delete, reset_password.
export default async function(req) {
  const appClient = createClientFromRequest(req);
  try {
    const user = await appClient.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const auth = await authorize(appClient, user, 'manageMembers');
    if (!auth.authorized) return Response.json({ error: auth.error }, { status: auth.status });
    const { ctx } = auth;

    // Defense-in-depth: role/permission management requires explicit Admin authority.
    // The permission map already limits manageMembers to admin, but we enforce it
    // again here so that any future permission change cannot accidentally open this path.
    if (ctx.role !== 'admin') {
      return Response.json({ error: 'Forbidden: only Admin can manage users and roles' }, { status: 403 });
    }

    const body = await req.json();
    const action = str(body.action);

    if (action === 'list') {
      const members = await appClient.asServiceRole.entities.ShopMembership.filter(
        { is_active: true }, '-created_date', 100
      );
      return Response.json({ success: true, members });
    }

    if (action === 'invite') {
      const email = str(body.email).toLowerCase();
      const role = str(body.role);
      if (!email) return Response.json({ error: 'Email required' }, { status: 400 });
      if (!['admin', 'staff', 'cashier'].includes(role)) return Response.json({ error: 'Invalid role' }, { status: 400 });

      const existing = await appClient.asServiceRole.entities.ShopMembership.filter(
        { user_email: email, is_active: true }, '-created_date', 1
      );
      if (existing.length > 0) return Response.json({ error: 'User already a member' }, { status: 400 });
      // One email = one shop.
      if (await emailInOtherShop(db, email, ctx.tenant_id)) {
        return Response.json({ error: 'This email already belongs to another shop. Use a different email for this person.', code: 'ONE_SHOP_PER_ACCOUNT' }, { status: 409 });
      }
      const platformOwner = (await db.query("SELECT 1 FROM _auth_users WHERE email = $1 AND role = 'admin'", [email])).rows.length > 0;
      if (platformOwner) return Response.json({ error: 'This email cannot be added to a shop.' }, { status: 409 });

      // No email service: the admin chooses a starting password and gives it to the person.
      const password = str(body.password);
      const existingLogin = await db.query('SELECT password_hash FROM _auth_users WHERE email = $1', [email]);
      const needsPassword = !existingLogin.rows[0]?.password_hash;
      if (needsPassword && password.length < MIN_PASSWORD) {
        return Response.json({ error: `Set a starting password of at least ${MIN_PASSWORD} characters for this user` }, { status: 400 });
      }

      let invitedUser = null;
      try { invitedUser = await appClient.users.inviteUser(email, 'user', needsPassword ? password : '', str(body.name)); } catch (e) { /* may already exist */ }

      // If inviteUser didn't return a user (e.g. user already existed and threw), find them
      // by email so we can link the membership and cache the selected JewelERP role immediately.
      // The 'user' platform role from inviteUser is auth-only and must never override the
      // selected ShopMembership role.
      if (!invitedUser?.id) {
        const existing = await appClient.asServiceRole.entities.User.filter({ email }, undefined, 1).catch(() => []);
        if (existing.length > 0) invitedUser = existing[0];
      }

      const settings = await getSettings(appClient);
      const membership = await appClient.asServiceRole.entities.ShopMembership.create({
        user_id: invitedUser?.id || '', user_email: email, user_name: str(body.name),
        shop_name: settings?.shop_name || '', role,
        is_active: true, status: 'active', invited_by: user.id,
        invited_by_name: user.full_name || user.email || '', joined_date: new Date().toISOString(),
      });

      // Cache the selected JewelERP role on the User so resolveSession finds it on first login.
      if (invitedUser?.id) {
        await appClient.asServiceRole.entities.User.update(invitedUser.id, { active_shop_role: role }).catch(() => {});
      }

      await writeAudit(appClient, {
        action: 'invite_user', module: 'members', record_id: membership.id,
        new_value: { email, role }, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role,
      });
      return Response.json({ success: true, membership_id: membership.id, existing_account: !needsPassword });
    }

    if (action === 'reset_password') {
      const membershipId = str(body.membership_id);
      const password = str(body.password);
      if (password.length < MIN_PASSWORD) return Response.json({ error: `Password must be at least ${MIN_PASSWORD} characters` }, { status: 400 });
      // Scoped lookup: only memberships of the admin's own shop are found.
      const membership = await appClient.asServiceRole.entities.ShopMembership.get(membershipId).catch(() => null);
      if (!membership || !membership.user_id) return Response.json({ error: 'Membership not found' }, { status: 404 });
      if (!ctx.is_super_admin && await belongsToOtherShop(membership.user_id, ctx.tenant_id)) {
        return Response.json({ error: 'This person also works in another shop. Ask JewelX support to reset their password.' }, { status: 403 });
      }
      const target = (await db.query('SELECT role FROM _auth_users WHERE id = $1', [membership.user_id])).rows[0];
      if (!target) return Response.json({ error: 'User not found' }, { status: 404 });
      if (target.role === 'admin' && !ctx.is_super_admin) return Response.json({ error: 'Forbidden' }, { status: 403 });
      await db.query('UPDATE _auth_users SET password_hash = $1, updated_at = $2 WHERE id = $3', [bcrypt.hashSync(password, 10), new Date().toISOString(), membership.user_id]);
      await writeAudit(appClient, {
        action: 'reset_password', module: 'members', record_id: membershipId,
        new_value: { email: membership.user_email }, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role,
      });
      return Response.json({ success: true });
    }

    if (action === 'update_role') {
      const membershipId = str(body.membership_id);
      const newRole = str(body.role);
      if (!['admin', 'staff', 'cashier'].includes(newRole)) return Response.json({ error: 'Invalid role' }, { status: 400 });

      const membership = await appClient.asServiceRole.entities.ShopMembership.get(membershipId).catch(() => null);
      if (!membership) return Response.json({ error: 'Membership not found' }, { status: 404 });

      // SECURITY: Prevent self-role-change (privilege escalation / self-demotion lockout).
      if (membership.user_id && membership.user_id === user.id) {
        return Response.json({ error: 'You cannot change your own role' }, { status: 403 });
      }

      await appClient.asServiceRole.entities.ShopMembership.update(membershipId, { role: newRole });
      // Sync the user's role
      if (membership.user_id) {
        await appClient.asServiceRole.entities.User.update(membership.user_id, { active_shop_role: newRole }).catch(() => {});
      }
      await writeAudit(appClient, {
        action: 'update_role', module: 'members', record_id: membershipId,
        previous_value: { role: membership.role }, new_value: { role: newRole },
        user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role,
      });
      return Response.json({ success: true });
    }

    if (action === 'deactivate' || action === 'reactivate') {
      const membershipId = str(body.membership_id);
      const membership = await appClient.asServiceRole.entities.ShopMembership.get(membershipId).catch(() => null);
      if (!membership) return Response.json({ error: 'Membership not found' }, { status: 404 });

      // SECURITY: Prevent self-deactivation (would lock the admin out).
      if (membership.user_id && membership.user_id === user.id) {
        return Response.json({ error: 'You cannot deactivate your own account' }, { status: 403 });
      }

      const isActive = action === 'reactivate';
      const status = action === 'reactivate' ? 'active' : 'revoked';
      await appClient.asServiceRole.entities.ShopMembership.update(membershipId, { is_active: isActive, status });
      // Clear the user's role when deactivated
      if (membership.user_id && !isActive) {
        await appClient.asServiceRole.entities.User.update(membership.user_id, { active_shop_role: '' }).catch(() => {});
      } else if (membership.user_id && isActive) {
        await appClient.asServiceRole.entities.User.update(membership.user_id, { active_shop_role: membership.role }).catch(() => {});
      }
      await writeAudit(appClient, {
        action: action + '_member', module: 'members', record_id: membershipId,
        user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role,
      });
      return Response.json({ success: true });
    }

    if (action === 'delete') {
      const membershipId = str(body.membership_id);
      const membership = await appClient.asServiceRole.entities.ShopMembership.get(membershipId).catch(() => null);
      if (!membership) return Response.json({ error: 'Membership not found' }, { status: 404 });

      // SECURITY: Prevent self-deletion (would remove the admin's own access).
      if (membership.user_id && membership.user_id === user.id) {
        return Response.json({ error: 'You cannot delete your own account' }, { status: 403 });
      }

      await appClient.asServiceRole.entities.ShopMembership.delete(membershipId);
      // Clear the user's cached role so a stale role does not persist after deletion.
      if (membership.user_id) {
        await appClient.asServiceRole.entities.User.update(membership.user_id, { active_shop_role: '' }).catch(() => {});
      }
      await writeAudit(appClient, {
        action: 'delete_member', module: 'members', record_id: membershipId,
        previous_value: { email: membership.user_email, role: membership.role },
        user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role,
      });
      return Response.json({ success: true });
    }

    return Response.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}