import { createClientFromRequest } from '../shared/createClient.js';
import { authorize } from '../shared/tenant.js';
import { writeAudit } from '../shared/audit.js';
import { str } from '../shared/utils.js';

// Manage Order — single-business CRUD for CustomerOrder.
export default async function(req) {
  const appClient = createClientFromRequest(req);
  try {
    const user = await appClient.auth.me();
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    const auth = await authorize(appClient, user, 'manageOrder');
    if (!auth.authorized) return Response.json({ error: auth.error }, { status: auth.status });
    const { ctx } = auth;

    const body = await req.json();
    const action = str(body.action);
    const id = str(body.id);
    const data = body.data || {};

    if (action === 'create') {
      if (!str(data.customer_id) || !str(data.required_item)) return Response.json({ error: 'Customer and item required' }, { status: 400 });
      const cust = await appClient.asServiceRole.entities.Customer.get(str(data.customer_id)).catch(() => null);
      if (!cust) return Response.json({ error: 'Invalid customer' }, { status: 400 });
      const payload = { ...data, customer_name: cust.name, order_number: str(data.order_number) || `ORD-${Date.now().toString().slice(-6)}` };
      const created = await appClient.asServiceRole.entities.CustomerOrder.create(payload);
      await writeAudit(appClient, { action: 'create', module: 'orders', record_id: created.id, new_value: payload, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role });
      return Response.json({ success: true, id: created.id, record: created });
    }

    if (action === 'update') {
      if (!id) return Response.json({ error: 'ID required' }, { status: 400 });
      const prev = await appClient.asServiceRole.entities.CustomerOrder.get(id).catch(() => null);
      if (!prev) return Response.json({ error: 'Order not found' }, { status: 404 });
      await appClient.asServiceRole.entities.CustomerOrder.update(id, data);
      await writeAudit(appClient, { action: 'update', module: 'orders', record_id: id, previous_value: prev, new_value: data, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role });
      return Response.json({ success: true });
    }

    if (action === 'status_change') {
      if (!id) return Response.json({ error: 'ID required' }, { status: 400 });
      const status = str(data.status);
      const prev = await appClient.asServiceRole.entities.CustomerOrder.get(id).catch(() => null);
      if (!prev) return Response.json({ error: 'Order not found' }, { status: 404 });
      await appClient.asServiceRole.entities.CustomerOrder.update(id, { status, delivery_status: status === 'DELIVERED' ? 'delivered' : prev.delivery_status });
      await writeAudit(appClient, { action: 'status_change', module: 'orders', record_id: id, previous_value: { status: prev.status }, new_value: { status }, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role });
      return Response.json({ success: true });
    }

    if (action === 'delete') {
      if (!id) return Response.json({ error: 'ID required' }, { status: 400 });
      const prev = await appClient.asServiceRole.entities.CustomerOrder.get(id).catch(() => null);
      if (!prev) return Response.json({ error: 'Order not found' }, { status: 404 });
      await appClient.asServiceRole.entities.CustomerOrder.update(id, { status: 'CANCELLED' });
      await writeAudit(appClient, { action: 'delete', module: 'orders', record_id: id, user_id: user.id, user_name: user.full_name || user.email || '', user_role: ctx.role });
      return Response.json({ success: true });
    }

    return Response.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}