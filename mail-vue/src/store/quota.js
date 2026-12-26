import { defineStore } from 'pinia';
import { getMyQuota } from '@/request/quota.js';

export const useQuotaStore = defineStore('quota', {
	state: () => ({ myQuota: { quotaTotal: 0, quotaUsed: 0, remaining: 0, activeEmailCount: 0 } }),
	getters: { canCreate: (s) => s.myQuota.remaining > 0 },
	actions: {
		async load() {
			this.myQuota = await getMyQuota();
			return this.myQuota;
		}
	}
});
