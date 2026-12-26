# 邮箱配额购买功能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 Cloud Mail 增加"邮箱配额购买"能力：额外邮箱创建改为消耗配额，提供可配置套餐 + 易支付下单/回调/到账，个人中心与管理员可查看配额、套餐、订单。

**Architecture:** 后端在 `mail-worker` 分层新增 `entity/service/api`，用 D1 版本化迁移建 `quota_package`/`quota_order` 表并给 `user` 加 `quota_total/quota_used`、`setting` 加 `pay_config`。创建邮箱走"条件更新占用配额 + 插入失败补偿"保证并发不超支；支付用易支付适配层 + 幂等回调到账；到账通过 WebSocket 推送。前端 `mail-vue` 新增配额页、支付结果页、管理员套餐/订单页，并改造账号侧栏与个人中心。

**Tech Stack:** Cloudflare Workers / Hono / Drizzle ORM / D1 / KV / Durable Objects / Vue3 / Element Plus / Pinia / Vite。

## Global Constraints

- 金额一律以「分」为整数存储，前端展示时换算为「元」（`(fen/100).toFixed(2)`）。
- 配额采用「增量次数」模型：剩余 = `quota_total - quota_used`；创建一次 `quota_used+1`；删除邮箱**不返还**。
- 配额**取代** `role.accountCount`；管理员（`user.email === env.admin`）与后台批量创建**不受**配额约束。
- 数据库迁移：`init.js` 新增 `v3_8DB`，`const/constant.js` 的 `SETTING_VERSION` 由 `306` 改为 `307`；DDL 一律 `CREATE TABLE IF NOT EXISTS` / `ALTER TABLE ... ADD COLUMN` 并 try/catch 容错。
- 后端路由经 `/api` 前缀在 `index.js` 去前缀后进入 Hono；支付回调对外地址为 `/api/pay/notify`、`/api/pay/return`，Hono 内路径为 `/pay/notify`、`/pay/return`。
- 易支付参数/签名字段以实际接口文档为准（本文按彩虹易支付标准实现，`sign_type=MD5`；Workers 无原生 MD5，需自带 `utils/md5.js`）。
- 双语（zh/en）i18n 键必须同步补齐。
- 部署从本地构建产物上传（`mail-vue` 构建到 `mail-worker/dist` 随 Worker 发布），不在服务器直接改。

---

## File Structure

**Backend（mail-worker）**
- Create: `src/entity/quota-package.js` — `quota_package` 表定义
- Create: `src/entity/quota-order.js` — `quota_order` 表定义
- Create: `src/utils/md5.js` — 纯 JS MD5（易支付签名用）
- Create: `src/utils/money-utils.js` — 分/元换算
- Create: `src/service/quota-service.js` — 余额查询、占用、补偿、到账、赠送
- Create: `src/service/quota-package-service.js` — 套餐 CRUD
- Create: `src/service/quota-order-service.js` — 下单/查单/列表/标记/同步
- Create: `src/service/pay/epay-provider.js` — 易支付适配（建单/验签/查单）
- Create: `src/api/quota-api.js` — 用户侧接口
- Create: `src/api/quota-pay-api.js` — 公开回调/跳转
- Create: `src/api/quota-admin-api.js` — 管理员套餐/订单接口
- Modify: `src/entity/user.js` — 加 `quotaTotal/quotaUsed`
- Modify: `src/entity/setting.js` — 加 `payConfig`
- Modify: `src/init/init.js` — `v3_8DB`
- Modify: `src/const/constant.js` — `SETTING_VERSION=307`
- Modify: `src/const/entity-const.js` — 订单/套餐/支付枚举
- Modify: `src/service/account-service.js` — 配额校验+占用取代 accountCount
- Modify: `src/service/login-service.js` — 注册发放赠送配额
- Modify: `src/service/setting-service.js` — `websiteConfig` 暴露 `payEnabled`
- Modify: `src/security/security.js` — exclude `/pay`、requirePerms、premKey
- Modify: `src/hono/webs.js` — 引入新 API 模块
- Modify: `src/index.js` — scheduled 关单/对账
- Modify: `src/websocket/notify.js` — `notifyQuotaUpdated`
- Modify: `src/i18n/zh.js` / `src/i18n/en.js` — 文案

**Frontend（mail-vue）**
- Create: `src/request/quota.js`、`src/request/quota-admin.js`、`src/store/quota.js`
- Create: `src/views/quota/index.vue`、`src/views/pay-result/index.vue`
- Create: `src/views/quota-package/index.vue`、`src/views/orders/index.vue`
- Modify: `src/router/index.js`、`src/perm/perm.js`
- Modify: `src/layout/aside/index.vue`、`src/layout/account/index.vue`
- Modify: `src/views/setting/index.vue`、`src/views/sys-setting/index.vue`
- Modify: `src/websocket/client.js`
- Modify: `src/i18n/zh.js`、`src/i18n/en.js`

---

## Task 1: 数据实体与迁移

**Files:**
- Create: `mail-worker/src/entity/quota-package.js`
- Create: `mail-worker/src/entity/quota-order.js`
- Modify: `mail-worker/src/entity/user.js`
- Modify: `mail-worker/src/entity/setting.js`
- Modify: `mail-worker/src/init/init.js`
- Modify: `mail-worker/src/const/constant.js`

**Interfaces:**
- Produces: `quotaPackage`（表对象，列：`packageId/name/emailCount/price/originalPrice/description/status/sort/createTime`）、`quotaOrder`（`orderId/orderNo/userId/packageId/packageName/emailCount/amount/payType/status/tradeNo/clientIp/remark/createTime/payTime/notifyTime/creditFlag`）、`user.quotaTotal`、`user.quotaUsed`、`setting.payConfig`（TEXT JSON 字符串）。

- [ ] **Step 1: 新建 `entity/quota-package.js`**

```javascript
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
```

- [ ] **Step 2: 新建 `entity/quota-order.js`**

```javascript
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
```

- [ ] **Step 3: `entity/user.js` 增加两列**（在 `regKeyId` 后追加）

```javascript
	regKeyId: integer('reg_key_id').default(0).notNull(),
	quotaTotal: integer('quota_total').default(0).notNull(),
	quotaUsed: integer('quota_used').default(0).notNull(),
	isDel: integer('is_del').default(0).notNull()
```

- [ ] **Step 4: `entity/setting.js` 增加一列**（末尾 `webhookSecret` 后追加）

```javascript
	webhookSecret: text('webhook_secret').default('').notNull(),
	payConfig: text('pay_config').default('{}').notNull()
```

- [ ] **Step 5: `init/init.js` 增加 `v3_8DB` 并在 `init()` 末尾调用（`v3_7DB` 之后、`initAdmin` 之前）**

在 `init()` 中加入 `await this.v3_8DB(c);`，并新增方法：

```javascript
	// 3.8 邮箱配额购买：套餐/订单表、user 配额列、setting 支付配置、权限点、存量回填
	async v3_8DB(c) {
		const db = c.env.db;
		try {
			await db.batch([
				db.prepare(`ALTER TABLE user ADD COLUMN quota_total INTEGER NOT NULL DEFAULT 0`),
				db.prepare(`ALTER TABLE user ADD COLUMN quota_used INTEGER NOT NULL DEFAULT 0`)
			]);
		} catch (e) {
			console.warn(`sql skip:${e.message}`);
		}
		try {
			await db.prepare(`ALTER TABLE setting ADD COLUMN pay_config TEXT NOT NULL DEFAULT '{}'`).run();
		} catch (e) {
			console.warn(`sql skip:${e.message}`);
		}
		try {
			await db.batch([
				db.prepare(`CREATE TABLE IF NOT EXISTS quota_package (
					package_id INTEGER PRIMARY KEY AUTOINCREMENT,
					name TEXT NOT NULL,
					email_count INTEGER NOT NULL,
					price INTEGER NOT NULL,
					original_price INTEGER NOT NULL DEFAULT 0,
					description TEXT NOT NULL DEFAULT '',
					status INTEGER NOT NULL DEFAULT 0,
					sort INTEGER NOT NULL DEFAULT 0,
					create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
				)`),
				db.prepare(`CREATE INDEX IF NOT EXISTS idx_quota_package_status_sort ON quota_package(status, sort)`),
				db.prepare(`CREATE TABLE IF NOT EXISTS quota_order (
					order_id INTEGER PRIMARY KEY AUTOINCREMENT,
					order_no TEXT NOT NULL,
					user_id INTEGER NOT NULL,
					package_id INTEGER NOT NULL,
					package_name TEXT NOT NULL DEFAULT '',
					email_count INTEGER NOT NULL,
					amount INTEGER NOT NULL,
					pay_type TEXT NOT NULL DEFAULT '',
					status INTEGER NOT NULL DEFAULT 0,
					trade_no TEXT NOT NULL DEFAULT '',
					client_ip TEXT NOT NULL DEFAULT '',
					remark TEXT NOT NULL DEFAULT '',
					create_time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
					pay_time DATETIME,
					notify_time DATETIME,
					credit_flag INTEGER NOT NULL DEFAULT 0
				)`),
				db.prepare(`CREATE UNIQUE INDEX IF NOT EXISTS idx_quota_order_no ON quota_order(order_no)`),
				db.prepare(`CREATE INDEX IF NOT EXISTS idx_quota_order_user ON quota_order(user_id, order_id)`),
				db.prepare(`CREATE INDEX IF NOT EXISTS idx_quota_order_status ON quota_order(status, create_time)`),
				db.prepare(`INSERT OR IGNORE INTO perm (perm_id, name, perm_key, pid, type, sort) VALUES
					(39, '配额与订单', NULL, 0, 1, 6.1),
					(40, '套餐查看', 'quota-package:query', 39, 2, 0),
					(41, '套餐配置', 'quota-package:set', 39, 2, 1),
					(42, '订单查看', 'order:query', 39, 2, 2),
					(43, '订单处理', 'order:set', 39, 2, 3)`)
			]);
		} catch (e) {
			console.warn(`sql skip:${e.message}`);
		}
		try {
			// 存量回填：已用=累计=当前有效额外邮箱数（不含主邮箱），保证不负债、已有邮箱保留。
			await db.prepare(`UPDATE user SET
				quota_used = (SELECT COUNT(*) FROM account a WHERE a.user_id = user.user_id AND a.is_del = 0 AND a.email COLLATE NOCASE <> user.email COLLATE NOCASE),
				quota_total = (SELECT COUNT(*) FROM account a WHERE a.user_id = user.user_id AND a.is_del = 0 AND a.email COLLATE NOCASE <> user.email COLLATE NOCASE)`).run();
		} catch (e) {
			console.warn(`sql skip:${e.message}`);
		}
	},
```

