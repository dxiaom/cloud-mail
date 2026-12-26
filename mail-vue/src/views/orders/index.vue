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
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="90" />
          <el-table-column :label="$t('amount')" width="100"><template #default="{row}">￥{{ (row.amount/100).toFixed(2) }}</template></el-table-column>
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
const list = ref([]);
const total = ref(0);
const query = reactive({ status: '', keyword: '', num: 1, size: 10 });
function statusText(s) { return s===1?'已支付':s===0?'待支付':s===2?'已关闭':s===3?'已退款':'异常'; }
async function load(page) {
  if (page) query.num = page;
  const r = await listOrders(query);
  list.value = r.list;
  total.value = r.total;
}
async function doMarkPaid(row) {
  await ElMessageBox.confirm('确认将该订单标记为已支付并加配额?', '提示', { type: 'warning' });
  await markPaid(row.orderId);
  await load();
}
async function doSync(row) {
  await syncStatus(row.orderId);
  await load();
}
onMounted(() => load(1));
</script>
<style scoped lang="scss">
.order-page { height: 100%; min-height: 0; overflow: hidden; }
.box { padding: 32px 40px; @media (max-width: 767px) { padding: 20px 16px; } }
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; flex-wrap: wrap; gap: 10px; }
.title { font-size: 18px; font-weight: bold; }
.filters { display: flex; gap: 10px; flex-wrap: wrap; }
.pager { margin-top: 16px; justify-content: flex-end; }
</style>
