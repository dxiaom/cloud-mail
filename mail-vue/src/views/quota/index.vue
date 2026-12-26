<template>
  <div class="quota-page">
    <el-scrollbar height="100%">
      <div class="box">
        <div class="title">{{ $t('myQuota') }}</div>
        <el-row :gutter="16" class="stats">
          <el-col :xs="12" :sm="12" :md="6"><el-card><div class="label">{{ $t('quotaTotal') }}</div><div class="num">{{ q.quotaTotal }}</div></el-card></el-col>
          <el-col :xs="12" :sm="12" :md="6"><el-card><div class="label">{{ $t('quotaUsed') }}</div><div class="num">{{ q.quotaUsed }}</div></el-card></el-col>
          <el-col :xs="12" :sm="12" :md="6"><el-card><div class="label">{{ $t('quotaRemaining') }}</div><div class="num remain">{{ q.remaining }}</div></el-card></el-col>
          <el-col :xs="12" :sm="12" :md="6"><el-card><div class="label">{{ $t('activeEmailCount') }}</div><div class="num">{{ q.activeEmailCount }}</div></el-card></el-col>
        </el-row>

        <div class="title">{{ $t('buyQuota') }}</div>
        <el-radio-group v-model="payType" class="paytype">
          <el-radio-button label="alipay">{{ $t('payAlipay') }}</el-radio-button>
          <el-radio-button label="wxpay">{{ $t('payWxpay') }}</el-radio-button>
        </el-radio-group>
        <el-empty v-if="packages.length === 0" :description="$t('noQuotaPackage')" />
        <el-row :gutter="16">
          <el-col :xs="24" :sm="12" :md="6" v-for="p in packages" :key="p.packageId">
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
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="110" />
          <el-table-column :label="$t('amount')" width="110"><template #default="{row}">￥{{ (row.amount/100).toFixed(2) }}</template></el-table-column>
          <el-table-column :label="$t('status')" width="110"><template #default="{row}"><el-tag :type="tagType(row.status)">{{ statusText(row.status) }}</el-tag></template></el-table-column>
          <el-table-column prop="createTime" :label="$t('createTime')" width="180" />
        </el-table>
      </div>
    </el-scrollbar>
  </div>
</template>
<script setup>
import { reactive, ref, onMounted } from 'vue';
import { useI18n } from 'vue-i18n';
import { useQuotaStore } from '@/store/quota.js';
import { listPackages, listMyOrders, createOrder, getMyQuota } from '@/request/quota.js';

const { t } = useI18n();
const quotaStore = useQuotaStore();
const q = reactive({ quotaTotal: 0, quotaUsed: 0, remaining: 0, activeEmailCount: 0 });
const packages = ref([]);
const orders = ref([]);
const payType = ref('alipay');
const buying = ref(0);

function statusText(s) {
  return t(['orderStatusPending','orderStatusPaid','orderStatusClosed','orderStatusRefund','orderStatusError'][s] || 'orderStatusError');
}
function tagType(s) {
  return s === 1 ? 'success' : (s === 0 ? 'warning' : (s === 4 ? 'danger' : 'info'));
}
async function loadAll() {
  const m = await getMyQuota();
  Object.assign(q, m);
  quotaStore.myQuota = m;
  packages.value = await listPackages();
  const r = await listMyOrders(1, 20);
  orders.value = r.list || [];
}
async function buy(p) {
  buying.value = p.packageId;
  try {
    const { payUrl } = await createOrder(p.packageId, payType.value);
    window.location.href = payUrl;
  } finally {
    buying.value = 0;
  }
}
onMounted(loadAll);
</script>
<style scoped lang="scss">
.quota-page {
  height: 100%;
  min-height: 0;
  overflow: hidden;
}
.box {
  padding: 32px 40px;
  @media (max-width: 767px) { padding: 20px 16px; }
}
.title {
  font-size: 18px;
  font-weight: bold;
  margin: 8px 0 16px;
}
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
