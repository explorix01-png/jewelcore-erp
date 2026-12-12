// Server-side role resolution + authorization helper for multi-tenant ERP.
// Each account belongs to exactly one shop (ShopMembership).
import { canPerform } from "./permissions.js";
import { entityService } from "../db/entityService.js";
import { db } from "../db/database.js";
import { accountShop } from "../security/shopAccess.js";

// Resolve the authenticated user's role and shop. One account = one shop: the shop is the account's own
// (its single active membership); a different requested shop is refused. No role reaches another shop.
// Returns { role, tenant_id, shop_id, shop_name, is_super_admin } or null.
export async function resolveTenant(appClient, user, requestedTenantId = null) {
  if (!user || !user.id) return null;
  const own = await accountShop(db, user);
  if (!own) return null;
  const requested = requestedTenantId || appClient?.tenantId || null;
  if (requested && String(requested) !== own.tenantId) return null;
  const shop = await entityService.get('ShopSettings', own.tenantId).catch(() => null);
  return {
    role: own.role,
    tenant_id: own.tenantId,
    shop_id: own.tenantId,
    shop_name: shop?.shop_name || '',
    // Platform owner: may not be reset by a shop admin. Grants no access to other shops.
    is_super_admin: user.role === 'admin',
  };
}

// Combined authorization: resolve role + check role permission within active tenant.
// Returns { authorized: true, ctx } or { authorized: false, error, status }.
export async function authorize(appClient, user, action) {
  if (!user) return { authorized: false, error: "Unauthorized", status: 401 };

  const ctx = await resolveTenant(appClient, user);
  if (!ctx) return { authorized: false, error: "This account has no shop yet.", status: 403 };

  if (appClient && ctx.tenant_id) {
    if (typeof appClient.bindTenant === 'function') {
      appClient.bindTenant(ctx.tenant_id);
    } else {
      appClient.tenantId = ctx.tenant_id;
    }
  }

  if (!canPerform(ctx.role, action)) {
    return { authorized: false, error: `Permission denied: your role (${ctx.role}) cannot perform this action`, status: 403 };
  }

  return { authorized: true, ctx };
}

// Helper to fetch the current tenant's ShopSettings record.
export async function getSettings(appClient) {
  if (appClient?.tenantId) {
    const shop = await appClient.asServiceRole.entities.ShopSettings.get(appClient.tenantId).catch(() => null);
    if (shop) return shop;
    const list = await appClient.asServiceRole.entities.ShopSettings.filter({ tenant_id: appClient.tenantId }, "-created_date", 1).catch(() => []);
    if (list.length > 0) return list[0];
  }
  return null;
}
