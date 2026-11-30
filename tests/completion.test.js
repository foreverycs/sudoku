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
  const context = vm.createContext({ board: solved.slice(), solution: solved.slice(), dailyMode: false, quickMode: false, currentUser: null, seconds: 42,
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
  const context = vm.createContext({ quickMode: false, dailyMode: false, completed: new Set(), unlocked: 1, N: 100, level: 1,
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
  const ctx = vm.createContext({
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
