import orm from '../entity/orm';
import user from '../entity/user';
import account from '../entity/account';
import { and, eq, sql, count } from 'drizzle-orm';
import { isDel } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const quotaService = {
	async isAdmin(c, userId) {
		const row = await orm(c).select({ email: user.email }).from(user).where(eq(user.userId, userId)).get();
		return row && row.email === c.env.admin;
	},

	async getMyQuota(c, userId) {
		const row = await orm(c).select({ quotaTotal: user.quotaTotal, quotaUsed: user.quotaUsed })
			.from(user).where(eq(user.userId, userId)).get();
		const { num } = await orm(c).select({ num: count() }).from(account)
			.where(and(eq(account.userId, userId), eq(account.isDel, isDel.NORMAL))).get();
		const quotaTotal = row?.quotaTotal ?? 0;
		const quotaUsed = row?.quotaUsed ?? 0;
		return { quotaTotal, quotaUsed, remaining: quotaTotal - quotaUsed, activeEmailCount: num };
	},

	// 原子占用：仅当剩余 >= 1 才 +1，changes===0 表示配额不足
	async reserveQuota(c, userId) {
		if (await this.isAdmin(c, userId)) {
			return true;
		}
		const res = await orm(c).update(user)
			.set({ quotaUsed: sql`${user.quotaUsed} + 1` })
			.where(and(eq(user.userId, userId), sql`${user.quotaTotal} - ${user.quotaUsed} >= 1`))
			.run();
		if ((res?.meta?.changes ?? 0) === 0) {
			throw new BizError(t('quotaInsufficient'), 403);
		}
		return true;
	},

	// 补偿：占用后插入失败时回退
	async releaseQuota(c, userId) {
		if (await this.isAdmin(c, userId)) {
			return;
		}
		await orm(c).update(user).set({ quotaUsed: sql`${user.quotaUsed} - 1` })
			.where(and(eq(user.userId, userId), sql`${user.quotaUsed} >= 1`)).run();
	},

	async creditQuota(c, userId, num) {
		if (!num || num <= 0) return;
		await orm(c).update(user).set({ quotaTotal: sql`${user.quotaTotal} + ${num}` })
			.where(eq(user.userId, userId)).run();
	}
};
export default quotaService;
