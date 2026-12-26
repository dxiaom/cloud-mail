import orm from '../entity/orm';
import quotaOrder from '../entity/quota-order';
import { and, desc, eq, like, lt, count } from 'drizzle-orm';
import { quotaOrderStatus, quotaPackageStatus } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import quotaPackageService from './quota-package-service';
import quotaService from './quota-service';
import epayProvider from './pay/epay-provider';
import settingService from './setting-service';
import dayjs from 'dayjs';
import { notifyQuotaUpdated } from '../websocket/notify';

function genOrderNo() {
	return 'Q' + Date.now() + Math.floor(Math.random() * 1000).toString().padStart(3, '0');
}

const quotaOrderService = {
	async createOrder(c, { userId, packageId, payType, clientIp }) {
		const pkg = await quotaPackageService.selectById(c, packageId);
		if (!pkg || pkg.status !== quotaPackageStatus.ON) throw new BizError(t('quotaPackageOff'));
		const payConfig = (await settingService.query(c)).payConfig || {};
		if (!payConfig.enabled) throw new BizError(t('payDisabled'));
		const base = (payConfig.notifyBaseUrl || '').replace(/\/$/, '');
		if (!base) throw new BizError(t('payNotConfigured'));
		const orderNo = genOrderNo();
		await orm(c).insert(quotaOrder).values({
			orderNo, userId, packageId: pkg.packageId, packageName: pkg.name,
			emailCount: pkg.emailCount, amount: pkg.price, payType: payType || '', clientIp: clientIp || ''
		}).run();
		const { payUrl, qrcode, tradeNo } = await epayProvider.createPayment(
			{ orderNo, name: pkg.name, amountFen: pkg.price, payType },
			payConfig,
			{ notifyUrl: `${base}/api/pay/notify`, returnUrl: `${base}/api/pay/return` }
		);
		if (tradeNo) {
			await orm(c).update(quotaOrder).set({ tradeNo }).where(eq(quotaOrder.orderNo, orderNo)).run();
		}
		return { orderNo, payUrl, qrcode };
	},

	async getStatus(c, userId, orderNo) {
		const row = await orm(c).select().from(quotaOrder)
			.where(and(eq(quotaOrder.orderNo, orderNo), eq(quotaOrder.userId, userId))).get();
		if (!row) throw new BizError(t('orderNotFound'));
		// 本地待支付则尝试一次查单补偿
		if (row.status === quotaOrderStatus.PENDING) {
			await this.tryReconcile(c, row);
		}
		const quota = await quotaService.getMyQuota(c, userId);
		const fresh = await orm(c).select().from(quotaOrder).where(eq(quotaOrder.orderId, row.orderId)).get();
		return { status: fresh.status, emailCount: fresh.emailCount, amount: fresh.amount, quota };
	},

	async tryReconcile(c, row) {
		const payConfig = (await settingService.query(c)).payConfig || {};
		if (!payConfig.enabled) return;
		try {
			const { paid, tradeNo } = await epayProvider.queryOrder(row.orderNo, payConfig);
			if (paid) await this.creditOrder(c, row.orderNo, tradeNo);
		} catch (e) {
			console.error('reconcile order failed', e);
		}
	},

	// 幂等到账：先 claim（credit_flag 0->1），再给 user 加额，再落 paid 状态
	async creditOrder(c, orderNo, tradeNo = '') {
		const row = await orm(c).select().from(quotaOrder).where(eq(quotaOrder.orderNo, orderNo)).get();
		if (!row) return false;
		if (row.creditFlag === 1) return true; // 已到账
		const claim = await orm(c).update(quotaOrder)
			.set({ creditFlag: 1, notifyTime: dayjs().toISOString() })
			.where(and(eq(quotaOrder.orderId, row.orderId), eq(quotaOrder.creditFlag, 0))).run();
		if ((claim?.meta?.changes ?? 0) === 0) return true; // 并发下已被处理
		try {
			await quotaService.creditQuota(c, row.userId, row.emailCount);
			await orm(c).update(quotaOrder)
				.set({ status: quotaOrderStatus.PAID, tradeNo: tradeNo || row.tradeNo, payTime: dayjs().toISOString() })
				.where(eq(quotaOrder.orderId, row.orderId)).run();
			try {
				const quota = await quotaService.getMyQuota(c, row.userId);
				let ctx;
				try { ctx = c.executionCtx; } catch { ctx = undefined; }
				notifyQuotaUpdated(c.env, ctx, row.userId, quota.remaining);
			} catch (e2) { /* 通知失败不影响到账 */ }
		} catch (e) {
			// 加额失败：释放 claim 以便回调重试
			await orm(c).update(quotaOrder).set({ creditFlag: 0 })
				.where(eq(quotaOrder.orderId, row.orderId)).run();
			throw e;
		}
		return true;
	},

	async listMine(c, userId, { num = 1, size = 10 }) {
		const offset = (num - 1) * size;
		const list = await orm(c).select().from(quotaOrder)
			.where(eq(quotaOrder.userId, userId)).orderBy(desc(quotaOrder.orderId)).limit(size).offset(offset).all();
		const { total } = await orm(c).select({ total: count() }).from(quotaOrder).where(eq(quotaOrder.userId, userId)).get();
		return { list, total };
	},

	async listAdmin(c, { status, keyword, num = 1, size = 10 }) {
		const offset = (num - 1) * size;
		const conds = [];
		if (status !== undefined && status !== '' && status !== null) conds.push(eq(quotaOrder.status, Number(status)));
		if (keyword) conds.push(like(quotaOrder.orderNo, `%${keyword}%`));
		const where = conds.length ? and(...conds) : undefined;
		const list = await orm(c).select().from(quotaOrder).where(where)
			.orderBy(desc(quotaOrder.orderId)).limit(size).offset(offset).all();
		const { total } = await orm(c).select({ total: count() }).from(quotaOrder).where(where).get();
		return { list, total };
	},

	async markPaid(c, orderId) {
		const row = await orm(c).select().from(quotaOrder).where(eq(quotaOrder.orderId, orderId)).get();
		if (!row) throw new BizError(t('orderNotFound'));
		await this.creditOrder(c, row.orderNo, row.tradeNo || 'MANUAL');
	},

	async syncStatus(c, orderId) {
		const row = await orm(c).select().from(quotaOrder).where(eq(quotaOrder.orderId, orderId)).get();
		if (!row) throw new BizError(t('orderNotFound'));
		await this.tryReconcile(c, row);
	},

	async closeTimeout(c, minutes = 30) {
		const deadline = dayjs().subtract(minutes, 'minute').toISOString();
		await orm(c).update(quotaOrder).set({ status: quotaOrderStatus.CLOSED })
			.where(and(eq(quotaOrder.status, quotaOrderStatus.PENDING), lt(quotaOrder.createTime, deadline))).run();
	},

	async reconcilePending(c) {
		const list = await orm(c).select().from(quotaOrder)
			.where(eq(quotaOrder.status, quotaOrderStatus.PENDING)).limit(50).all();
		for (const row of list) {
			await this.tryReconcile(c, row);
		}
	}
};
export default quotaOrderService;
