import app from '../hono/hono';
import result from '../model/result';
import quotaPackageService from '../service/quota-package-service';
import quotaOrderService from '../service/quota-order-service';

app.get('/quota-package/list', async (c) => c.json(result.ok(await quotaPackageService.listAll(c))));
app.post('/quota-package/add', async (c) => {
	await quotaPackageService.add(c, await c.req.json());
	return c.json(result.ok());
});
app.put('/quota-package/set', async (c) => {
	await quotaPackageService.set(c, await c.req.json());
	return c.json(result.ok());
});
app.delete('/quota-package/delete', async (c) => {
	await quotaPackageService.remove(c, Number(c.req.query('packageId')));
	return c.json(result.ok());
});

app.get('/order/list', async (c) => {
	const { status, keyword, num, size } = c.req.query();
	return c.json(result.ok(await quotaOrderService.listAdmin(c, {
		status, keyword, num: Number(num) || 1, size: Math.min(Number(size) || 10, 30)
	})));
});
app.put('/order/markPaid', async (c) => {
	const { orderId } = await c.req.json();
	await quotaOrderService.markPaid(c, Number(orderId));
	return c.json(result.ok());
});
app.put('/order/syncStatus', async (c) => {
	const { orderId } = await c.req.json();
	await quotaOrderService.syncStatus(c, Number(orderId));
	return c.json(result.ok());
});