- [ ] **Step 6: `const/constant.js` 提升版本号**

```javascript
	SETTING_VERSION: 307,
```

- [ ] **Step 7: 本地验证迁移（新建/升级均通过）**

Run（在 `mail-worker` 目录）: `pnpm exec wrangler d1 execute email --local --config wrangler-dev.toml --command "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'quota_%'" ; pnpm exec wrangler d1 execute email --local --config wrangler-dev.toml --command "PRAGMA table_info(user)"`
Expected: 无报错；首次启动后存在 `quota_package`、`quota_order`；`user` 含 `quota_total`、`quota_used`。
（迁移由 `settingService.query` 在版本不一致时自动触发，可直接 `pnpm dev` 启动一次以触发，然后查询确认。）

- [ ] **Step 8: Commit**

```bash
git add mail-worker/src/entity/quota-package.js mail-worker/src/entity/quota-order.js mail-worker/src/entity/user.js mail-worker/src/entity/setting.js mail-worker/src/init/init.js mail-worker/src/const/constant.js
git commit -m "feat(quota): add quota tables, user columns, pay_config and v3_8 migration"
```

---

## Task 2: 常量枚举与工具

**Files:**
- Modify: `mail-worker/src/const/entity-const.js`
- Create: `mail-worker/src/utils/money-utils.js`
- Create: `mail-worker/src/utils/md5.js`

**Interfaces:**
- Produces: `quotaOrderStatus = { PENDING:0, PAID:1, CLOSED:2, REFUND:3, ERROR:4 }`、`quotaPackageStatus = { ON:0, OFF:1 }`；`moneyUtils.fenToYuan(fen):string`、`moneyUtils.yuanToFen(yuan):number`；`md5(str):string`。

- [ ] **Step 1: `entity-const.js` 追加枚举**

```javascript
export const quotaPackageStatus = {
	ON: 0,
	OFF: 1
}

export const quotaOrderStatus = {
	PENDING: 0,
	PAID: 1,
	CLOSED: 2,
	REFUND: 3,
	ERROR: 4
}
```

- [ ] **Step 2: 新建 `utils/money-utils.js`**

```javascript
const moneyUtils = {
	fenToYuan(fen) {
		return (Number(fen) / 100).toFixed(2);
	},
	yuanToFen(yuan) {
		const n = Number(yuan);
		if (!Number.isFinite(n) || n < 0) {
			throw new Error('invalid money');
		}
		return Math.round(n * 100);
	}
};
export default moneyUtils;
```

- [ ] **Step 3: 新建 `utils/md5.js`（纯 JS 实现，Workers 无原生 MD5）**

```javascript
// 紧凑 MD5（UTF-8）。仅供易支付 sign 使用。
function md5(str) {
	const s = unescape(encodeURIComponent(str));
	function rotl(x, c) { return (x << c) | (x >>> (32 - c)); }
	const K = [], S = [7,12,17,22,7,12,17,22,7,12,17,22,7,12,17,22,5,9,14,20,5,9,14,20,5,9,14,20,5,9,14,20,4,11,16,23,4,11,16,23,4,11,16,23,4,11,16,23,6,10,15,21,6,10,15,21,6,10,15,21,6,10,15,21];
	for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296);
	const bytes = [];
	for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
	const bitLen = bytes.length * 8;
	bytes.push(0x80);
	while (bytes.length % 64 !== 56) bytes.push(0);
	for (let i = 0; i < 8; i++) bytes.push((bitLen >>> (8 * i)) & 0xff);
	let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
	for (let off = 0; off < bytes.length; off += 64) {
		const M = [];
		for (let i = 0; i < 16; i++) M[i] = bytes[off + i*4] | (bytes[off+i*4+1]<<8) | (bytes[off+i*4+2]<<16) | (bytes[off+i*4+3]<<24);
		let A = a0, B = b0, C = c0, D = d0;
		for (let i = 0; i < 64; i++) {
			let F, g;
			if (i < 16) { F = (B & C) | (~B & D); g = i; }
			else if (i < 32) { F = (D & B) | (~D & C); g = (5*i + 1) % 16; }
			else if (i < 48) { F = B ^ C ^ D; g = (3*i + 5) % 16; }
			else { F = C ^ (B | ~D); g = (7*i) % 16; }
			const tmp = D;
			D = C; C = B;
			B = (B + rotl((A + F + K[i] + M[g]) | 0, S[i])) | 0;
			A = tmp;
		}
		a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
	}
	function wordToHex(w) {
		let r = '';
		for (let i = 0; i < 4; i++) r += ('0' + ((w >>> (i*8)) & 0xff).toString(16)).slice(-2);
		return r;
	}
	return wordToHex(a0) + wordToHex(b0) + wordToHex(c0) + wordToHex(d0);
}
export default md5;
```

- [ ] **Step 4: 单测签名工具（standalone node 断言）**

临时运行（可直接 `node -e` 校验已知向量）：
Run: `node -e "import('./mail-worker/src/utils/md5.js').then(m=>{const h=m.default('hello');console.log(h); if(h!=='5d41402abc4b2a76b9719d911017c592')process.exit(1)})"`
Expected: 输出 `5d41402abc4b2a76b9719d911017c592`，退出码 0。

- [ ] **Step 5: Commit**

```bash
git add mail-worker/src/const/entity-const.js mail-worker/src/utils/money-utils.js mail-worker/src/utils/md5.js
git commit -m "feat(quota): add enums, money and md5 utils"
```

---

## Task 3: 配额服务 quota-service

**Files:**
- Create: `mail-worker/src/service/quota-service.js`

**Interfaces:**
- Consumes: `orm`、`user`、`account` 实体。
- Produces:
  - `getMyQuota(c, userId)` → `{ quotaTotal, quotaUsed, remaining, activeEmailCount }`
  - `reserveQuota(c, userId)` → 成功返回 true；配额不足抛 `BizError('quotaInsufficient',403)`
  - `releaseQuota(c, userId)` → 补偿 -1
  - `creditQuota(c, userId, count)` → `quota_total += count`
  - `isAdmin(c, userId)` → boolean

- [ ] **Step 1: 实现 `quota-service.js`**

```javascript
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

	async creditQuota(c, userId, count) {
		if (!count || count <= 0) return;
		await orm(c).update(user).set({ quotaTotal: sql`${user.quotaTotal} + ${count}` })
			.where(eq(user.userId, userId)).run();
	}
};
export default quotaService;
```

- [ ] **Step 2: i18n 增加 `quotaInsufficient`（zh/en 各一行）**

`i18n/zh.js`：`quotaInsufficient: '邮箱配额不足，请先购买配额',`
`i18n/en.js`：`quotaInsufficient: 'Insufficient email quota, please purchase quota first',`

- [ ] **Step 3: 验证**

启动 `pnpm dev`（mail-worker），用已有账号 token 调用 `GET http://127.0.0.1:8787/api/quota/my`（需先在 Task 8 建路由；本任务可先仅通过 import 无语法错误验证）：
Run: `node -e "import('./mail-worker/src/service/quota-service.js').then(()=>console.log('ok')).catch(e=>{console.error(e);process.exit(1)})"`
Expected: 打印 `ok`（模块可加载、无语法/导入错误）。

- [ ] **Step 4: Commit**

```bash
git add mail-worker/src/service/quota-service.js mail-worker/src/i18n/zh.js mail-worker/src/i18n/en.js
git commit -m "feat(quota): quota service (reserve/release/credit/getMyQuota)"
```

