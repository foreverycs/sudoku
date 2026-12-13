'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const SudokuStorage = require('../sudoku-storage.js');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const source = read('sudoku.js');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    values
  };
}

function gameRuntime(raw = memoryStorage()) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, { style: {}, classList: { remove() {}, add() {}, toggle() {} }, addEventListener() {} });
    return elements.get(id);
  };
  const context = vm.createContext({
    N: 100, currentUser: null, shareCtx: null,
    window: { localStorage: raw, SudokuStorage, confirm: () => assert.fail('游客不应收到存档迁移询问') },
    localStorage: raw, document: { body: { classList: { remove() {} } }, addEventListener() {} },
    $: element, resetGameAttempt() {}, render() {}, updateTimer() {}, loadLeaderboard() {},
    queuePush() {}, renderSyncStatus() {}, sfx() {}, clearInterval() {}, fmt: String,
    avatarHtml: () => '', renderLevelCard() {}, renderAchievements() {}
  });
  vm.runInContext(read('sudoku-data.js'), context);
  vm.runInContext('const DATA = window.SUDOKU_DATA;\n' + section('  let localStorageRef = null;', '  // 服务端尝试'), context);
  vm.runInContext(section('  function persist()', '  function startTimer()'), context);
  vm.runInContext(section('  function reviewLine(', '  function say('), context);
  vm.runInContext(section('  function updateUserUI()', '  // 云同步：'), context);
  vm.runInContext('loadLevel(level);', context);
  const run = code => vm.runInContext(code, context);
  const state = () => JSON.parse(run('JSON.stringify({ level, unlocked, completed: [...completed], best, seconds, board, notes: notes.map(s => [...s]) })'));
  return { raw, context, elements, run, state };
}

test('游客能在当前页面通关解锁、切关并保留棋盘笔记，刷新后全部归零', () => {
  const rt = gameRuntime();
  rt.run('seconds = 42; win(); loadLevel(2); board[0] = 9; notes[1].add(3); seconds = 25; saveGame(); loadLevel(1); loadLevel(2);');
  const before = rt.state();
  assert.equal(before.level, 2);
  assert.equal(before.unlocked, 2);
  assert.deepEqual(before.completed, [1]);
  assert.equal(before.best[1], 42);
  assert.equal(before.board[0], 9);
  assert.deepEqual(before.notes[1], [3]);
  assert.equal(before.seconds, 25);
  rt.run('saveGame(); persist();'); // Includes the same save path used on pagehide.
  assert.equal(rt.raw.values.size, 0);

  const refreshed = gameRuntime(rt.raw);
  const after = refreshed.state();
  assert.equal(after.level, 1);
  assert.equal(after.unlocked, 1);
  assert.deepEqual(after.completed, []);
  assert.deepEqual(after.best, {});
  assert.equal(after.seconds, 0);
  assert.equal(after.notes.every(notes => notes.length === 0), true);
  assert.equal(refreshed.run('JSON.stringify(board) === JSON.stringify(DATA[0].c.split(\'\').map(Number))'), true);
});

test('复盘次数随账号和关卡保存，重开清零，游客只在当前页保留', () => {
  const raw = memoryStorage();
  const rt = gameRuntime(raw);
  rt.run('hintCount = 1; errorCount = 3; saveGame(); loadLevel(2); loadLevel(1);');
  assert.equal(rt.run('hintCount + ":" + errorCount'), '1:3');
  assert.equal(gameRuntime(raw).run('errorCount'), 0);
  rt.run('currentUser = { id: 12 }; activateUserStorage(currentUser); hintCount = 2; errorCount = 4; saveGame(); loadLevel(2);');
  assert.equal(rt.run('hintCount + errorCount'), 0);
  rt.run('loadLevel(1);');
  const refreshed = gameRuntime(raw);
  refreshed.run('currentUser = { id: 12 }; activateUserStorage(currentUser);');
  assert.match(refreshed.run('reviewLine(30)'), /提示 2 次 · 冲突 4 次/);
  refreshed.run('loadLevel(1, true); loadLevel(1);');
  assert.equal(refreshed.run('hintCount + errorCount'), 0);
});

