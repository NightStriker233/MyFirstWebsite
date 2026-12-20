// 座位分配逻辑回归测试（运行：node --test seat-allocation.test.cjs）
// 覆盖：默认布局、导入解析、小组横移、整行后移、人调换+同性重算、保存数据往返、URL key 提取
'use strict';
const fs = require('fs');

/* ---------------- DOM mock ---------------- */
function makeEl(tag) {
  const cls = { values: new Set(), toggle: function (n, f) { if (f === undefined) f = !this.values.has(n); if (f) this.values.add(n); else this.values.delete(n); }, add: function (n) { this.values.add(n); }, remove: function (n) { this.values.delete(n); } };
  const el = { tag, children: [], className: '', textContent: '', dataset: {}, style: {}, value: '', disabled: false, addEventListener: () => {}, appendChild(c) { this.children.push(c); }, querySelectorAll: () => [], classList: cls, focus: () => {}, select: () => {}, click: () => {}, removeChild: () => {} };
  let ih = '';
  Object.defineProperty(el, 'innerHTML', { get: () => ih, set: (v) => { ih = v; if (v === '') el.children.length = 0; } });
  return el;
}
const store = {}; const els = {}; const alerts = [];
const ids = ['rowInput','colInput','genGridBtn','resetLayoutBtn','seatGrid','seatStatus','nameInput','nameCount','startBtn','skipBtn','clearBtn','copyTextBtn','copyExcelBtn','downloadCsvBtn','importText','importBtn','importFile','shiftLeftBtn','shiftRightBtn','shiftForwardBtn','shiftBackBtn'];
ids.forEach(id => { els[id] = makeEl('div'); });
els.seatGrid.style = { setProperty: () => {} };
els.startBtn.textContent = 'S'; els.skipBtn.textContent = 'K'; els.clearBtn.textContent = 'C';
els.copyTextBtn.textContent = 'T'; els.copyExcelBtn.textContent = 'E'; els.downloadCsvBtn.textContent = 'D';
global.alert = (m) => alerts.push(m);
global.document = { getElementById: (id) => els[id], createElement: (t) => makeEl(t), querySelectorAll: () => [], addEventListener: () => {}, execCommand: () => true, body: makeEl('body') };
global.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async () => {} } }, configurable: true });
const NativeURL = global.URL;
global.URL = class extends NativeURL {};
global.URL.createObjectURL = () => 'blob:m';
global.URL.revokeObjectURL = () => {};
global.window = { location: { search: '', pathname: '/SeatAllocation.html', origin: 'https://nightstriker.top' } };

/* ---------------- 加载生产代码 + 注册测试 ---------------- */
const code = fs.readFileSync(__dirname + '/seat-allocation.js', 'utf8');
const NL = String.fromCharCode(10);