---

## Task 4: 创建邮箱配额门控（core）

**Files:**
- Modify: `mail-worker/src/service/account-service.js`（`add` 方法）

**Interfaces:**
- Consumes: `quotaService.reserveQuota/releaseQuota`。
- Produces: `accountService.add` 行为变化——移除 `role.accountCount` 判定，改为配额占用；返回对象追加 `remaining`。

- [ ] **Step 1: 修改 import 与 `add` 内配额逻辑**

在文件顶部 import 区追加：

```javascript
import quotaService from './quota-service';
```

删除原 `add` 中这段（约 71-82 行的 `role.accountCount` 判定块内 accountCount 部分，保留 hasAvailDomainPerm）：

```javascript
			if (roleRow.accountCount > 0) {
				const userAccountCount = await accountService.countUserAccount(c, userId)
				if(userAccountCount >= roleRow.accountCount) throw new BizError(t('accountLimit'), 403);
			}
```

在 Turnstile 校验之后、`accountRow = await orm(c).insert(account)...` 之前，插入占用逻辑；并把 insert 改为"占用→插入→失败补偿"：

```javascript
		// 配额校验与占用（取代 role.accountCount）
		await quotaService.reserveQuota(c, userId);

		let inserted;
		try {
			inserted = await orm(c).insert(account)
				.values({ email, userId, name: emailUtils.getName(email) }).returning().get();
		} catch (e) {
			// 插入失败，回退占用，避免配额白扣
			await quotaService.releaseQuota(c, userId);
			throw e;
		}
		accountRow = inserted;

		const quota = await quotaService.getMyQuota(c, userId);
		accountRow.remaining = quota.remaining;
```

（删除原 `accountRow = await orm(c).insert(account)...` 那一行。）

- [ ] **Step 2: 验证功能（配额不足 / 正常扣减）**

准备：给测试用户 A 设 `quota_total=1,quota_used=0`；用户 B 设 `quota_total=0,quota_used=0`（用 `wrangler d1 execute`）。
Run（wrangler dev 已启动、带各自 token）:
`curl -X POST http://127.0.0.1:8787/api/account/add -H "Authorization: <tokenB>" -H "Content-Type: application/json" -d '{"email":"b1@example.com"}'`
Expected: 返回 `{"code":403,..."邮箱配额不足..."}`。
`curl -X POST http://127.0.0.1:8787/api/account/add -H "Authorization: <tokenA>" -H "Content-Type: application/json" -d '{"email":"a1@example.com"}'`
Expected: `code:200`，`data.remaining:0`；再查 `user` 表 A 的 `quota_used=1`。

- [ ] **Step 3: Commit**

```bash
git add mail-worker/src/service/account-service.js
git commit -m "feat(quota): enforce quota on account add, replace role.accountCount"
```

---

## Task 5: 注册赠送配额

**Files:**
- Modify: `mail-worker/src/service/login-service.js`（`register`）
- Modify: `mail-worker/src/service/setting-service.js`（暴露 payConfig 读取辅助）

**Interfaces:**
- Consumes: `settingService.query(c).payConfig`（JSON 字符串）。
- Produces: 注册成功后 `user.quota_total += defaultQuota`。

- [ ] **Step 1: 在 `setting-service.js` 增加解析辅助**

在 `settingService.load` 末尾 `return setting;` 之前追加：

```javascript
		try {
			setting.payConfig = typeof setting.payConfig === 'string' ? JSON.parse(setting.payConfig || '{}') : (setting.payConfig || {});
		} catch {
			setting.payConfig = {};
		}
```

- [ ] **Step 2: `login-service.js` 注册成功后发放**

`register` 中，在 `await accountService.insert(c, { userId, email, name: ... });`（约 151 行）之后追加：

```javascript
		const defQuota = Number((await settingService.query(c)).payConfig?.defaultQuota || 0);
		if (defQuota > 0) {
			const quotaService = (await import('./quota-service')).default;
			await quotaService.creditQuota(c, userId, defQuota);
		}
```

- [ ] **Step 3: 验证**

设 `setting.pay_config = '{"defaultQuota":2}'`（wrangler d1 execute）。
Run: 注册新用户 `curl -X POST http://127.0.0.1:8787/api/register -H "Content-Type: application/json" -d '{"email":"new1@example.com","password":"123456"}'`
Expected: `code:200`；随后该新用户 `GET /api/quota/my` 返回 `quotaTotal:2, remaining:2`。

- [ ] **Step 4: Commit**

```bash
git add mail-worker/src/service/login-service.js mail-worker/src/service/setting-service.js
git commit -m "feat(quota): grant configurable default quota on register"
```

---

## Task 6: 易支付适配层 epay-provider

**Files:**
- Create: `mail-worker/src/service/pay/epay-provider.js`

**Interfaces:**
- Consumes: `payConfig = {gateway,pid,key,types,notifyBaseUrl,returnUrl,...}`、`md5`。
- Produces:
  - `buildSign(params, key):string`
  - `createPayment(order, payConfig, ctx):{ payUrl }`（`order` 含 `orderNo,name,amountFen,payType`；`ctx` 含 `notifyUrl,returnUrl`）
  - `verifyNotify(params, key):boolean`
  - `queryOrder(orderNo, payConfig):{ paid:boolean, tradeNo:string }`
- **TBD 说明**：字段名/签名拼接以实际文档为准；下列为彩虹易支付标准实现。

- [ ] **Step 1: 实现 `epay-provider.js`**

```javascript
import md5 from '../../utils/md5.js';
import moneyUtils from '../../utils/money-utils.js';

// 标准易支付签名：剔除 sign/sign_type/空值，按 key ASCII 升序拼接 k=v&...，末尾直拼 merchantKey，MD5 小写
export function buildSign(params, key) {
	const keys = Object.keys(params)
		.filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== '' && params[k] != null)
		.sort();
	const str = keys.map(k => `${k}=${params[k]}`).join('&');
	return md5(str + key);
}

export function createPayment(order, payConfig, ctx) {
	const params = {
		pid: payConfig.pid,
		type: order.payType,
		out_trade_no: order.orderNo,
		notify_url: ctx.notifyUrl,
		return_url: ctx.returnUrl,
		name: order.name,
		money: moneyUtils.fenToYuan(order.amountFen),
		sign_type: 'MD5'
	};
	params.sign = buildSign(params, payConfig.key);
	const query = Object.keys(params).map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`).join('&');
	const base = payConfig.gateway.replace(/\/$/, '');
	return { payUrl: `${base}/submit.php?${query}` };
}

export function verifyNotify(params, key) {
	if (!params || !params.sign) return false;
	const provided = String(params.sign).toLowerCase();
	const computed = buildSign(params, key);
	return provided === computed;
}

export async function queryOrder(orderNo, payConfig) {
	const base = payConfig.gateway.replace(/\/$/, '');
	const url = `${base}/api.php?act=order&pid=${encodeURIComponent(payConfig.pid)}&key=${encodeURIComponent(payConfig.key)}&out_trade_no=${encodeURIComponent(orderNo)}`;
	const resp = await fetch(url);
	const data = await resp.json().catch(() => ({}));
	const status = data?.status ?? data?.trade_status;
	const paid = status === 1 || status === '1' || status === 'TRADE_SUCCESS' || data?.status === 'success';
	return { paid, tradeNo: data?.trade_no || '' };
}

const epayProvider = { buildSign, createPayment, verifyNotify, queryOrder };
export default epayProvider;
```

- [ ] **Step 2: 单测签名一致性**

Run: `node -e "import('./mail-worker/src/service/pay/epay-provider.js').then(m=>{const p={pid:'1001',type:'alipay',out_trade_no:'T1',notify_url:'http://x/n',return_url:'http://x/r',name:'pkg',money:'1.00',sign_type:'MD5'};const s=m.buildSign(p,'secret');console.log(s);const p2={...p,sign:s};console.log(m.verifyNotify(p2,'secret'));})"`
Expected: 打印一个小写 32 位 hex 且第二行为 `true`。

- [ ] **Step 3: Commit**

```bash
git add mail-worker/src/service/pay/epay-provider.js
git commit -m "feat(quota): epay provider (sign/createPayment/verifyNotify/queryOrder)"
```

---

## Task 7: 套餐服务与用户侧配额/订单服务

**Files:**
- Create: `mail-worker/src/service/quota-package-service.js`
- Create: `mail-worker/src/service/quota-order-service.js`

**Interfaces:**
- Produces（package-service）：`listActive(c)`、`listAll(c)`、`add(c,params)`、`set(c,params)`、`remove(c,packageId)`、`selectById(c,packageId)`
- Produces（order-service）：
  - `createOrder(c, {userId, packageId, payType, clientIp})` → `{ orderNo, payUrl }`
  - `getStatus(c, userId, orderNo)` → `{ status, emailCount, amount, quota }`
  - `listMine(c, userId, {num,size})` → `{ list, total }`
  - `listAdmin(c, {status, keyword, num, size})` → `{ list, total }`
  - `creditOrder(c, orderNo, tradeNo)` → boolean（幂等到账）
  - `markPaid(c, orderId)`、`syncStatus(c, orderId)`、`closeTimeout(c, minutes)`、`reconcilePending(c)`

- [ ] **Step 1: 实现 `quota-package-service.js`**

```javascript
import orm from '../entity/orm';
import quotaPackage from '../entity/quota-package';
import { and, asc, eq } from 'drizzle-orm';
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
```

- [ ] **Step 2: 实现 `quota-order-service.js`**

```javascript
import orm from '../entity/orm';
import quotaOrder from '../entity/quota-order';
import { and, desc, eq, like, lt, count, sql } from 'drizzle-orm';
import { quotaOrderStatus, quotaPackageStatus } from '../const/entity-const';
import BizError from '../error/biz-error';
import { t } from '../i18n/i18n';
import quotaPackageService from './quota-package-service';
import quotaService from './quota-service';
import epayProvider from './pay/epay-provider';
import { settingService } from './setting-service';
import dayjs from 'dayjs';

