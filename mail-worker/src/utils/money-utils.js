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
