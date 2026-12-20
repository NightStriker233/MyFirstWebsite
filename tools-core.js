// 工具箱里的纯函数：不依赖 DOM，浏览器和 Node 测试都可以使用。
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.ToolCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 在 [min, max] 内按 decimals 精度生成随机数。
  // 小数位通过整数刻度计算，避免浮点边界产生超出范围的数值；
  // 去重模式不设尝试次数上限，只要 count <= 可能值总数就一定能生成足够的数。
  function generateRandomNumbers(options) {
    const opts = options || {};
    const toNumber = (value) => (typeof value === 'string' && value.trim() === '') ? NaN : Number(value);
    const min = toNumber(opts.min);
    const max = toNumber(opts.max);
    const count = toNumber(opts.count);
    const decimals = toNumber(opts.decimals);
    const unique = !!opts.unique;
    const sort = !!opts.sort;

    if (!Number.isFinite(min) || !Number.isFinite(max)) return { error: '请输入有效的最小值和最大值' };
    if (!Number.isInteger(count) || count < 1 || count > 10000) return { error: '生成个数需为 1~10000 的整数' };
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 10) return { error: '小数位数需为 0~10 的整数' };
    if (min > max) return { error: '最小值不能大于最大值' };

    const factor = Math.pow(10, decimals);
    const low = Math.ceil(min * factor - 1e-9);
    const high = Math.floor(max * factor + 1e-9);
    if (low > high) return { error: '该范围内没有符合小数位数的数值' };
    if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high)) return { error: '数值范围过大，无法精确计算' };
    const range = high - low + 1;
    if (!Number.isSafeInteger(range)) return { error: '数值范围过大，无法精确计算' };
    if (unique && count > range) return { error: '去重时生成数量超过可能值总数' };

    const used = unique ? new Set() : null;
    const values = [];
    while (values.length < count) {
      const idx = low + Math.floor(Math.random() * range);
      if (used) {
        if (used.has(idx)) continue;
        used.add(idx);
      }
      values.push(Number((idx / factor).toFixed(decimals)));
    }
    if (sort) values.sort((a, b) => a - b);
    return { values: values };
  }

  // 用户输入里的 | 和换行会破坏 Markdown 表格，需要转义。
  function escapeMarkdownTableCell(value) {
    return String(value == null ? '' : value)
      .replace(/\\/g, '\\\\')
      .replace(/\|/g, '\\|')
      .replace(/\r\n|\r|\n/g, '<br>');
  }

  return { generateRandomNumbers: generateRandomNumbers, escapeMarkdownTableCell: escapeMarkdownTableCell };
});
