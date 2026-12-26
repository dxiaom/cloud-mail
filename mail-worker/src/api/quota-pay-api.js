import app from '../hono/hono';
import settingService from '../service/setting-service';
import epayProvider from '../service/pay/epay-provider';
import quotaOrderService from '../service/quota-order-service';
import quotaOrder from '../entity/quota-order';
import orm from '../entity/orm';
import { eq } from 'drizzle-orm';

async function readParams(c) {
	const q = c.req.query();
	if (q && Object.keys(q).length) return q;
	try { return await c.req.parseBody(); } catch { return {}; }
}

app.all('/pay/notify', async (c) => {
	const params = await readParams(c);
	const payConfig = (await settingService.query(c)).payConfig || {};
	if (!payConfig.enabled) return c.text('fail');
	if (!epayProvider.verifyNotify(params, payConfig.key)) {
		console.warn('epay notify sign invalid', params);
		return c.text('fail');
	}
	const orderNo = params.out_trade_no;
	const row = await orm(c).select().from(quotaOrder).where(eq(quotaOrder.orderNo, orderNo)).get();
	if (!row) return c.text('fail');
	// 金额校验（分）
	const paidFen = Math.round(Number(params.money) * 100);
	if (paidFen !== row.amount) {
		await orm(c).update(quotaOrder).set({ status: 4 }).where(eq(quotaOrder.orderId, row.orderId)).run();
		return c.text('fail');
	}
	if (params.trade_status && params.trade_status !== 'TRADE_SUCCESS') {
		return c.text('success');
	}
	await quotaOrderService.creditOrder(c, orderNo, params.trade_no || '');
	return c.text('success');
});

app.get('/pay/return', async (c) => {
	const { out_trade_no } = c.req.query();
	const payConfig = (await settingService.query(c)).payConfig || {};
	const base = (payConfig.returnUrl || '/').replace(/\/$/, '');
	return c.redirect(`${base}/pay/result?orderNo=${encodeURIComponent(out_trade_no || '')}`);
});
