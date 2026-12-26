import http from '@/axios/index.js'
export function getMyQuota() { return http.get('/quota/my'); }
export function listPackages() { return http.get('/quota/packages'); }
export function listMyOrders(num = 1, size = 10) { return http.get('/quota/orders', { params: { num, size } }); }
export function createOrder(packageId, payType) { return http.post('/quota/order/create', { packageId, payType }); }
export function getOrderStatus(orderNo) { return http.get('/quota/order/status', { params: { orderNo } }); }
