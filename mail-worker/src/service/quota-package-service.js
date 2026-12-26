import orm from '../entity/orm';
import quotaPackage from '../entity/quota-package';
import { asc, eq } from 'drizzle-orm';
import { quotaPackageStatus } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';

const quotaPackageService = {
	listActive(c) {
		return orm(c).select().from(quotaPackage)
			.where(eq(quotaPackage.status, quotaPackageStatus.ON)).orderBy(asc(quotaPackage.sort)).all();
	},
	listAll(c) {
		return orm(c).select().from(quotaPackage).orderBy(asc(quotaPackage.sort)).all();
	},
	selectById(c, packageId) {
		return orm(c).select().from(quotaPackage).where(eq(quotaPackage.packageId, packageId)).get();
	},
	async add(c, params) {
		const { name, emailCount, price, originalPrice = 0, description = '', status = 0, sort = 0 } = params;
		if (!name || !(emailCount > 0) || !(price >= 0)) throw new BizError(t('quotaPackageInvalid'));
		await orm(c).insert(quotaPackage).values({ name, emailCount, price, originalPrice, description, status, sort }).run();
	},
	async set(c, params) {
		const { packageId } = params;
		if (!packageId) throw new BizError(t('quotaPackageInvalid'));
		const data = { ...params };
		delete data.packageId;
		await orm(c).update(quotaPackage).set(data).where(eq(quotaPackage.packageId, packageId)).run();
	},
	async remove(c, packageId) {
		await orm(c).delete(quotaPackage).where(eq(quotaPackage.packageId, packageId)).run();
	}
};
export default quotaPackageService;
