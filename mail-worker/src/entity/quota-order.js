import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
export const quotaOrder = sqliteTable('quota_order', {
	orderId: integer('order_id').primaryKey({ autoIncrement: true }),
	orderNo: text('order_no').notNull(),
	userId: integer('user_id').notNull(),
	packageId: integer('package_id').notNull(),
	packageName: text('package_name').default('').notNull(),
	emailCount: integer('email_count').notNull(),
	amount: integer('amount').notNull(),
	payType: text('pay_type').default('').notNull(),
	status: integer('status').default(0).notNull(),
	tradeNo: text('trade_no').default('').notNull(),
	clientIp: text('client_ip').default('').notNull(),
	remark: text('remark').default('').notNull(),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull(),
	payTime: text('pay_time'),
	notifyTime: text('notify_time'),
	creditFlag: integer('credit_flag').default(0).notNull()
});
export default quotaOrder;
