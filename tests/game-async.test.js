'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '..', 'sudoku.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

// 使用页面的实际事件处理、计时和结算逻辑，只替换时钟、网络和界面渲染。
function game(daily = false) {
  const elements = {}, calls = [], messages = [];
  const $ = id => elements[id] ||= { hidden: id === 'score-retry', style: {}, classList: { add() {}, remove() {} }, addEventListener() {} };
  const solved = Array.from({ length: 81 }, (_, i) => (Math.floor(i / 9) * 3 + Math.floor(i / 27) + i % 9) % 9 + 1);
  const ctx = vm.createContext({
    $, currentUser: { id: 1 }, saveKey: 'account', N: 100, level: 1, unlocked: 2, completed: new Set(), best: {},
    saved: { boards: {} }, DATA: [{ c: '0'.repeat(81) }, { c: '0'.repeat(81) }],
    clamp: (x, min, max) => Math.min(max, Math.max(min, x)), syncStateForUser: () => ({}),
    dailyMode: daily, dailyReview: false, dailySavedDate: daily ? '2026-12-13' : '', dailyData: {}, quickMode: false,
    dailyStore: { read: () => ({}), write: value => { ctx.dailySave = value; } },
    board: solved.slice(), given: Array(81).fill(false), notes: Array.from({ length: 81 }, () => new Set()),
    history: [], redoStack: [], selected: 80, autoNotes: false, noteMode: false, challenge: false, hintCount: 0, errorCount: 0,
    seconds: 12, timerId: 1, playStart: 88000, playAcc: 0, Date: { now: () => 100000 },
    clearInterval() {}, setInterval: () => 1, fmt: String, cellsToStr: a => a.join(''),
    document: { body: { classList: { add() {}, remove() {} } }, querySelector: () => null },
    apiCall: async (route, method, data) => {
      calls.push({ route, data });
      if (route.endsWith('/start')) return { attempt_key: 'same-attempt' };
      return ctx.respond(route, data);
    },
    say: message => messages.push(message), sfx() {}, updateUserUI() {}, renderLevelCard() {}, loadAchievements() {},
    renderModalGain() {}, toast() {}, loadLeaderboard() {}, persist() {}, queuePush() {}, render() {}
  });
  vm.runInContext([
    section("  let attemptKey = ''", '  const $ = id'), section('  function saveGame()', '  function render()'),
    section('  function duplicate(', '  function say('), section("  $('restart').onclick", "  $('erase').onclick"),
    section("  const overlay = $('overlay')", '  // 输入控件'),
    section('  function saveDailyLocal()', '  // ===== 成绩分享'),
    section('  async function settleComplete(', '  let syncState =')
  ].join('\n'), ctx);
  ctx.loadDailyCard = ctx.updateDailyCard = () => {};
  return { ctx, $, calls, messages, solved, submissions: () => calls.filter(c => c.route.endsWith('/complete')) };
}

const tick = () => new Promise(resolve => setImmediate(resolve));
const score = { seconds: 15, bestSeconds: 15, exp: 60, level: 2, expGain: 20 };

