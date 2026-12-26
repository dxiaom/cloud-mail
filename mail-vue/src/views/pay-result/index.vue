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
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { useRoute } from 'vue-router';
import { getOrderStatus } from '@/request/quota.js';
import { useQuotaStore } from '@/store/quota.js';

const route = useRoute();
const quotaStore = useQuotaStore();
const icon = ref('info');
const title = ref('支付确认中…');
const sub = ref('');
let timer = null;
let count = 0;

async function poll(orderNo) {
  count++;
  try {
    const r = await getOrderStatus(orderNo);
    if (r.status === 1) {
      icon.value = 'success';
      title.value = '支付成功';
      sub.value = `配额 +${r.emailCount} 已到账`;
      quotaStore.myQuota = r.quota;
      if (timer) clearInterval(timer);
      return;
    }
    if (r.status === 2 || r.status === 4) {
      icon.value = 'error';
      title.value = '订单已关闭/异常';
      if (timer) clearInterval(timer);
      return;
    }
  } catch (e) { /* ignore, keep polling */ }
  if (count >= 15) {
    icon.value = 'warning';
    title.value = '支付确认中';
    sub.value = '请在「我的邮箱配额」查看订单记录';
    if (timer) clearInterval(timer);
  }
}

onMounted(() => {
  const orderNo = route.query.orderNo;
  if (!orderNo) {
    icon.value = 'warning';
    title.value = '缺少订单号';
    return;
  }
  poll(orderNo);
  timer = setInterval(() => poll(orderNo), 2000);
});

onBeforeUnmount(() => {
  if (timer) { clearInterval(timer); timer = null; }
});
</script>
<style scoped>
.result-page {
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