const testBody = `
const { test } = require('node:test');
const assert = require('node:assert');

test('默认布局 6 行 x 8 座', () => {
  init();
  assert.strictEqual(state.rows, 6);
  assert.strictEqual(state.seatCols, 8);
  assert.strictEqual(state.grid.flat().filter(t => t === 'seat').length, 48);
});

test('导入文本：行列重建/空位/性别', () => {
  els.importText.value = ['\u5F20\u4E09\uFF08\u7537\uFF09 \u674E\u56DB\uFF08\u5973\uFF09 | \u738B\u4E94 \u7A7A', '\u5B59\u4E03 \u5468\u516B | \u5434\u4E5D \u90D1\u5341'].join(NL);
  importSeatText(els.importText.value);
  assert.strictEqual(state.rows, 2);
  assert.strictEqual(state.seatCols, 4);
  assert.strictEqual(state.assigned.size, 7);
  assert.strictEqual(state.grid.flat().filter(t => t === 'empty').length, 0);
  assert.strictEqual(state.genderMap['\u5F20\u4E09'], '\u7537');
});

test('导入兼容：BOM / 说明行 / 全角竖线 / CSV / 行不一致报错', () => {
  // BOM + 说明行 + 全角竖线
  els.importText.value = '\uFEFF' + ['甲 乙｜丙 丁', '戊 己 庚 辛', '（* 标注 = 同性同桌）'].join(NL);
  importSeatText(els.importText.value);
  assert.strictEqual(state.rows, 2);
  assert.strictEqual(state.seatCols, 4);
  assert.strictEqual(state.assigned.size, 8);
  // CSV（逗号分隔，过道空，两行名字数一致）
  els.importText.value = ['甲,乙,,丙,丁', '戊,己,,庚,辛'].join(NL);
  importSeatText(els.importText.value);
  assert.strictEqual(state.assigned.size, 8);
  // 行不一致应报友好错误（含行号）
  els.importText.value = ['甲 乙 丙', '丁 戊'].join(NL);
  assert.throws(() => importSeatText(els.importText.value), /第 2 行/);
});

test('向左横移：小组循环左移', () => {
  const before = new Map(state.assigned);
  shiftGroupsLeft();
  const after = new Map(state.assigned);
  assert.strictEqual(after.size, before.size);
  assert.deepStrictEqual([...before.values()].sort(), [...after.values()].sort());
  const g1old = [before.get('0,0'), before.get('0,1')].sort().join('|');
  const g2new = [after.get('0,3'), after.get('0,4')].sort().join('|');
  assert.strictEqual(g1old, g2new);
});

test('向右横移：小组循环右移', () => {
  els.importText.value = ['甲 乙｜丙 丁', '戊 己 庚 辛'].join(NL);
  importSeatText(els.importText.value);
  const before = new Map(state.assigned);
  shiftGroupsRight();
  const after = new Map(state.assigned);
  assert.strictEqual(after.size, before.size);
  assert.deepStrictEqual([...before.values()].sort(), [...after.values()].sort());
  // 右移：原组1(c0,c1) 内容应移到组2(c3,c4)
  const g1old = [before.get('0,0'), before.get('0,1')].sort().join('|');
  const g2new = [after.get('0,3'), after.get('0,4')].sort().join('|');
  assert.strictEqual(g1old, g2new);
});

test('向前移：整行循环前移', () => {
  els.importText.value = ['甲 乙｜丙 丁', '戊 己 庚 辛'].join(NL);
  importSeatText(els.importText.value);
  const before = new Map(state.assigned);
  shiftRowsForward();
  // 新行0 = 原行1
  const row1old = [...before.entries()].filter(([k]) => k.startsWith('1,')).map(([k, v]) => v).sort().join('|');
  const row0new = [...state.assigned.entries()].filter(([k]) => k.startsWith('0,')).map(([k, v]) => v).sort().join('|');
  assert.strictEqual(row1old, row0new);
});

test('向后移：整行循环后移', () => {
  const beforeRowsBack = new Map(state.assigned);
  shiftRowsBack();
  const expectedRow0 = [...beforeRowsBack.entries()].filter(([k]) => k.startsWith('1,')).map(([k, v]) => v).sort().join('|');
  const actualRow0 = [...state.assigned.entries()].filter(([k]) => k.startsWith('0,')).map(([k, v]) => v).sort().join('|');
  assert.strictEqual(expectedRow0, actualRow0);
});

test('轮换后同性标注重算', () => {
  els.nameInput.value = ['甲（男）','乙（男）','丙（女）','丁（女）','戊（男）','己（男）'].join(' ');
  startAssign();
  skipAnim();
  // 4男2女 → 1 组男男（2 个 same 标记）
  assert.strictEqual(state.sameSexKeys.size, 2);
  const before = new Set(state.sameSexKeys);
  shiftGroupsLeft();
  // 轮换后标注应重算：与 recomputeSameSex 一致，且坐标已随组移动
  const expected = recomputeSameSex();
  assert.deepStrictEqual([...state.sameSexKeys].sort(), [...expected].sort());
  assert.notDeepStrictEqual([...state.sameSexKeys].sort(), [...before].sort());
  // 渲染格子有 same 标注
  const sameCells = els.seatGrid.children.filter(c => c.className.indexOf('same') !== -1).length;
  assert.strictEqual(sameCells, 2);
});

test('人调换：点选交换 + 同性重算', () => {
  els.nameInput.value = ['\u7532\uFF08\u7537\uFF09','\u4E59\uFF08\u7537\uFF09','\u4E19\uFF08\u5973\uFF09','\u4E01\uFF08\u5973\uFF09','\u620A\uFF08\u7537\uFF09','\u5DF1\uFF08\u5973\uFF09'].join(' ');
  startAssign();
  skipAnim();
  const beforeSwap = new Map(state.assigned);
  onCellClick(0, 0);
  assert.ok(state.selectedCell);
  const first = beforeSwap.get('0,0');
  const second = beforeSwap.get('0,1');
  onCellClick(0, 1);
  assert.strictEqual(state.assigned.get('0,0'), second);
  assert.strictEqual(state.assigned.get('0,1'), first);
  assert.strictEqual(state.selectedCell, null);
  assert.ok(state.sameSexKeys instanceof Set);
});

test('空位不会让同桌分组跨过过道', () => {
  els.nameInput.value = 'a b c d e f';
  importSeatText('甲 乙 丙 丁 戊 己');
  // 1 行 6 座：seat seat gap seat seat gap seat seat
  state.grid[0][3] = 'empty';
  const groups = collectSeatGroups();
  assert.deepStrictEqual(groups, [
    [[0, 0], [0, 1]],
    [[0, 4]],
    [[0, 6], [0, 7]]
  ]);
});

test('有空位形成单人桌时，所有学生仍能入座', () => {
  importSeatText(['甲 乙 丙 丁', '戊 己 庚 辛'].join(NL));
  state.grid[0][1] = 'empty';
  state.grid[0][4] = 'empty';
  state.grid[1][4] = 'empty';
  // 剩余 5 个座位：单人桌 + 单人桌 + 双人桌 + 单人桌
  els.nameInput.value = '甲（男） 乙（女） 丙（男） 丁（女） 戊（男）';
  startAssign();
  skipAnim();
  assert.strictEqual(seatSlotCount(), 5);
  assert.strictEqual(state.assigned.size, 5);
  assert.deepStrictEqual([...state.assigned.values()].sort(), ['丁', '丙', '乙', '戊', '甲'].sort());
});

test('各排座位布局不一致时拒绝整行移动，不丢失也不重复学生', () => {
  importSeatText(['甲 乙 丙 丁', '戊 己 庚 辛'].join(NL));
  state.grid[0][0] = 'empty';
  els.nameInput.value = '一 二 三 四 五 六 七';
  startAssign();
  skipAnim();
  const before = new Map(state.assigned);
  assert.strictEqual(hasUniformSeatLayout(), false);
  alerts.length = 0;
  shiftRowsForward();
  assert.strictEqual(alerts.length, 1);
  assert.match(alerts[0], /布局不一致/);
  assert.deepStrictEqual([...state.assigned.entries()], [...before.entries()]);
  shiftRowsBack();
  assert.strictEqual(alerts.length, 2);
  assert.deepStrictEqual([...state.assigned.entries()], [...before.entries()]);
});

test('单双人桌混排时左右横移保留全部学生，反向移动可复原', () => {
  importSeatText('甲 乙 丙 丁 戊 己');
  state.grid[0][7] = 'empty';
  els.nameInput.value = '一 二 三 四 五';
  startAssign();
  skipAnim();
  const before = new Map(state.assigned);
  assert.strictEqual(seatSlotCount(), 5);
  shiftGroupsLeft();
  assert.strictEqual(state.assigned.size, 5);
  assert.deepStrictEqual([...state.assigned.values()].sort(), [...before.values()].sort());
  for (const key of state.assigned.keys()) {
    const [r, c] = key.split(',').map(Number);
    assert.strictEqual(state.grid[r][c], 'seat');
  }
  shiftGroupsRight();
  assert.deepStrictEqual([...state.assigned.entries()].sort(), [...before.entries()].sort());
});

test('配对组顺序和组内顺序会真正洗牌', () => {
  const originalRandom = Math.random;
  try {
    Math.random = () => 0;
    els.nameInput.value = '甲（男） 乙（男） 丙（男） 丁（女） 戊（女） 己（女）';
    state.names = parseNames();
    const groups = buildStudentGroups();
    assert.deepStrictEqual(groups.map(g => g.seats), [['己', '丙'], ['戊', '乙'], ['丁', '甲']]);
  } finally {
    Math.random = originalRandom;
  }
});

test('姓名通过 textContent 写入，不把 HTML 当作标记解析', () => {
  els.nameInput.value = '<b>x</b>（男） 普通同学（女）';
  startAssign();
  skipAnim();
  assert.ok([...state.assigned.values()].includes('<b>x</b>'));
  assert.ok(els.seatGrid.children.every(c => c.innerHTML.indexOf('<b>') === -1));
  assert.ok(els.seatGrid.children.some(c => c.textContent === '<b>x</b>'));
});
`;
eval(code + testBody);