test('已有第17关游客存档在启动时移除，保留令牌、主题和音效', () => {
  const raw = memoryStorage();
  raw.setItem('quiet-sudoku', JSON.stringify({ level: 17, unlocked: 17, completed: [1, 2], best: { 1: 20 } }));
  raw.setItem('quiet-sudoku-daily-guest', '{}');
  raw.setItem('sudoku_token', 'existing-token');
  raw.setItem('quiet-sudoku-theme', 'dark');
  raw.setItem('quiet-sudoku-settings', '{"soundOn":false}');
  const rt = gameRuntime(raw);
  assert.equal(rt.state().level, 1);
  assert.deepEqual(rt.state().completed, []);
  assert.equal(raw.getItem('quiet-sudoku'), null);
  assert.equal(raw.getItem('quiet-sudoku-daily-guest'), null);
  assert.equal(raw.getItem('sudoku_token'), 'existing-token');
  assert.equal(raw.getItem('quiet-sudoku-theme'), 'dark');
  assert.equal(raw.getItem('quiet-sudoku-settings'), '{"soundOn":false}');
});

test('登录切换到账号存档不导入试玩，退出恢复全新游客，账号缓存刷新后可恢复', () => {
  const raw = memoryStorage();
  const account = { level: 3, unlocked: 3, completed: [1, 2], best: { 1: 80 }, boards: {} };
  raw.setItem('quiet-sudoku-user-12', JSON.stringify(account));
  const rt = gameRuntime(raw);
  rt.run('seconds = 10; win(); currentUser = { id: 12 }; activateUserStorage(currentUser);');
  assert.equal(rt.state().level, 3);
  assert.equal(rt.state().best[1], 80);
  rt.run('board[0] = 8; notes[1].add(4); seconds = 60; saveGame(); currentUser = null; activateGuestStorage();');
  assert.equal(rt.state().level, 1);
  assert.deepEqual(rt.state().completed, []);
  assert.deepEqual(rt.state().best, {});
  assert.equal(rt.state().seconds, 0);
  assert.equal(rt.run('saveKey'), 'quiet-sudoku');

  const refreshed = gameRuntime(raw);
  refreshed.run('currentUser = { id: 12 }; activateUserStorage(currentUser);');
  assert.equal(refreshed.state().level, 3);
  assert.equal(refreshed.state().board[0], 8);
  assert.deepEqual(refreshed.state().notes[1], [4]);
  assert.equal(refreshed.state().seconds, 60);
  refreshed.run('currentUser = { id: 27 }; activateUserStorage(currentUser);');
  assert.equal(refreshed.state().level, 1);
  assert.deepEqual(refreshed.state().completed, []);
});

test('游客不迁移旧每日缓存，账号自己的每日缓存仍可读写', () => {
  const raw = memoryStorage();
  raw.setItem('quiet-sudoku-daily', '{"date":"legacy-account"}');
  raw.setItem('quiet-sudoku-daily-quiet-sudoku-user-12', '{"date":"2026-12-04"}');
  const rt = gameRuntime(raw);
  assert.equal(rt.run('JSON.stringify(dailyStore.read())'), '{}');
  rt.run('dailyStore.write({ date: "guest" });');
  assert.equal(raw.getItem('quiet-sudoku-daily-guest'), null);
  assert.equal(raw.getItem('quiet-sudoku-daily'), '{"date":"legacy-account"}');
  rt.run('currentUser = { id: 12 }; activateUserStorage(currentUser);');
  assert.equal(rt.run('dailyStore.read().date'), '2026-12-04');
  rt.run('dailyStore.write({ date: "2026-12-05" });');
  assert.equal(JSON.parse(raw.getItem('quiet-sudoku-daily-quiet-sudoku-user-12')).date, '2026-12-05');
});

test('游客提示与登录入口随登录状态更新，明确不会迁入试玩记录', () => {
  const rt = gameRuntime();
  rt.run('updateUserUI();');
  assert.match(rt.elements.get('foot').textContent, /刷新或关闭页面后清空/);
  assert.equal(rt.elements.get('guest-notice').hidden, false);
  assert.match(read('index.html'), /试玩记录不导入/);
  rt.run('currentUser = { id: 12, username: "alice" }; updateUserUI();');
  assert.equal(rt.elements.get('guest-notice').hidden, true);
  assert.match(rt.elements.get('foot').textContent, /云端同步/);

  rt.run(section('  function bindAuth()', '  bindAuth();') + '\nbindAuth();');
  rt.elements.get('guest-login').onclick();
  // The actual openAuth handler uses these tabs and forms; reaching them verifies the button binding.
  assert.ok(rt.elements.has('tab-login'));
  assert.ok(rt.elements.has('auth-overlay'));
});
