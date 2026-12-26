import http from '@/axios/index.js';
export function listPackagesAdmin() { return http.get('/quota-package/list'); }
export function addPackage(data) { return http.post('/quota-package/add', data); }
export function setPackage(data) { return http.put('/quota-package/set', data); }
export function deletePackage(packageId) { return http.delete('/quota-package/delete', { params: { packageId } }); }
export function listOrders(params) { return http.get('/order/list', { params }); }
export function markPaid(orderId) { return http.put('/order/markPaid', { orderId }); }
export function syncStatus(orderId) { return http.put('/order/syncStatus', { orderId }); }