for (const daily of [false, true]) {
  const mode = daily ? '每日挑战' : '普通关卡';
  test(mode + '：验证期间连续纠错，只补交最后一份完整棋盘，统一官方用时', async () => {
    const { ctx, $, submissions, solved } = game(daily);
    const wait = deferred();
    ctx.respond = async () => {
      if (submissions().length > 1) return score;
      await wait.promise;
      throw Object.assign(new Error('棋盘验证失败'), { status: 400 });
    };
    ctx.enter(solved[79]); await tick();
    ctx.enter(solved[78]); ctx.enter(solved[80]);
    assert.equal(submissions().length, 1);
    wait.resolve(); await tick();
    assert.equal(submissions().length, 2);
    assert.equal(submissions()[1].route, daily ? 'daily/complete' : 'game/complete');
    assert.equal(submissions()[1].data.cells, solved.join(''));
    assert.equal(submissions()[1].data.attempt_key, submissions()[0].data.attempt_key);
    assert.equal(ctx.timerId, null);
    assert.equal($('modal-time').textContent, '15');
    assert.equal($('timer').textContent, '15');
    assert.equal((daily ? ctx.dailySave : ctx.saved.boards[1]).seconds, 15);
  });

  test(mode + '：断网后手动重试成绩，沿用原编号且只结算一次', async () => {
    const { ctx, $, calls, submissions } = game(daily);
    ctx.respond = async () => { throw new Error('网络异常'); };
    ctx.checkComplete(); await tick();
    assert.equal($('score-retry').hidden, false);
    assert.ok(ctx.timerId);
    ctx.respond = async () => score;
    $('score-retry').onclick(); $('score-retry').onclick(); await tick();
    assert.equal(submissions().length, 2);
    assert.equal(calls.filter(c => c.route.endsWith('/start')).length, 1);
    assert.equal(submissions()[1].data.attempt_key, 'same-attempt');
    assert.equal($('score-retry').hidden, true);
    assert.equal(ctx.timerId, null);
  });
}

test('普通关卡完成时弹窗、存档与停表时间都使用服务端确认值', async () => {
  const { ctx, $ } = game();
  ctx.respond = async () => score;
  ctx.checkComplete(); await tick();
  assert.equal($('modal-time').textContent, '15');
  assert.equal($('timer').textContent, '15');
  assert.equal(ctx.saved.boards[1].seconds, 15);
  assert.equal(ctx.shareCtx.seconds, 15);
});

test('从计时中的关卡切换到新关卡，返回前台也要等首次操作才计时', () => {
  const { ctx } = game();
  ctx.loadLevel(2); ctx.resumeTimer();
  assert.equal(ctx.timerId, null);
  assert.equal(ctx.playStart, 0);
  ctx.selected = 0; ctx.enter(1);
  assert.ok(ctx.playStart);
});

test('重新开始和完成后重玩保留当前云端版本及未解决的冲突', () => {
  for (const button of ['restart', 'modal-replay']) {
    const { ctx, $ } = game();
    ctx.saved.boards[1] = { cells: ctx.board.slice(), seconds: 12, revision: 7, conflicted: true };
    $(button).onclick();
    ctx.saveGame();
    const fresh = ctx.saved.boards[1];
    assert.equal(fresh.revision, 7);
    assert.equal(fresh.conflicted, true);
    assert.equal(fresh.pending, true);
    assert.ok(fresh.cells.every(n => !n));
    assert.equal(fresh.seconds, 0);
  }
});

test('重做最后一步填满棋盘时自动结算', async () => {
  const { ctx, submissions } = game();
  ctx.respond = async () => score;
  ctx.redoStack.push(ctx.snapshot()); ctx.board[80] = 0;
  ctx.redoMove(); await tick();
  assert.equal(submissions().length, 1);
  assert.equal(ctx.timerId, null);
});

test('每日加载和回顾请求迟到时不替换已切换的棋盘', async () => {
  for (const review of [true, false]) {
    const { ctx } = game();
    const wait = deferred(); ctx.respond = () => wait.promise;
    const loading = review ? ctx.reviewDailyPuzzle('2026-12-10') : ctx.loadDaily();
    ctx.loadLevel(2);
    wait.resolve({ date: '2026-12-13', cells: '5'.repeat(81) }); await loading;
    assert.equal(ctx.dailyMode, false);
    assert.equal(ctx.board[0], 0);
  }
});

