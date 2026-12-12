import { createClientFromRequest } from '../shared/createClient.js';
import { entityService } from '../db/entityService.js';
import { db } from '../db/database.js';
import { accountShop } from '../security/shopAccess.js';

// Resolve Session — called by AuthContext after login to determine:
// 1. Is the user authenticated?
// 2. Which shop does the account belong to (exactly one), and the user's role in it?
// 3. Does the active shop have today's gold/silver rates configured?
export default async function(req) {
  const appClient = createClientFromRequest(req);
  try {
    const user = await appClient.auth.me();
    if (!user) return Response.json({ authenticated: false });

    // One account = one shop: the account's own (oldest active membership). No list of shops, no other shop.
    const own = await accountShop(db, user);
    const userShops = [];
    if (own) {
      const shop = await entityService.get('ShopSettings', own.tenantId).catch(() => null);
      if (shop) {
        userShops.push({
          id: shop.id,
          shop_name: shop.shop_name,
          logo_url: shop.logo_url || '',
          role: own.role,
          onboarding_completed: Boolean(shop.onboarding_completed),
          gold_24k_rate: shop.gold_24k_rate,
          silver_rate: shop.silver_rate,
          default_language: shop.default_language || 'English',
          status: 'active'
        });
      }
    }

    if (userShops.length === 0) {
      return Response.json({
        authenticated: true,
        user: { id: user.id, email: user.email, full_name: user.full_name, role: user.role, active_shop_role: 'staff' },
        has_shop: false,
        needs_onboarding: true,
        shops: [],
        shop: null,
        rates_today: false,
      });
    }

    const activeShop = userShops[0];

    // Daily rate gate for active shop
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const activeRates = await entityService.filter('RateHistory', {
      tenant_id: activeShop.id,
      is_active: true
    }, '-effective_date', 100).catch(() => []);

    const hasGoldToday = activeRates.some(r => r.metal_type === 'gold' && new Date(r.effective_date) >= todayStart);
    const hasSilverToday = activeRates.some(r => r.metal_type === 'silver' && new Date(r.effective_date) >= todayStart);
    const rates_today = hasGoldToday && hasSilverToday;

    return Response.json({
      authenticated: true,
      user: {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        role: user.role,
        active_shop_role: activeShop.role || 'staff',
      },
      has_shop: true,
      rates_today,
      shops: userShops,
      shop: activeShop,
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}