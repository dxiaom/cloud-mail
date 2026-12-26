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
