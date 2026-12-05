'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'sudoku.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('每日开局期间切换模式，旧响应不覆盖新的尝试编号', async () => {
  const old = deferred();
  const ctx = vm.createContext({ currentUser: {}, quickMode: false, dailyMode: true, level: 1, apiCall: () => old.promise });
  vm.runInContext(section("  let attemptKey = ''", '  const $ = id'), ctx);
  const pending = ctx.ensureAttemptStarted();
  ctx.resetGameAttempt();
  ctx.dailyMode = false;
  old.resolve({ attempt_key: 'old-daily' });
  assert.equal(await pending, null);
  assert.equal(vm.runInContext('dailyAttemptKey', ctx), '');
});

test('切关后旧开局响应不覆盖新尝试编号', async () => {
  const old = deferred(), next = deferred(); let count = 0;
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, currentUser: {}, quickMode: false, dailyMode: false, level: 1, apiCall: () => (++count === 1 ? old.promise : next.promise) });
  vm.runInContext(section("  let attemptKey = ''", '  const $ = id'), ctx);
  const first = ctx.ensureAttemptStarted();
  ctx.resetGameAttempt(); ctx.level = 2;
  const second = ctx.ensureAttemptStarted();
  old.resolve({ attempt_key: 'old' });
  assert.equal(await first, null);
  next.resolve({ attempt_key: 'new' });
  assert.equal(await second, 'new');
  assert.equal(await ctx.ensureAttemptStarted(), 'new');
});

test('提示返回时使用原始格子，切关后不修改棋盘', async () => {
  const response = deferred(), button = {}, messages = [];
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, $: () => button, dailyReview: false, dailyMode: false, quickMode: false, selected: 0, given: Array(81).fill(false), board: Array(81).fill(0), notes: Array.from({ length: 81 }, () => new Set()),
    currentUser: {}, gameGeneration: 1, level: 1, ensureAttemptStarted: async () => 'key', apiCall: () => response.promise,
    history: [], snapshot: () => ({}), cleanPeerNotes() {},
    say: s => messages.push(s), sfx() {}, saveGame() {}, render() {}, checkComplete: () => false });
  vm.runInContext(section("  $('hint').onclick", "  $('continue').onclick"), ctx);
  const pending = button.onclick(); await Promise.resolve();
  ctx.selected = 1; response.resolve({ value: 5 }); await pending;
  assert.equal(ctx.board[0], 5); assert.equal(ctx.board[1], 0);
  const late = deferred(); ctx.apiCall = () => late.promise; ctx.selected = 2;
  const pending2 = button.onclick(); await Promise.resolve();
  ctx.gameGeneration++; late.resolve({ value: 7 }); await pending2;
  assert.equal(ctx.board[2], 0);
});

test('旧结算响应不影响新关卡且不阻止新关卡提交', async () => {
  const a = deferred(), b = deferred(), calls = []; let wins = 0;
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, gameGeneration: 1, currentUser: {}, level: 1, board: Array(81).fill(1), attemptKey: 'key', cellsToStr: x => x.join(''),
    apiCall: (...args) => { calls.push(args); return calls.length === 1 ? a.promise : b.promise; },
    win: () => wins++, renderModalGain() {}, updateUserUI() {}, renderLevelCard() {}, loadAchievements() {}, say() {}, sfx() {}, toast() {} });
  vm.runInContext(section('  let levelSubmitting = null', '  // 每个账号/关卡串行上传'), ctx);
  const first = ctx.settleComplete(1);
  ctx.gameGeneration++; ctx.level = 2;
  const second = ctx.settleComplete(2);
  a.resolve({}); await first;
  assert.equal(wins, 0);
  b.resolve({}); await second;
  assert.equal(wins, 1);
  assert.equal(calls[1][2].level, 2);
});
