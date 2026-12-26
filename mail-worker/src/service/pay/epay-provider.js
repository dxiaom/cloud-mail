import md5 from '../../utils/md5.js';
import moneyUtils from '../../utils/money-utils.js';
import BizError from '../../error/biz-error';

// 易支付签名（对齐文档第 3 节）：
// 剔除 sign/sign_type/空值 -> 按 key ASCII 升序 -> k=v 以 & 连接（不 URL 编码）-> 末尾直拼商户 key -> MD5 小写
export function buildSign(params, key) {
	const keys = Object.keys(params)
		.filter(k => k !== 'sign' && k !== 'sign_type' && params[k] !== '' && params[k] != null)
		.sort();
	const str = keys.map(k => `${k}=${params[k]}`).join('&');
	return md5(str + key);
}

// 统一下单：调用网关 /mapi.php，返回 { payUrl, qrcode, tradeNo }
export async function createPayment(order, payConfig, ctx) {
	const params = {
		pid: payConfig.pid,
		type: order.payType,
		out_trade_no: order.orderNo,
		name: order.name,
		money: moneyUtils.fenToYuan(order.amountFen),
		notify_url: ctx.notifyUrl,
		return_url: ctx.returnUrl,
		sign_type: 'MD5'
	};
	if (payConfig.siteName) {
		params.sitename = payConfig.siteName;
	}
	params.sign = buildSign(params, payConfig.key);

	const body = Object.keys(params)
		.map(k => `${encodeURIComponent(k)}=${encodeURIComponent(params[k])}`)
		.join('&');
	const base = payConfig.gateway.replace(/\/$/, '');
	const resp = await fetch(`${base}/mapi.php`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
		body
	});
	const data = await resp.json().catch(() => ({}));
	if (Number(data.code) !== 1 || !data.payurl) {
		throw new BizError(data.msg || 'payment create failed');
	}
	return { payUrl: data.payurl, qrcode: data.qrcode || '', tradeNo: data.trade_no || '' };
}

// 异步/同步通知验签，与下单签名规则一致（大小写不敏感比较）
export function verifyNotify(params, key) {
	if (!params || !params.sign) return false;
	const provided = String(params.sign).toLowerCase();
	const computed = buildSign(params, key);
	return provided === computed;
}

// 主动查单：/api.php?act=order，code=1 且 status=1 视为已支付
export async function queryOrder(orderNo, payConfig) {
	const base = payConfig.gateway.replace(/\/$/, '');
	const url = `${base}/api.php?act=order&pid=${encodeURIComponent(payConfig.pid)}&key=${encodeURIComponent(payConfig.key)}&out_trade_no=${encodeURIComponent(orderNo)}`;
	const resp = await fetch(url);
	const data = await resp.json().catch(() => ({}));
	const paid = Number(data.code) === 1 && Number(data.status) === 1;
	return { paid, tradeNo: data.trade_no || '' };
}

const epayProvider = { buildSign, createPayment, verifyNotify, queryOrder };
export default epayProvider;
