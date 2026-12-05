'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const modes = require('../sudoku-modes.js');
const SudokuStorage = require('../sudoku-storage.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const source = read('sudoku.js');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const dataContext = { window: {} };
vm.runInNewContext(read('sudoku-data.js') + read('sudoku-mode-data.js'), dataContext);
const data = dataContext.window.SUDOKU_MODE_DATA;
const answers = Object.fromEntries([...read('api/sudoku-mode-answers.php').matchAll(/(\d+) => '(\d+)'/g)].map(m => [+m[1], m[2]]));

function validSolution(solution, size) {
  const { rows, cols } = modes.config(size);
  const check = group => assert.deepEqual([...group].sort(), Array.from({ length: size }, (_, i) => i + 1).sort());
  assert.equal(solution.length, size * size);
  for (let row = 0; row < size; row++) check(solution.slice(row * size, (row + 1) * size));
  for (let col = 0; col < size; col++) check(Array.from({ length: size }, (_, row) => solution[row * size + col]));
  for (let row = 0; row < size; row += rows) for (let col = 0; col < size; col += cols) {
    const group = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) group.push(solution[(row + r) * size + col + c]);
    check(group);
  }
}

test('两个新模式各 100 道题均为唯一解，线索匹配合法的服务端权威答案', () => {
  for (const size of [4, 6]) {
    assert.equal(data[size].length, 100);
    assert.equal(new Set(data[size].map(item => item.c)).size, 100);
    data[size].forEach((item, i) => {
      const cells = Array.from(item.c, Number), answer = Array.from(answers[modes.config(size).offset + i + 1], Number);
      validSolution(answer, size);
      assert.ok(cells.includes(0));
      assert.ok(cells.every((digit, cell) => !digit || digit === answer[cell]));
      assert.equal(modes.countSolutions(cells, size), 1, size + '×' + size + ' 第 ' + (i + 1) + ' 关');
    });
  }
});

test('快速题生成器适配三种宫布局，非法或冲突棋盘没有解', () => {
  for (const size of [4, 6, 9]) {
    const puzzle = modes.generate(size, Math.floor(size * size * .6));
    validSolution(puzzle.solution, size);
    assert.equal(modes.countSolutions(puzzle.cells, size), 1);
    assert.equal(modes.countSolutions(Array(size * size).fill(1), size), 0);
    assert.equal(modes.countSolutions(Array(9).fill(0), size), 0);
  }
});

test('模式编号边界不相交，经典存档键保持不变，新模式与账号分别隔离', () => {
  const raw = new Map(), store = SudokuStorage.create({ getItem: k => raw.get(k), setItem: (k, v) => raw.set(k, v), removeItem: k => raw.delete(k) });
  assert.equal(store.userKey(12, 9), 'quiet-sudoku-user-12');
  for (const size of [4, 6, 9]) {
    const { offset } = modes.config(size);
    for (const level of [1, 100]) assert.deepEqual(modes.decode(offset + level), { size, level });
    store.write({ size }, store.userKey(12, size));
  }
  for (const id of [-1, 0, 301, 1000, 1.1]) assert.equal(modes.decode(id), null);
  for (const size of [4, 6, 9]) assert.equal(store.activate(12, size).data.size, size);
  assert.deepEqual(store.activate(13, 4).data, {});
});

function modeRuntime(user = null, raw = new Map()) {
  const element = () => ({ style: {}, classList: { remove() {} } });
  const local = { getItem: k => raw.get(k) || null, setItem: (k, v) => raw.set(k, v), removeItem: k => raw.delete(k) };
  const ctx = vm.createContext({
    MODES: modes, modeSize: 9, modeEpoch: 0, SIZE: 9, BH: 3, BW: 3, CELLS: 81, N: 100,
    DATA: dataContext.window.SUDOKU_DATA, guestModes: new Map(), currentUser: user,
    window: { ...dataContext.window, localStorage: local, SudokuStorage }, localStorage: local,
    document: { body: { classList: { remove() {} } } }, $: element,
    navigator: { onLine: true }, pushSavedBoard: async () => {},
    pushTimer: null, progressSyncGeneration: 0, shareCtx: null,
    clearInterval() {}, clearTimeout() {}, resetGameAttempt() {}, render() {}, updateTimer() {}, loadLeaderboard() {}, queuePush() {}
  });
  vm.runInContext(section('  let localStorageRef = null;', '  // 服务端尝试'), ctx);
  vm.runInContext(section('  function persist()', '  function startTimer()'), ctx);
  const run = code => vm.runInContext(code, ctx);
  const state = () => JSON.parse(run('JSON.stringify({ modeSize, level, unlocked, completed: [...completed], board, notes: notes.map(s => [...s]), saveKey })'));
  run(user ? 'activateUserStorage(currentUser);' : 'loadLevel(1);');
  return { ctx, raw, run, state };
}