function genOrderNo() {
	return 'Q' + Date.now() + Math.floor(Math.random() * 1000).toString().padStart(3, '0');
}

const quotaOrderService = {
	async createOrder(c, { userId, packageId, payType, clientIp }) {
		const pkg = await quotaPackageService.selectById(c, packageId);
		if (!pkg || pkg.status !== quotaPackageStatus.ON) throw new BizError(t('quotaPackageOff'));
		const payConfig = (await settingService.query(c)).payConfig || {};
		if (!payConfig.enabled) throw new BizError(t('payDisabled'));
		const orderNo = genOrderNo();
		await orm(c).insert(quotaOrder).values({
			orderNo, userId, packageId: pkg.packageId, packageName: pkg.name,
			emailCount: pkg.emailCount, amount: pkg.price, payType: payType || '', clientIp: clientIp || ''
		}).run();
		const { payUrl } = epayProvider.createPayment(
			{ orderNo, name: pkg.name, amountFen: pkg.price, payType },
			payConfig,
			{ notifyUrl: `${payConfig.notifyBaseUrl}/api/pay/notify`, returnUrl: `${payConfig.returnUrl}` }
		);
		return { orderNo, payUrl };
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
```

> 注：`setting-service.js` 目前是 `export default`，请确认导出名为 `settingService`；若不是，改用 `import settingService from './setting-service'`。实现前先核对（`grep "export default settingService"`）。

- [ ] **Step 3: i18n 追加订单/套餐文案（zh/en）**

zh：`quotaPackageInvalid:'套餐参数不合法', quotaPackageOff:'套餐已下架', payDisabled:'购买功能未开启', orderNotFound:'订单不存在', orderCreditSuccess:'购买成功，配额已到账',`
en 对应英文。

- [ ] **Step 4: 验证模块可加载**

Run: `node -e "Promise.all([import('./mail-worker/src/service/quota-package-service.js'),import('./mail-worker/src/service/quota-order-service.js')]).then(()=>console.log('ok')).catch(e=>{console.error(e);process.exit(1)})"`
Expected: `ok`。

- [ ] **Step 5: Commit**

```bash
git add mail-worker/src/service/quota-package-service.js mail-worker/src/service/quota-order-service.js mail-worker/src/i18n/zh.js mail-worker/src/i18n/en.js
git commit -m "feat(quota): package service and order service (create/credit/idempotent)"
```

---

## Task 8: 用户侧 API 与全景接入

**Files:**
- Create: `mail-worker/src/api/quota-api.js`
- Modify: `mail-worker/src/hono/webs.js`

**Interfaces:**
- Produces 路由（去 `/api` 前缀）：`GET /quota/packages`、`GET /quota/my`、`GET /quota/orders`、`POST /quota/order/create`、`GET /quota/order/status`。

- [ ] **Step 1: 实现 `quota-api.js`**

```javascript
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
```

> `reqUtils.getIp(c)` 若不存在，改用 `c.req.header('CF-Connecting-IP') || ''`。实现前核对 `utils/req-utils.js`。

- [ ] **Step 2: `hono/webs.js` 引入模块**

在 import 区追加：

```javascript
import '../api/quota-api';
import '../api/quota-pay-api';
import '../api/quota-admin-api';
```

- [ ] **Step 3: 验证**

Run: `curl http://127.0.0.1:8787/api/quota/my -H "Authorization: <token>"`
Expected: `{"code":200,"data":{"quotaTotal":..,"quotaUsed":..,"remaining":..,"activeEmailCount":..}}`

- [ ] **Step 4: Commit**

```bash
git add mail-worker/src/api/quota-api.js mail-worker/src/hono/webs.js
git commit -m "feat(quota): user-facing quota/order APIs and wire into app"
```

---

## Task 9: 公开支付回调 API 与安全白名单

**Files:**
- Create: `mail-worker/src/api/quota-pay-api.js`
- Modify: `mail-worker/src/security/security.js`（`exclude`）

**Interfaces:**
- Produces 路由：`GET|POST /pay/notify`（返回纯文本 `success`/`fail`）、`GET /pay/return`（302 到前端 `/pay/result?orderNo=`）。

- [ ] **Step 1: 实现 `quota-pay-api.js`**

```javascript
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
```

- [ ] **Step 2: `security.js` 增加 `/pay` 到 `exclude`**

```javascript
const exclude = [
	'/login',
	'/register',
	'/oss',
	'/setting/websiteConfig',
	'/webhooks',
	'/public/genToken',
	'/telegram',
	'/test',
	'/oauth',
	'/pay'
];
```

- [ ] **Step 3: 验证回调**

Run（模拟一次合规回调；`<sign>` 用 Task6 的 buildSign 以你的 key 计算）:
`curl "http://127.0.0.1:8787/api/pay/notify?pid=<pid>&out_trade_no=<orderNo>&money=<元>&trade_status=TRADE_SUCCESS&trade_no=T123&sign=<sign>&sign_type=MD5"`
Expected: 返回文本 `success`；对应订单 `status=1`、`credit_flag=1`；用户 `quota_total` 已增。伪造错误 sign 返回 `fail` 且订单不变。

- [ ] **Step 4: Commit**

```bash
git add mail-worker/src/api/quota-pay-api.js mail-worker/src/security/security.js
git commit -m "feat(quota): public epay notify/return callback with sign+amount verification"
```

---

## Task 10: 管理员套餐/订单 API 与权限

**Files:**
- Create: `mail-worker/src/api/quota-admin-api.js`
- Modify: `mail-worker/src/security/security.js`（`requirePerms` + `premKey`）

**Interfaces:**
- Produces 路由：`GET /quota-package/list`、`POST /quota-package/add`、`PUT /quota-package/set`、`DELETE /quota-package/delete`、`GET /order/list`、`PUT /order/markPaid`、`PUT /order/syncStatus`。

- [ ] **Step 1: 实现 `quota-admin-api.js`**

```javascript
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
```

- [ ] **Step 2: `security.js` 增加 requirePerms 与 premKey**

`requirePerms` 数组追加：

```javascript
	'/quota-package/add',
	'/quota-package/list',
	'/quota-package/set',
	'/quota-package/delete',
	'/order/list',
	'/order/markPaid',
	'/order/syncStatus'
```

`premKey` 追加：

```javascript
	'quota-package:query': ['/quota-package/list'],
	'quota-package:set': ['/quota-package/add', '/quota-package/set', '/quota-package/delete'],
	'order:query': ['/order/list'],
	'order:set': ['/order/markPaid', '/order/syncStatus'],
```

- [ ] **Step 3: 验证权限**

Run（普通用户 token）: `curl http://127.0.0.1:8787/api/quota-package/list -H "Authorization: <普通用户token>"`
Expected: `{"code":403,...}`。
Run（管理员 token）同一请求 → `code:200`。

- [ ] **Step 4: Commit**

```bash
git add mail-worker/src/api/quota-admin-api.js mail-worker/src/security/security.js
git commit -m "feat(quota): admin package/order APIs with RBAC"
```

---

## Task 11: 定时任务与配额到账 WebSocket 通知

**Files:**
- Modify: `mail-worker/src/index.js`（`scheduled`）
- Modify: `mail-worker/src/websocket/notify.js`（新增 `notifyQuotaUpdated`）
- Modify: `mail-worker/src/service/quota-order-service.js`（creditOrder 后触发通知）
- Modify: `mail-vue/src/websocket/client.js`（识别 `quota_updated`）

**Interfaces:**
- Produces: `notifyQuotaUpdated(env, ctx, userId, remaining)`；`scheduled` 调用 `closeTimeout`、`reconcilePending`。

- [ ] **Step 1: `notify.js` 新增推送**

```javascript
export function notifyQuotaUpdated(env, ctx, userId, remaining) {
	if (!env?.ws || !userId) return;
	const payload = { type: 'quota_updated', userId, remaining };
	const task = env.ws.getByName(String(userId)).notify(payload).catch(err => console.error('ws quota notify failed', err));
	if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(task); else void task;
}
```

- [ ] **Step 2: `creditOrder` 末尾触发通知**

在 `quota-order-service.js` 顶部 `import { notifyQuotaUpdated } from '../websocket/notify';`，并在 `creditOrder` 成功 `return true` 前：

```javascript
		try {
			const quota = await quotaService.getMyQuota(c, row.userId);
			let ctx;
			try { ctx = c.executionCtx; } catch { ctx = undefined; }
			notifyQuotaUpdated(c.env, ctx, row.userId, quota.remaining);
		} catch (e) { /* 通知失败不影响到账 */ }
```

- [ ] **Step 3: `index.js` scheduled 增加任务**

在 `scheduled` 的常规分支中（`verifyRecordService.clearRecord` 之前或之后）追加：

```javascript
		const quotaOrderService = (await import('./service/quota-order-service')).default;
		await quotaOrderService.closeTimeout(env, 30);
		await quotaOrderService.reconcilePending(env);
```

- [ ] **Step 4: `client.js` 处理 `quota_updated`**

在 `socket.onmessage` 中，`payload?.type !== 'new_message'` 判断前增加：

```javascript
			if (payload?.type === 'quota_updated') {
				options?.onQuotaUpdated?.(payload);
				return;
			}
```

- [ ] **Step 5: 验证**

Run: 手动触发 `curl` 一次 notify 回调（Task9）后，前端（已登录、收件箱页）应在数秒内弹「配额已到账」提示且顶部剩余配额刷新。
Expected: 不刷新页面即可看到配额更新提示。

- [ ] **Step 6: Commit**

```bash
git add mail-worker/src/index.js mail-worker/src/websocket/notify.js mail-worker/src/service/quota-order-service.js mail-vue/src/websocket/client.js
git commit -m "feat(quota): scheduled close/reconcile and realtime quota_updated push"
```

---

## Task 12: 前端请求层与 store

**Files:**
- Create: `mail-vue/src/request/quota.js`
- Create: `mail-vue/src/request/quota-admin.js`
- Create: `mail-vue/src/store/quota.js`

**Interfaces:**
- Produces: `getMyQuota/listPackages/listMyOrders/createOrder/getOrderStatus`；`listPackagesAdmin/addPackage/setPackage/deletePackage/listOrders/markPaid/syncStatus`；`useQuotaStore`（state `myQuota`，action `load()`）。

- [ ] **Step 1: `request/quota.js`**

```javascript
import http from '@/axios/index.js';
export function getMyQuota() { return http.get('/quota/my'); }
export function listPackages() { return http.get('/quota/packages'); }
export function listMyOrders(num = 1, size = 10) { return http.get('/quota/orders', { params: { num, size } }); }
export function createOrder(packageId, payType) { return http.post('/quota/order/create', { packageId, payType }); }
export function getOrderStatus(orderNo) { return http.get('/quota/order/status', { params: { orderNo } }); }
```

- [ ] **Step 2: `request/quota-admin.js`**

```javascript
import http from '@/axios/index.js';
export function listPackagesAdmin() { return http.get('/quota-package/list'); }
export function addPackage(data) { return http.post('/quota-package/add', data); }
export function setPackage(data) { return http.put('/quota-package/set', data); }
export function deletePackage(packageId) { return http.delete('/quota-package/delete', { params: { packageId } }); }
export function listOrders(params) { return http.get('/order/list', { params }); }
export function markPaid(orderId) { return http.put('/order/markPaid', { orderId }); }
export function syncStatus(orderId) { return http.put('/order/syncStatus', { orderId }); }
```

- [ ] **Step 3: `store/quota.js`**

```javascript
import { defineStore } from 'pinia';
import { getMyQuota } from '@/request/quota.js';
export const useQuotaStore = defineStore('quota', {
	state: () => ({ myQuota: { quotaTotal: 0, quotaUsed: 0, remaining: 0, activeEmailCount: 0 } }),
	getters: { canCreate: (s) => s.myQuota.remaining > 0 },
	actions: {
		async load() { this.myQuota = await getMyQuota(); return this.myQuota; }
	}
});
```

- [ ] **Step 4: Commit**

```bash
git add mail-vue/src/request/quota.js mail-vue/src/request/quota-admin.js mail-vue/src/store/quota.js
git commit -m "feat(quota): frontend request layer and quota store"
```

---

## Task 13: 我的邮箱配额页 + 路由 + 菜单

**Files:**
- Create: `mail-vue/src/views/quota/index.vue`
- Modify: `mail-vue/src/router/index.js`
- Modify: `mail-vue/src/layout/aside/index.vue`

**Interfaces:**
- Consumes: `useQuotaStore`、`listPackages`、`createOrder`、`listMyOrders`。

- [ ] **Step 1: `views/quota/index.vue`（结构：统计卡 + 套餐卡 + 历史表）**

```vue
<template>
  <div class="quota-page">
    <el-scrollbar height="100%">
      <div class="box">
        <div class="title">{{ $t('myQuota') }}</div>
        <el-row :gutter="16" class="stats">
          <el-col :span="6"><el-card><div class="label">{{ $t('quotaTotal') }}</div><div class="num">{{ q.quotaTotal }}</div></el-card></el-col>
          <el-col :span="6"><el-card><div class="label">{{ $t('quotaUsed') }}</div><div class="num">{{ q.quotaUsed }}</div></el-card></el-col>
          <el-col :span="6"><el-card><div class="label">{{ $t('quotaRemaining') }}</div><div class="num remain">{{ q.remaining }}</div></el-card></el-col>
          <el-col :span="6"><el-card><div class="label">{{ $t('activeEmailCount') }}</div><div class="num">{{ q.activeEmailCount }}</div></el-card></el-col>
        </el-row>

        <div class="title">{{ $t('buyQuota') }}</div>
        <el-radio-group v-model="payType" class="paytype">
          <el-radio-button label="alipay">{{ $t('payAlipay') }}</el-radio-button>
          <el-radio-button label="wxpay">{{ $t('payWxpay') }}</el-radio-button>
        </el-radio-group>
        <el-row :gutter="16">
          <el-col :span="6" v-for="p in packages" :key="p.packageId">
            <el-card class="pkg">
              <div class="pkg-name">{{ p.name }}</div>
              <div class="pkg-count">{{ p.emailCount }} {{ $t('emailUnit') }}</div>
              <div class="pkg-price">￥{{ (p.price/100).toFixed(2) }}
                <span v-if="p.originalPrice" class="origin">￥{{ (p.originalPrice/100).toFixed(2) }}</span>
              </div>
              <el-button type="primary" :loading="buying===p.packageId" @click="buy(p)">{{ $t('buyNow') }}</el-button>
            </el-card>
          </el-col>
        </el-row>

        <div class="title">{{ $t('purchaseHistory') }}</div>
        <el-table :data="orders" style="width:100%">
          <el-table-column prop="packageName" :label="$t('packageName')" />
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="120" />
          <el-table-column :label="$t('amount')" width="120"><template #default="{row}">￥{{ (row.amount/100).toFixed(2) }}</template></el-table-column>
          <el-table-column :label="$t('status')" width="120"><template #default="{row}"><el-tag :type="tagType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
          <el-table-column prop="createTime" :label="$t('createTime')" width="180" />
        </el-table>
      </div>
    </el-scrollbar>
  </div>
</template>
<script setup>
import { reactive, ref, onMounted } from 'vue';
import { useQuotaStore } from '@/store/quota.js';
import { listPackages, listMyOrders, createOrder, getMyQuota } from '@/request/quota.js';
const quotaStore = useQuotaStore();
const q = reactive({ quotaTotal: 0, quotaUsed: 0, remaining: 0, activeEmailCount: 0 });
const packages = ref([]);
const orders = ref([]);
const payType = ref('alipay');
const buying = ref(0);
const statusMap = { 0: 'pending', 1: 'paid', 2: 'closed', 3: 'refund', 4: 'error' };
function statusText(s) { return s === 1 ? '已支付' : (s === 0 ? '待支付' : (s === 2 ? '已关闭' : (s === 3 ? '已退款' : '异常'))); }
function tagType(s) { return s === 1 ? 'success' : (s === 0 ? 'warning' : (s === 4 ? 'danger' : 'info')); }
async function loadAll() {
  const m = await getMyQuota(); Object.assign(q, m);
  packages.value = await listPackages();
  const r = await listMyOrders(1, 20); orders.value = r.list || [];
}
async function buy(p) {
  buying.value = p.packageId;
  try {
    const { payUrl } = await createOrder(p.packageId, payType.value);
    window.location.href = payUrl;
  } finally { buying.value = 0; }
}
onMounted(loadAll);
</script>
<style scoped lang="scss">
.quota-page { height:100%; min-height:0; overflow:hidden; }
.box { padding: 32px 40px; }
.title { font-size:18px; font-weight:bold; margin: 8px 0 16px; }
.stats { margin-bottom: 8px; }
.label { color: var(--secondary-text-color); font-size: 13px; }
.num { font-size: 26px; font-weight: 700; margin-top: 6px; }
.num.remain { color: #18a058; }
.paytype { margin-bottom: 16px; }
.pkg { margin-bottom: 16px; text-align: center; }
.pkg-name { font-weight: 600; }
.pkg-count { color: var(--secondary-text-color); margin: 6px 0; }
.pkg-price { font-size: 20px; color: #f56c6c; margin-bottom: 12px; }
.origin { font-size: 13px; color: #999; text-decoration: line-through; margin-left: 6px; }
</style>
```

- [ ] **Step 2: `router/index.js` 增加 `/quota` 与 `/pay/result` 子路由（layout children 内）**

```javascript
            {
                path: '/quota',
                name: 'quota',
                component: () => import('@/views/quota/index.vue'),
                meta: { title: 'myQuota', name: 'quota', menu: true }
            },
```

并在顶层路由数组追加（非 layout children，独立页）：

```javascript
    {
        path: '/pay/result',
        name: 'pay-result',
        component: () => import('@/views/pay-result/index.vue')
    },
```

- [ ] **Step 3: `aside/index.vue` 在"邮箱"区（trash/setting 同组）增加入口**

```vue
          <el-menu-item @click="router.push({name: 'quota'})" index="quota"
                        :class="route.meta.name === 'quota' ? 'choose-item' : ''">
            <Icon icon="mdi:account-cash-outline" width="20" height="20" />
            <span class="menu-name" style="margin-left: 16px">{{$t('myQuota')}}</span>
          </el-menu-item>
```

- [ ] **Step 4: 验证**

Run: `pnpm --prefix mail-vue run dev`（或整体 `pnpm dev`），登录后访问 `/quota`。
Expected: 显示四张统计卡、套餐卡、历史表；点购买跳转易支付收银台。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/views/quota/index.vue mail-vue/src/router/index.js mail-vue/src/layout/aside/index.vue
git commit -m "feat(quota): my-quota page with packages, stats and history"
```

---

## Task 14: 支付结果页 + 轮询 + WS 处理

**Files:**
- Create: `mail-vue/src/views/pay-result/index.vue`
- Modify: `mail-vue/src/views/email/index.vue`（`inboxWs.start({...})` 调用处，挂 `onQuotaUpdated`）

**Interfaces:**
- Consumes: `getOrderStatus`、`useQuotaStore`。

- [ ] **Step 1: `views/pay-result/index.vue`**

```vue
<template>
  <div class="result-page">
    <el-result :icon="icon" :title="title" :sub-title="sub">
      <template #extra>
        <el-button type="primary" @click="$router.replace('/quota')">{{ $t('viewMyQuota') }}</el-button>
        <el-button @click="$router.replace('/inbox')">{{ $t('backInbox') }}</el-button>
      </template>
    </el-result>
  </div>
</template>
<script setup>
import { ref, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { getOrderStatus } from '@/request/quota.js';
import { useQuotaStore } from '@/store/quota.js';
const route = useRoute();
const quotaStore = useQuotaStore();
const icon = ref('info'); const title = ref('支付确认中…'); const sub = ref('');
let timer = null; let count = 0;
async function poll(orderNo) {
  count++;
  try {
    const r = await getOrderStatus(orderNo);
    if (r.status === 1) {
      icon.value = 'success'; title.value = '支付成功'; sub.value = `配额 +${r.emailCount} 已到账`;
      quotaStore.myQuota = r.quota; clearInterval(timer); return;
    }
    if (r.status === 2 || r.status === 4) { icon.value = 'error'; title.value = '订单已关闭/异常'; clearInterval(timer); return; }
  } catch (e) {}
  if (count >= 15) { icon.value = 'warning'; title.value = '支付确认中'; sub.value = '请在「我的邮箱配额」查看订单记录'; clearInterval(timer); }
}
onMounted(() => {
  const orderNo = route.query.orderNo;
  if (!orderNo) { icon.value='warning'; title.value='缺少订单号'; return; }
  poll(orderNo); timer = setInterval(() => poll(orderNo), 2000);
});
</script>
<style scoped>.result-page{height:100%;display:flex;align-items:center;justify-content:center;}</style>
```

- [ ] **Step 2: 在收件箱 WS 启动处挂 `onQuotaUpdated`**

找到 `views/email/index.vue` 中 `inboxWs.start({...})` 调用点（约 line 48），在其 options 增加：

```javascript
      onQuotaUpdated: (payload) => {
        quotaStore.myQuota.remaining = payload.remaining;
        ElMessage({ message: '配额已到账', type: 'success', plain: true });
      },
```

并在该组件引入 `import { useQuotaStore } from '@/store/quota.js'` 与 `const quotaStore = useQuotaStore()`。

- [ ] **Step 3: 验证**

Run: 完成一次下单→回调后回到 `/pay/result?orderNo=xxx`。
Expected: 2s 内显示"支付成功 / 配额 +N 已到账"；在其它页面停留时也能收到「配额已到账」提示。

- [ ] **Step 4: Commit**

```bash
git add mail-vue/src/views/pay-result/index.vue mail-vue/src/views/email/index.vue
git commit -m "feat(quota): pay result page polling and realtime quota toast"
```

---

## Task 15: 账号侧栏配额门控

**Files:**
- Modify: `mail-vue/src/layout/account/index.vue`

**Interfaces:**
- Consumes: `useQuotaStore`。

- [ ] **Step 1: 头部加剩余配额徽标**

在 `<div class="head-opt">` 内 `refresh` 图标后追加：

```vue
      <span class="quota-badge" v-if="quotaStore.myQuota">
        {{ $t('quotaRemainingShort') }} {{ quotaStore.myQuota.remaining }}
      </span>
```

- [ ] **Step 2: 改造 `add()` 门控**

将 `function add()` 改为：

```javascript
function add() {
  if (quotaStore.myQuota.remaining <= 0) {
    ElMessageBox.confirm(t('quotaInsufficientGoBuy'), {
      confirmButtonText: t('buyNow'), cancelButtonText: t('cancel'), type: 'warning'
    }).then(() => router.push({ name: 'quota' })).catch(() => {});
    return;
  }
  addForm.suffix = addForm.suffix || settingStore.domainList[0]
  showAdd.value = true
  setTimeout(() => { addRef.value.focus() }, 100)
}
```

引入：`import { useQuotaStore } from '@/store/quota.js'`、`import router from '@/router/index.js'`、`const quotaStore = useQuotaStore()`。

- [ ] **Step 3: 创建成功/初始化后刷新配额**

在 `getAccountList` 首次加载处及 `accountAdd` 成功回调里、`init` 后调用 `quotaStore.load()`。最小改动：`onMounted`（或 setup 末尾）加：

```javascript
quotaStore.load()
```

并在 `accountAdd(...).then(account => { ... })` 内追加 `quotaStore.load()`。

- [ ] **Step 4: 验证**

设测试用户 `remaining=0`，登录后点侧栏 `+`。
Expected: 弹"配额不足，前往购买？"，确认跳 `/quota`；`remaining>0` 时正常打开新增弹窗。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/layout/account/index.vue
git commit -m "feat(quota): gate add-account by quota and show remaining badge"
```

---

## Task 16: 个人中心配额区块

**Files:**
- Modify: `mail-vue/src/views/setting/index.vue`

- [ ] **Step 1: 新增「我的邮箱配额」区块**

在 `.box` 内、`del-email` 之前插入：

```vue
    <div class="quota-block">
      <div class="title">{{$t('myQuota')}}</div>
      <div class="setting-row">
        <div>{{$t('quotaRemaining')}}</div>
        <div>{{ quota.remaining }} / {{ quota.quotaTotal }}</div>
      </div>
      <div class="setting-row">
        <div>{{$t('verbUsed')}}</div>
        <div>{{ quota.quotaUsed }}</div>
      </div>
      <el-button type="primary" @click="$router.push('/quota')">{{$t('viewAndBuy')}}</el-button>
    </div>
```

- [ ] **Step 2: script 引入与加载**

```javascript
import { useQuotaStore } from '@/store/quota.js'
const quotaStore = useQuotaStore()
const quota = reactive({ quotaTotal: 0, quotaUsed: 0, remaining: 0, activeEmailCount: 0 })
onMounted(async () => { Object.assign(quota, await quotaStore.load()) })
```

（并在文件顶部 import `onMounted`。）

- [ ] **Step 3: 验证**

Run: 打开 `/settings`。
Expected: 显示剩余/累计/已用，点按钮跳 `/quota`。

- [ ] **Step 4: Commit**

```bash
git add mail-vue/src/views/setting/index.vue
git commit -m "feat(quota): show my-quota block in personal center"
```

---

## Task 17: 管理员「套餐管理」页

**Files:**
- Create: `mail-vue/src/views/quota-package/index.vue`
- Modify: `mail-vue/src/perm/perm.js`（routers 增加管理员路由）
- Modify: `mail-vue/src/layout/aside/index.vue`（管理区菜单）

- [ ] **Step 1: `views/quota-package/index.vue`**

```vue
<template>
  <div class="pkg-page">
    <el-scrollbar height="100%">
      <div class="box">
        <div class="head">
          <div class="title">{{$t('quotaPackageManage')}}</div>
          <el-button type="primary" @click="openEdit()">{{$t('add')}}</el-button>
        </div>
        <el-table :data="list" style="width:100%">
          <el-table-column prop="name" :label="$t('packageName')" />
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="120" />
          <el-table-column :label="$t('price')" width="120"><template #default="{row}">￥{{ (row.price/100).toFixed(2) }}</template></el-table-column>
          <el-table-column prop="sort" :label="$t('sort')" width="90" />
          <el-table-column :label="$t('status')" width="110"><template #default="{row}"><el-tag :type="row.status===0?'success':'info'">{{ row.status===0?'上架':'下架' }}</el-tag></template></el-table-column>
          <el-table-column :label="$t('action')" width="180"><template #default="{row}"><el-button link type="primary" @click="openEdit(row)">{{$t('edit')}}</el-button><el-button link type="danger" @click="remove(row)">{{$t('delete')}}</el-button></template></el-table-column>
        </el-table>
      </div>
    </el-scrollbar>
    <el-dialog v-model="show" :title="form.packageId?'编辑套餐':'新增套餐'" width="420">
      <el-form label-width="90">
        <el-form-item :label="$t('packageName')"><el-input v-model="form.name" /></el-form-item>
        <el-form-item :label="$t('quotaCount')"><el-input-number v-model="form.emailCount" :min="1" /></el-form-item>
        <el-form-item :label="$t('priceYuan')"><el-input-number v-model="form.priceYuan" :min="0" :precision="2" /></el-form-item>
        <el-form-item :label="$t('originalPriceYuan')"><el-input-number v-model="form.originalYuan" :min="0" :precision="2" /></el-form-item>
        <el-form-item :label="$t('sort')"><el-input-number v-model="form.sort" :min="0" /></el-form-item>
        <el-form-item :label="$t('status')"><el-switch v-model="form.status" :active-value="0" :inactive-value="1" /></el-form-item>
        <el-form-item :label="$t('description')"><el-input v-model="form.description" /></el-form-item>
      </el-form>
      <template #footer><el-button @click="show=false">{{$t('cancel')}}</el-button><el-button type="primary" @click="save">{{$t('save')}}</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue';
import { listPackagesAdmin, addPackage, setPackage, deletePackage } from '@/request/quota-admin.js';
const list = ref([]); const show = ref(false); const saving = ref(false);
const form = reactive({ packageId: null, name: '', emailCount: 5, priceYuan: 0, originalYuan: 0, sort: 0, status: 0, description: '' });
async function load() { list.value = await listPackagesAdmin(); }
function openEdit(row) {
  if (row) { Object.assign(form, { packageId: row.packageId, name: row.name, emailCount: row.emailCount, priceYuan: row.price/100, originalYuan: row.originalPrice/100, sort: row.sort, status: row.status, description: row.description }); }
  else { Object.assign(form, { packageId: null, name: '', emailCount: 5, priceYuan: 0, originalYuan: 0, sort: 0, status: 0, description: '' }); }
  show.value = true;
}
async function save() {
  saving.value = true;
  try {
    const payload = { name: form.name, emailCount: form.emailCount, price: Math.round(form.priceYuan*100), originalPrice: Math.round(form.originalYuan*100), sort: form.sort, status: form.status, description: form.description };
    if (form.packageId) await setPackage({ packageId: form.packageId, ...payload });
    else await addPackage(payload);
    show.value = false; await load();
  } finally { saving.value = false; }
}
async function remove(row) { await ElMessageBox.confirm('确认删除该套餐?', '提示', { type: 'warning' }); await deletePackage(row.packageId); await load(); }
onMounted(load);
</script>
<style scoped lang="scss">.pkg-page{height:100%;min-height:0;overflow:hidden;}.box{padding:32px 40px;}.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;}.title{font-size:18px;font-weight:bold;}</style>
```

- [ ] **Step 2: `perm/perm.js` routers 增加**

```javascript
    'quota-package:query': [{
        path: '/admin/quota-package',
        name: 'quota-package',
        component: () => import('@/views/quota-package/index.vue'),
        meta: { title: 'quotaPackageManage', name: 'quota-package', menu: true }
    }],
```

- [ ] **Step 3: `aside/index.vue` 管理区增加菜单**

```vue
        <el-menu-item @click="router.push({name: 'quota-package'})" index="quota-package" v-perm="'quota-package:query'"
                      :class="route.meta.name === 'quota-package' ? 'choose-item' : ''">
          <Icon icon="mdi:package-variant-closed" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('quotaPackageManage')}}</span>
        </el-menu-item>
```

- [ ] **Step 4: 验证**

Run: 管理员登录，进入「套餐管理」。
Expected: 可新增/编辑/上下架/删除套餐，列表即时刷新。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/views/quota-package/index.vue mail-vue/src/perm/perm.js mail-vue/src/layout/aside/index.vue
git commit -m "feat(quota): admin package management page and menu"
```

---

## Task 18: 管理员「订单管理」页

**Files:**
- Create: `mail-vue/src/views/orders/index.vue`
- Modify: `mail-vue/src/perm/perm.js`
- Modify: `mail-vue/src/layout/aside/index.vue`

- [ ] **Step 1: `views/orders/index.vue`**

```vue
<template>
  <div class="order-page">
    <el-scrollbar height="100%">
      <div class="box">
        <div class="head">
          <div class="title">{{$t('orderManage')}}</div>
          <div class="filters">
            <el-select v-model="query.status" clearable :placeholder="$t('status')" style="width:130px" @change="load(1)">
              <el-option label="待支付" :value="0"/><el-option label="已支付" :value="1"/><el-option label="已关闭" :value="2"/><el-option label="异常" :value="4"/>
            </el-select>
            <el-input v-model="query.keyword" :placeholder="$t('orderNo')" style="width:200px" clearable @keyup.enter="load(1)"/>
            <el-button @click="load(1)">{{$t('search')}}</el-button>
          </div>
        </div>
        <el-table :data="list" style="width:100%">
          <el-table-column prop="orderNo" :label="$t('orderNo')" width="190" />
          <el-table-column prop="packageName" :label="$t('packageName')" />
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="100" />
          <el-table-column :label="$t('amount')" width="110"><template #default="{row}">￥{{ (row.amount/100).toFixed(2) }}</template></el-table-column>
          <el-table-column :label="$t('status')" width="100"><template #default="{row}"><el-tag :type="row.status===1?'success':(row.status===0?'warning':(row.status===4?'danger':'info'))">{{ statusText(row.status) }}</el-tag></template></el-table-column>
          <el-table-column prop="createTime" :label="$t('createTime')" width="170" />
          <el-table-column :label="$t('action')" width="200"><template #default="{row}"><el-button link type="primary" :disabled="row.status===1" @click="doMarkPaid(row)">{{$t('markPaid')}}</el-button><el-button link @click="doSync(row)">{{$t('syncStatus')}}</el-button></template></el-table-column>
        </el-table>
        <el-pagination class="pager" layout="prev,pager,next,total" :total="total" :page-size="query.size" :current-page="query.num" @current-change="load"/>
      </div>
    </el-scrollbar>
  </div>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue';
import { listOrders, markPaid, syncStatus } from '@/request/quota-admin.js';
const list = ref([]); const total = ref(0);
const query = reactive({ status: '', keyword: '', num: 1, size: 10 });
function statusText(s){return s===1?'已支付':s===0?'待支付':s===2?'已关闭':s===3?'已退款':'异常';}
async function load(page){ if(page)query.num=page; const r=await listOrders(query); list.value=r.list; total.value=r.total; }
async function doMarkPaid(row){ await ElMessageBox.confirm('确认将该订单标记为已支付并加配额?','提示',{type:'warning'}); await markPaid(row.orderId); await load(); }
async function doSync(row){ await syncStatus(row.orderId); await load(); }
onMounted(()=>load(1));
</script>
<style scoped lang="scss">.order-page{height:100%;min-height:0;overflow:hidden;}.box{padding:32px 40px;}.head{display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;}.title{font-size:18px;font-weight:bold;}.filters{display:flex;gap:10px;}.pager{margin-top:16px;justify-content:flex-end;}</style>
```

- [ ] **Step 2: `perm/perm.js` 增加订单路由**

```javascript
    'order:query': [{
        path: '/admin/orders',
        name: 'orders',
        component: () => import('@/views/orders/index.vue'),
        meta: { title: 'orderManage', name: 'orders', menu: true }
    }],
```

- [ ] **Step 3: `aside/index.vue` 管理区增加菜单**

```vue
        <el-menu-item @click="router.push({name: 'orders'})" index="orders" v-perm="'order:query'"
                      :class="route.meta.name === 'orders' ? 'choose-item' : ''">
          <Icon icon="mdi:receipt-text-outline" width="20" height="20" />
          <span class="menu-name" style="margin-left: 16px">{{$t('orderManage')}}</span>
        </el-menu-item>
```

- [ ] **Step 4: 验证**

Run: 管理员进入「订单管理」，筛选/搜索/标记已支付/同步状态。
Expected: 标记已支付后订单变已支付，对应用户配额到账；同步可补偿已付未到账订单。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/views/orders/index.vue mail-vue/src/perm/perm.js mail-vue/src/layout/aside/index.vue
git commit -m "feat(quota): admin order management page and menu"
```

---

## Task 19: 系统设置-支付配置区块

**Files:**
- Modify: `mail-vue/src/views/sys-setting/index.vue`

- [ ] **Step 1: 增「支付与配额」表单分组**

在设置表单合适位置追加（沿用页面既有 `el-form` / `form.payConfig` 绑定与保存）：

```vue
        <div class="section-title">支付与配额</div>
        <el-form-item label="开启购买">
          <el-switch v-model="form.payConfig.enabled" />
        </el-form-item>
        <el-form-item label="易支付网关">
          <el-input v-model="form.payConfig.gateway" placeholder="https://pay.example.com/" />
        </el-form-item>
        <el-form-item label="商户 ID (pid)">
          <el-input v-model="form.payConfig.pid" />
        </el-form-item>
        <el-form-item label="商户密钥 (key)">
          <el-input v-model="form.payConfig.key" type="password" show-password />
        </el-form-item>
        <el-form-item label="回调基地址">
          <el-input v-model="form.payConfig.notifyBaseUrl" placeholder="https://your-domain" />
        </el-form-item>
        <el-form-item label="同步返回地址">
          <el-input v-model="form.payConfig.returnUrl" placeholder="https://your-domain" />
        </el-form-item>
        <el-form-item label="注册赠送配额">
          <el-input-number v-model="form.payConfig.defaultQuota" :min="0" />
        </el-form-item>
```

- [ ] **Step 2: 读写对接**

- 加载：`settingQuery()` 返回的 `payConfig` 为 JSON 字符串时，`form.payConfig = JSON.parse(...)`；保存：`settingSet({ pay_config: JSON.stringify(form.payConfig) })`（与现有字段命名对齐——后端列名 `pay_config`，Hono `setting/set` 走 `orm.update(setting)`，键需为 `payConfig`；请在 `settingService.set` 中兼容 `pay_config`→`payConfig`，或前端直接传 `payConfig` 对象让其展开）。

> 实施前核对 `setting/set` 的入参字段命名（前端现有用 camelCase，如 `setBlackList` 传 `blackSubject`）。因此本区块用 `form.payConfig` + `settingSet({ payConfig: form.payConfig })`，由后端 `setting-service.set` 里 `if (params.payConfig) params.payConfig = JSON.stringify(params.payConfig)` 处理。

- [ ] **Step 3: 后端 `setting-service.set` 兼容 payConfig**

在 `set` 方法内 `params.resendTokens = JSON.stringify(resendTokens);` 附近追加：

```javascript
		if (params.payConfig && typeof params.payConfig === 'object') {
			params.payConfig = JSON.stringify(params.payConfig);
		}
```

并在 `websiteConfig` 返回对象追加：`payEnabled: !!settingRow.payConfig?.enabled,`（`get` 内已解析 `payConfig` 为对象）。

- [ ] **Step 4: 验证**

Run: 管理员在系统设置填写易支付参数并保存；重启读回仍存在；`GET /api/setting/websiteConfig` 返回 `payEnabled`。
Expected: 配置持久化、读回一致。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/views/sys-setting/index.vue mail-worker/src/service/setting-service.js
git commit -m "feat(quota): epay payment config UI and payEnabled flag"
```

---

## Task 20: i18n 补齐与 UI 一致性收尾

**Files:**
- Modify: `mail-vue/src/i18n/zh.js`
- Modify: `mail-vue/src/i18n/en.js`

- [ ] **Step 1: 追加前端 i18n 键（zh）**

```javascript
	myQuota: '我的邮箱配额',
	quotaTotal: '累计购买',
	quotaUsed: '已使用',
	quotaRemaining: '剩余可用配额',
	quotaRemainingShort: '剩余',
	activeEmailCount: '当前有效邮箱',
	buyQuota: '购买邮箱配额',
	buyNow: '立即购买',
	payAlipay: '支付宝',
	payWxpay: '微信支付',
	emailUnit: '个',
	purchaseHistory: '历史购买记录',
	packageName: '套餐',
	quotaCount: '数量',
	amount: '金额',
	status: '状态',
	createTime: '时间',
	quotaInsufficientGoBuy: '邮箱配额不足，前往购买配额？',
	viewMyQuota: '查看我的配额',
	backInbox: '返回收件箱',
	viewAndBuy: '查看与购买',
	verbUsed: '已使用',
	quotaPackageManage: '套餐管理',
	orderManage: '订单管理',
	orderNo: '订单号',
	markPaid: '标记已支付',
	syncStatus: '同步支付状态',
	price: '价格',
	priceYuan: '价格(元)',
	originalPriceYuan: '原价(元)',
	sort: '排序',
	description: '描述',
	search: '搜索',
	action: '操作',
	edit: '编辑',
```

- [ ] **Step 2: 追加英文对应（en）**

同步补全上列所有键的英文翻译（如 `myQuota:'My Email Quota', quotaRemaining:'Remaining', ...`）。

- [ ] **Step 3: 一致性自检**

- 新增页面标题字号、卡片间距、按钮风格与现有 `views/setting`、`sys-setting` 一致。
- 深/浅色主题下颜色使用 `--el-*` / `--secondary-text-color` 变量，勿写死。

- [ ] **Step 4: 构建验证**

Run: `pnpm --prefix mail-vue run build`
Expected: 构建成功，产物输出到 `mail-worker/dist`，无缺键告警。

- [ ] **Step 5: Commit**

```bash
git add mail-vue/src/i18n/zh.js mail-vue/src/i18n/en.js
git commit -m "feat(quota): i18n keys and UI consistency polish"
```

---

## Task 21: 端到端场景测试

**Files:**
- Create: `mail-worker/test/quota.e2e.md`（记录手工/脚本验证步骤与结果）——测试记录，非产品代码。

> 复用 §12 用例矩阵 T1–T14。此任务以 `wrangler dev` + 本地 mock 易支付执行，逐条记录结果。

- [ ] **Step 1: 准备测试数据与 mock**

- 建套餐：管理员 `POST /api/quota-package/add` 建 5/10/20 三个档。
- 设 `pay_config` 开启并填入测试网关（可用本地 mock）。
- 用 `wrangler d1 execute` 设定不同用户初始配额。

- [ ] **Step 2: 逐条执行 T1–T14 并记录**

关键命令示例（T1 配额不足）：
`curl -X POST http://127.0.0.1:8787/api/account/add -H "Authorization: <token0>" -H "Content-Type: application/json" -d '{"email":"x@example.com"}'` → 期望 403 `quotaInsufficient`。

T4 到账：下单→构造合规 notify→查 `/api/quota/my` 期望 `quotaTotal` 增、`remaining` 增。

T5 重复回调：连续两次相同 notify → `quota_total` 只加一次。

T7 删信不返还：删除一个邮箱后 `/api/quota/my` 的 `remaining` 不变。

- [ ] **Step 3: 汇总结果**

在 `quota.e2e.md` 记录每条 PASS/FAIL 与证据（响应片段/DB 查询结果）。全部 PASS 方可交付。

- [ ] **Step 4: Commit**

```bash
git add mail-worker/test/quota.e2e.md
git commit -m "test(quota): end-to-end scenario matrix results"
```

---

## Self-Review（作者自查，已执行）

- **Spec 覆盖**：§1 门控→Task4/15；§2 套餐→Task7/17；§3 个人中心→Task13/16；§4 权限→Task10；§5 完整流程→Task6/7/9/11；§6 测试→Task21；§7 UI 一致→Task20。均有对应任务。
- **占位符扫描**：易支付字段以"TBD（以文档为准）"显式标注并给出可运行的标准实现，非空白占位；其余步骤均含具体代码/命令。
- **类型/命名一致性**：`quotaTotal/quotaUsed/remaining/activeEmailCount`、`orderNo/orderId/creditFlag`、`status` 枚举 0/1/2/3/4 全计划统一；服务方法名 `reserveQuota/releaseQuota/creditQuota/getMyQuota`、`createOrder/creditOrder/getStatus/listMine/listAdmin/markPaid/syncStatus/closeTimeout/reconcilePending` 前后一致。

## 执行注意事项（落地前核对）

1. `setting-service.js` 的导出方式（`export default settingService`）以实际为准，Task7 的 import 相应调整。
2. `utils/req-utils.js` 是否提供 `getIp`；否则用 `c.req.header('CF-Connecting-IP')`。
3. `inboxWs.start({...})` 调用位置在 `views/email/index.vue`（已确认）；如需全局到账提示，也可在 `views/all-email/index.vue` 的 `allEmailWs.start` 同步挂 `onQuotaUpdated`。
4. 现有 `mail-worker/test/index.spec.js` 与 `vitest.config.js` 引用了不存在的 `wrangler.jsonc`，测试以 `wrangler dev` + curl 为主；如需 vitest workers 池，需补 `wrangler.jsonc`（另列任务）。
5. 易支付真实参数/签名细节待接口文档到位后，集中修订 Task6/9 两处。
