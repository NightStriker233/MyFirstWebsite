'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadCore() {
  const code = fs.readFileSync(path.join(__dirname, '..', 'tools-core.js'), 'utf8');
  const context = { console };
  vm.runInNewContext(code, context, { filename: 'tools-core.js' });
  return context.ToolCore;
}

test('random: zero is a valid boundary and invalid options return clear errors', () => {
  const { generateRandomNumbers: gen } = loadCore();
  assert.deepEqual(Array.from(gen({ min: 0, max: 0, count: 1, decimals: 0 }).values), [0]);
  assert.equal(gen({ min: 5, max: 1, count: 1, decimals: 0 }).error, '最小值不能大于最大值');
  assert.equal(gen({ min: 1, max: 2, count: 0, decimals: 0 }).error, '生成个数需为 1~10000 的整数');
  assert.equal(gen({ min: 1, max: 2, count: 10001, decimals: 0 }).error, '生成个数需为 1~10000 的整数');
  assert.equal(gen({ min: 1, max: 2, count: 1, decimals: 11 }).error, '小数位数需为 0~10 的整数');
  assert.equal(gen({ min: '', max: 2, count: 1, decimals: 0 }).error, '请输入有效的最小值和最大值');
});

test('random: unique mode always returns exactly count distinct values, even for the whole range', () => {
  const { generateRandomNumbers: gen } = loadCore();
  const res = gen({ min: 1, max: 2000, count: 2000, decimals: 0, unique: true, sort: true });
  assert.equal(res.error, undefined);
  assert.equal(res.values.length, 2000);
  assert.equal(new Set(res.values).size, 2000);
  assert.equal(res.values[0], 1);
  assert.equal(res.values[1999], 2000);
  assert.equal(gen({ min: 1, max: 3, count: 4, decimals: 0, unique: true }).error, '去重时生成数量超过可能值总数');
});

test('random: decimal values are on-grid and never exceed min/max', () => {
  const { generateRandomNumbers: gen } = loadCore();
  // 旧算法会对 0.05~0.15、1 位小数生成 0.1 / 0.2，其中 0.2 超出范围。
  const boundary = gen({ min: 0.05, max: 0.15, count: 1, decimals: 1 });
  assert.deepEqual(Array.from(boundary.values), [0.1]);
  const res = gen({ min: 0.1, max: 0.3, count: 500, decimals: 1 });
  assert.ok(res.values.every((v) => v >= 0.1 && v <= 0.3));
  assert.ok(res.values.every((v) => ['0.1', '0.2', '0.3'].includes(String(v))));
  assert.equal(gen({ min: 0.21, max: 0.29, count: 1, decimals: 1 }).error, '该范围内没有符合小数位数的数值');
});

test('random: sort and non-unique modes behave as expected', () => {
  const { generateRandomNumbers: gen } = loadCore();
  const sorted = gen({ min: 10, max: 20, count: 50, decimals: 0, sort: true });
  assert.equal(sorted.values.length, 50);
  assert.ok(sorted.values.every((v, i, a) => i === 0 || a[i - 1] <= v));
  const notUnique = gen({ min: 7, max: 7, count: 10, decimals: 0 });
  assert.deepEqual(Array.from(notUnique.values), new Array(10).fill(7));
});

test('markdown table cells escape pipes, backslashes and newlines', () => {
  const { escapeMarkdownTableCell: esc } = loadCore();
  assert.equal(esc('a|b'), 'a\\|b');
  assert.equal(esc('a\\b'), 'a\\\\b');
  assert.equal(esc('line1\nline2'), 'line1<br>line2');
  assert.equal(esc('line1\r\nline2'), 'line1<br>line2');
  assert.equal(esc(null), '');
});
