import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
export const quotaPackage = sqliteTable('quota_package', {
	packageId: integer('package_id').primaryKey({ autoIncrement: true }),
	name: text('name').notNull(),
	emailCount: integer('email_count').notNull(),
	price: integer('price').notNull(),
	originalPrice: integer('original_price').default(0).notNull(),
	description: text('description').default('').notNull(),
	status: integer('status').default(0).notNull(),
	sort: integer('sort').default(0).notNull(),
	createTime: text('create_time').default(sql`CURRENT_TIMESTAMP`).notNull()
});
export default quotaPackage;
