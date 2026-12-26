import app from '../hono/hono';
import result from '../model/result';
import userContext from '../security/user-context';
import reqUtils from '../utils/req-utils';
import quotaService from '../service/quota-service';
import quotaPackageService from '../service/quota-package-service';
import quotaOrderService from '../service/quota-order-service';

app.get('/quota/packages', async (c) => {
	return c.json(result.ok(await quotaPackageService.listActive(c)));
});

app.get('/quota/my', async (c) => {
	return c.json(result.ok(await quotaService.getMyQuota(c, userContext.getUserId(c))));
});

app.get('/quota/orders', async (c) => {
	const { num, size } = c.req.query();
	return c.json(result.ok(await quotaOrderService.listMine(c, userContext.getUserId(c), {
		num: Number(num) || 1, size: Math.min(Number(size) || 10, 30)
	})));
});

app.post('/quota/order/create', async (c) => {
	const body = await c.req.json();
	const clientIp = reqUtils.getIp(c);
	return c.json(result.ok(await quotaOrderService.createOrder(c, {
		userId: userContext.getUserId(c), packageId: body.packageId, payType: body.payType, clientIp
	})));
});

app.get('/quota/order/status', async (c) => {
	const { orderNo } = c.req.query();
	return c.json(result.ok(await quotaOrderService.getStatus(c, userContext.getUserId(c), orderNo)));
});