test('游客来回切换尺寸，棋盘和笔记分别恢复，刷新不保留试玩', () => {
  const rt = modeRuntime();
  const original = rt.state().board;
  rt.run('switchMode(4, false); board[0] = 3; notes[1].add(2); unlocked = 2; completed.add(1);');
  assert.equal(rt.state().board.length, 16);
  rt.run('switchMode(6, false); board[0] = 5;');
  assert.equal(rt.state().board.length, 36);
  assert.equal(rt.state().unlocked, 1);
  rt.run('switchMode(4, false);');
  assert.equal(rt.state().board[0], 3);
  assert.deepEqual(rt.state().notes[1], [2]);
  assert.deepEqual(rt.state().completed, [1]);
  rt.run('switchMode(9, false);');
  assert.deepEqual(rt.state().board, original);
  assert.equal(rt.raw.size, 0);
  const refreshed = modeRuntime(null, rt.raw);
  refreshed.run('switchMode(4, false);');
  assert.deepEqual(refreshed.state().completed, []);
});

test('账号三个尺寸分别存档并在新页面恢复，经典旧键和进度原样保留', () => {
  const raw = new Map([['quiet-sudoku-user-12', JSON.stringify({ level: 17, unlocked: 17, completed: [1, 2] })]]);
  const rt = modeRuntime({ id: 12 }, raw);
  assert.equal(rt.state().level, 17);
  rt.run('switchMode(4, false); board[0] = 2; notes[1].add(4); saveGame(); switchMode(6, false); board[0] = 6; saveGame();');
  const refreshed = modeRuntime({ id: 12 }, raw);
  assert.equal(refreshed.state().level, 17);
  refreshed.run('switchMode(4, false);');
  assert.equal(refreshed.state().board[0], 2);
  assert.deepEqual(refreshed.state().notes[1], [4]);
  refreshed.run('switchMode(6, false);');
  assert.equal(refreshed.state().board[0], 6);
});

test('6×6 宫是两行三列，冲突、智能笔记与越界数字输入使用正确尺寸', () => {
  const ctx = vm.createContext({
    SIZE: 6, BH: 2, BW: 3, CELLS: 36, board: Array(36).fill(0), notes: Array.from({ length: 36 }, () => new Set([2, 5])),
    autoNotes: true, selected: 0, given: Array(36).fill(false), dailyReview: false, history: [], redoStack: [],
    playStart: 1, currentUser: null, noteMode: false, errorCount: 0, challenge: false,
    checkComplete: () => false, sfx() {}, say() {}, saveGame() {}, render() {}
  });
  vm.runInContext(section('  function duplicate(', '  function checkComplete()'), ctx);
  vm.runInContext(section('  function enter(d)', '  function erase()'), ctx);
  ctx.board[8] = 2;
  assert.equal(ctx.duplicate(0, 2), true);
  ctx.board[8] = 0; ctx.board[13] = 2;
  assert.equal(ctx.duplicate(0, 2), false);
  ctx.enter(7);
  assert.equal(ctx.board[0], 0);
  ctx.enter(5);
  for (const cell of [1, 6, 7, 8]) assert.equal(ctx.notes[cell].has(5), false);
  for (const cell of [9, 13, 14, 35]) assert.equal(ctx.notes[cell].has(5), true);
});

test('请求转换模式编号，进度响应仅解码请求所属模式，即使请求期间切换尺寸', async () => {
  let respond, calls = [];
  const ctx = vm.createContext({ MODES: modes, modeSize: 4, API_BASE: '/api/index.php?r=', tokenGet: () => '',
    fetch: (url, options) => { calls.push({ url, options }); return new Promise(resolve => { respond = data => resolve({ json: async () => ({ ok: true, data }) }); }); }
  });
  vm.runInContext(section('  async function apiCall(', '  const fmt ='), ctx);
  const start = ctx.apiCall('game/start', 'POST', { level: 1 });
  assert.equal(JSON.parse(calls[0].options.body).level, 101);
  respond({ attempt_key: 'test' }); await start;
  const progress = ctx.apiCall('progress', 'GET');
  ctx.modeSize = 6;
  respond({ progress: { 1: { cells: '9' }, 101: { cells: '4' }, 201: { cells: '6' } } });
  assert.deepEqual(JSON.parse(JSON.stringify((await progress).progress)), { 1: { cells: '4' } });
  const history = ctx.apiCall('progress/100/history', 'GET');
  assert.match(calls[2].url, /progress\/300\/history$/);
  respond({}); await history;
  const stats = ctx.apiCall('me/stats', 'GET');
  assert.match(calls[3].url, /&size=6$/);
  respond({ completedLevels: [201], bestByLevel: { 201: 40 }, unlocked: 2 });
  const result = await stats;
  assert.deepEqual(Array.from(result.completedLevels), [1]);
  assert.equal(result.bestByLevel[1], 40);
});
