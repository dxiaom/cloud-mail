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
          <el-table-column prop="emailCount" :label="$t('quotaCount')" width="110" />
          <el-table-column :label="$t('price')" width="110"><template #default="{row}">￥{{ (row.price/100).toFixed(2) }}</template></el-table-column>
          <el-table-column prop="sort" :label="$t('sort')" width="80" />
          <el-table-column :label="$t('status')" width="100"><template #default="{row}"><el-tag :type="row.status===0?'success':'info'">{{ row.status===0?'上架':'下架' }}</el-tag></template></el-table-column>
          <el-table-column :label="$t('action')" width="170"><template #default="{row}"><el-button link type="primary" @click="openEdit(row)">{{$t('edit')}}</el-button><el-button link type="danger" @click="remove(row)">{{$t('delete')}}</el-button></template></el-table-column>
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
      <template #footer><el-button @click="show=false">{{$t('cancel')}}</el-button><el-button type="primary" :loading="saving" @click="save">{{$t('save')}}</el-button></template>
    </el-dialog>
  </div>
</template>
<script setup>
import { ref, reactive, onMounted } from 'vue';
import { listPackagesAdmin, addPackage, setPackage, deletePackage } from '@/request/quota-admin.js';
const list = ref([]);
const show = ref(false);
const saving = ref(false);
const form = reactive({ packageId: null, name: '', emailCount: 5, priceYuan: 0, originalYuan: 0, sort: 0, status: 0, description: '' });
async function load() { list.value = await listPackagesAdmin(); }
function openEdit(row) {
  if (row) {
    Object.assign(form, { packageId: row.packageId, name: row.name, emailCount: row.emailCount, priceYuan: row.price/100, originalYuan: row.originalPrice/100, sort: row.sort, status: row.status, description: row.description });
  } else {
    Object.assign(form, { packageId: null, name: '', emailCount: 5, priceYuan: 0, originalYuan: 0, sort: 0, status: 0, description: '' });
  }
  show.value = true;
}
async function save() {
  saving.value = true;
  try {
    const payload = { name: form.name, emailCount: form.emailCount, price: Math.round(form.priceYuan*100), originalPrice: Math.round(form.originalYuan*100), sort: form.sort, status: form.status, description: form.description };
    if (form.packageId) await setPackage({ packageId: form.packageId, ...payload });
    else await addPackage(payload);
    show.value = false;
    await load();
  } finally {
    saving.value = false;
  }
}
async function remove(row) {
  await ElMessageBox.confirm('确认删除该套餐?', '提示', { type: 'warning' });
  await deletePackage(row.packageId);
  await load();
}
onMounted(load);
</script>
<style scoped lang="scss">
.pkg-page { height: 100%; min-height: 0; overflow: hidden; }
.box { padding: 32px 40px; @media (max-width: 767px) { padding: 20px 16px; } }
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px; }
.title { font-size: 18px; font-weight: bold; }
</style>