test('每日复盘仅恢复当天的次数，重新开始会清零', async () => {
  const { ctx } = game(true);
  let date = ctx.dailySavedDate;
  ctx.respond = () => ({ date, cells: '0'.repeat(81) });
  ctx.dailyStore.read = () => ctx.dailySave || {};
  ctx.errorCount = 4; ctx.saveDailyLocal();
  ctx.loadLevel(1); await ctx.loadDaily();
  assert.equal(ctx.errorCount, 4);
  await ctx.loadDaily(true);
  assert.equal(ctx.dailySave.errorCount, 0);
  ctx.errorCount = 1; ctx.saveDailyLocal();
  date = '2026-12-14'; await ctx.loadDaily();
  assert.equal(ctx.errorCount, 0);
});

test('快速对局重玩生成新题并重置计时和复盘，返回闯关才恢复普通棋盘', () => {
  const { ctx, $, solved } = game();
  let puzzles = 0;
  ctx.makePuzzle = () => ({ cells: [++puzzles, ...Array(80).fill(0)], solution: solved });
  vm.runInContext(section('  function startQuick()', '  // ===== 个人主页'), ctx);
  ctx.startQuick(); ctx.hintCount = 4; ctx.seconds = 30;
  ctx.quickWin(30); $('modal-replay').onclick();
  assert.equal(puzzles, 2);
  assert.equal(ctx.quickMode, true);
  assert.equal(ctx.board[0], 2);
  assert.equal(ctx.seconds + ctx.hintCount, 0);
  ctx.quickWin(15); $('modal-next').onclick();
  assert.equal(ctx.quickMode, false);
  assert.equal(ctx.level, 1);
});

test('切关、切换好友榜与周期后，旧榜单成功或失败都不能覆盖最新结果', async () => {
  const list = {}, intro = {}, requests = [];
  const ctx = vm.createContext({
    $: id => id === 'leader-list' ? list : intro, avatarHtml: () => '', currentUser: { id: 7 },
    level: 1, leaderPeriod: 'all', leaderScope: 'all',
    apiCall: route => { const d = deferred(); requests.push({ ...d, route }); return d.promise; }
  });
  vm.runInContext(section('  // ===== 排行榜', '  function setLeaderScope('), ctx);
  const old = ctx.loadLeaderboard();
  ctx.level = 2; ctx.leaderScope = 'friends'; ctx.leaderPeriod = 'week';
  const stale = ctx.loadLeaderboard(), latest = ctx.loadLeaderboard();
  assert.match(requests[2].route, /leaderboard\/friends&level=2.*period=week/);
  requests[2].resolve({ ranking: [{ id: 7, username: '新榜', best: 60 }] }); await latest;
  requests[1].resolve({ ranking: [] }); await stale;
  requests[0].resolve(Promise.reject(new Error('旧请求超时'))); await old;
  assert.match(list.innerHTML, /新榜/);
  assert.match(intro.textContent, /第 2 关.*本周.*好友/);
});

test('切关后旧开局响应不覆盖新尝试编号', async () => {
  const old = deferred(), next = deferred(); let count = 0;
  const ctx = vm.createContext({ currentUser: {}, quickMode: false, dailyMode: false, level: 1, apiCall: () => (++count === 1 ? old.promise : next.promise) });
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
  const ctx = vm.createContext({ $: () => button, dailyReview: false, dailyMode: false, quickMode: false, selected: 0, given: Array(81).fill(false), board: Array(81).fill(0), notes: Array.from({ length: 81 }, () => new Set()),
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
  const { ctx, submissions, solved } = game();
  const a = deferred(), b = deferred();
  ctx.respond = (route, data) => data.level === 1 ? a.promise : b.promise;
  const first = ctx.settleComplete(1);
  await tick();
  ctx.loadLevel(2); ctx.board = solved.slice();
  const second = ctx.settleComplete(2);
  await tick();
  assert.deepEqual(submissions().map(c => c.data.level), [1, 2]);
  a.resolve(score); await first;
  assert.equal(ctx.completed.size, 0);
  assert.equal(ctx.currentUser.exp, undefined);
  b.resolve(score); await second;
  assert.deepEqual([...ctx.completed], [2]);
  assert.equal(ctx.currentUser.exp, score.exp);
});
