// One account = one shop. The shop a request works on is decided only by the signed-in account
// (its single active ShopMembership), never by the client. A shop id sent by the client that is not the
// account's own shop is refused (403 SHOP_FORBIDDEN). There is no cross-shop access for any role.

/** The account's shop: its oldest active membership. Resolves to {tenantId, role} or null (no shop yet). */
export async function accountShop(db, user) {
  if (!user?.id) return null;
  const r = await db.query(`
    SELECT data FROM "ShopMembership"
    WHERE (data->>'user_id' = $1 OR lower(data->>'user_email') = lower($2))
      AND COALESCE((data->>'is_active')::boolean, false) = true
      AND COALESCE(data->>'status', 'active') <> 'inactive'
    ORDER BY created_date ASC
    LIMIT 1
  `, [String(user.id), String(user.email || '')]);
  const m = r.rows[0]?.data;
  const tenantId = m && (m.tenant_id || m.shop_id);
  return tenantId ? { tenantId: String(tenantId), role: m.role || 'staff' } : null;
}

/** True when this email already works in a shop other than `tenantId` (an email can belong to one shop only). */
export async function emailInOtherShop(db, email, tenantId) {
  const r = await db.query(`
    SELECT 1 FROM "ShopMembership"
    WHERE lower(data->>'user_email') = lower($1)
      AND COALESCE(data->>'tenant_id', data->>'shop_id') <> $2
      AND COALESCE((data->>'is_active')::boolean, false) = true
    LIMIT 1
  `, [String(email || ''), String(tenantId || '')]);
  return r.rows.length > 0;
}

export const SHOP_FORBIDDEN = { code: 'SHOP_FORBIDDEN', error: 'This account can only open its own shop.' };
