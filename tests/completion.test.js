'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'sudoku.js'), 'utf8');
const extract = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const solved = Array.from({ length: 81 }, (_, i) => (Math.floor(i / 9) * 3 + Math.floor(i / 27) + i % 9) % 9 + 1);

function runtime(overrides = {}) {
  const calls = [];
  const context = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, board: solved.slice(), solution: solved.slice(), dailyMode: false, quickMode: false, currentUser: null, seconds: 42,
    win: () => calls.push('win'), settleComplete: () => calls.push('server'), settleDaily: () => calls.push('daily'), say: () => calls.push('error'), ...overrides });
  vm.runInContext(extract('  function duplicate(', '  function enter('), context);
  return { context, calls };
}

test('快速对局必须匹配答案，错误填满不获胜', () => {
  const rt = runtime({ quickMode: true });
  rt.context.board[0] = 9;
  assert.equal(rt.context.checkComplete(), true);
  assert.deepEqual(rt.calls, ['error']);
  rt.context.board[0] = solved[0];
  rt.context.checkComplete();
  assert.deepEqual(rt.calls, ['error', 'win']);
});

test('游客按数独规则本地完成，登录用户和每日挑战使用服务器', () => {
  const rt = runtime();
  rt.context.checkComplete();
  assert.deepEqual(rt.calls, ['win']);
  rt.context.board[0] = rt.context.board[1];
  rt.context.checkComplete();
  assert.deepEqual(rt.calls, ['win', 'error']);
  rt.context.currentUser = {};
  rt.context.checkComplete();
  rt.context.dailyMode = true;
  rt.context.checkComplete();
  assert.deepEqual(rt.calls, ['win', 'error', 'server', 'daily']);
  rt.context.board[0] = 0;
  assert.equal(rt.context.checkComplete(), false);
});

test('两种提示均检查完成，提示局依据服务器结果而非本地计时更新最佳', () => {
  const hint = extract("  $('hint').onclick", "  $('continue').onclick");
  assert.equal((hint.match(/checkComplete\(\)/g) || []).length, 2);
  const win = extract('  function reviewLine(', '  function say(');
  const elements = {};
  const context = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, quickMode: false, dailyMode: false, completed: new Set(), unlocked: 1, N: 100, level: 1,
    seconds: 12, best: { 1: 50 }, timerId: 1, playStart: 1, shareCtx: null, hintCount: 0, errorCount: 0, given: Array.from({ length: 81 }, () => false),
    $: id => elements[id] ||= { style: {}, classList: { add() {} } },
    sfx() {}, updateTimer() {}, saveGame() {}, clearInterval() {}, render() {}, fmt: String });
  vm.runInContext(win, context);
  context.win({ seconds: 12, bestSeconds: 50, isRecord: false, usedHint: true });
  assert.equal(context.best[1], 50);
  assert.equal(elements['modal-best'].textContent, '提示局不计入最佳');
  assert.equal(elements['modal-record'].style.display, 'none');
});

test('撤销后可重做，新落子会清空重做栈', () => {
  const code = extract('  function snapshot()', '  function reviewLine(');
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    board: [5], notes: [new Set([1])], history: [], redoStack: [], dailyReview: false,
    saveGame() {}, render() {}, say() {}
  });
  vm.runInContext(code, ctx);
  ctx.history.push({ board: [0], notes: [new Set()] });
  ctx.undoMove();
  assert.deepEqual(ctx.board, [0]);
  assert.equal(ctx.redoStack.length, 1);
  ctx.redoMove();
  assert.deepEqual(ctx.board, [5]);
  assert.deepEqual([...ctx.notes[0]], [1]);
  assert.equal(ctx.redoStack.length, 0);
  assert.equal(ctx.history.length, 1);
});

function moveRuntime(overrides = {}) {
  const context = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    board: Array(81).fill(0), given: Array(81).fill(false), solution: [],
    notes: Array.from({ length: 81 }, () => new Set()), history: [], redoStack: [],
    selected: 0, dailyReview: false, dailyMode: false, quickMode: false, currentUser: null,
    playStart: 1, noteMode: false, errorCount: 0, challenge: false, seconds: 0, autoNotes: true,
    saveGame() {}, render() {}, sfx() {}, say() {}, win() {}, settleDaily() {}, settleComplete() {}, ...overrides
  });
  vm.runInContext(extract('  function duplicate(', '  function erase()'), context);
  return context;
}

test('普通和每日模式没有本地答案时，合法落子不误计冲突', () => {
  for (const dailyMode of [false, true]) {
    const ctx = moveRuntime({ dailyMode });
    ctx.board[1] = solved[1];
    ctx.enter(solved[0]);
    assert.equal(ctx.errorCount, 0);
  }
});

test('复盘只统计行列宫冲突，不将无即时冲突的数字视为答案错误', () => {
  for (const neighbor of [1, 9, 10]) {
    const ctx = moveRuntime();
    ctx.board[neighbor] = 8;
    ctx.enter(8);
    assert.equal(ctx.errorCount, 1);
  }
  const ctx = moveRuntime({ quickMode: true, solution: solved.slice() });
  ctx.enter(9);
  assert.equal(ctx.errorCount, 0);
});

test('填满棋盘的最后一次冲突也计入复盘，笔记不计冲突', () => {
  const ctx = moveRuntime({ board: solved.slice() });
  ctx.board[0] = 0;
  ctx.enter(solved[1]);
  assert.equal(ctx.errorCount, 1);
  const notes = moveRuntime({ noteMode: true });
  notes.board[1] = 8;
  notes.enter(8);
  assert.equal(notes.errorCount, 0);
  assert.equal(notes.notes[0].has(8), true);
});
