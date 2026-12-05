'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'sudoku.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

function moves(autoNotes = true) {
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    board: Array(81).fill(0), given: Array(81).fill(false), notes: Array.from({ length: 81 }, () => new Set([3, 5])),
    selected: 0, autoNotes, dailyReview: false, currentUser: null, noteMode: false, playStart: 1,
    history: [], redoStack: [], errorCount: 0, challenge: false,
    saveGame() {}, render() {}, sfx() {}, say() {}, checkComplete: () => false, duplicate: () => false
  });
  vm.runInContext(section('  function enter(d)', '  function reviewLine('), ctx);
  return ctx;
}

test('智能笔记仅清理关联空格的对应候选，撤销与重做恢复整步', () => {
  const ctx = moves();
  ctx.board[2] = 8;
  ctx.enter(5);
  for (const i of [1, 9, 10, 20]) {
    assert.equal(ctx.notes[i].has(5), false);
    assert.equal(ctx.notes[i].has(3), true);
  }
  for (const i of [2, 30, 80]) assert.equal(ctx.notes[i].has(5), true);
  assert.equal(ctx.notes[0].size, 0);
  ctx.undoMove();
  assert.equal(ctx.board[0], 0);
  assert.equal(ctx.notes[10].has(5), true);
  ctx.redoMove();
  assert.equal(ctx.board[0], 5);
  assert.equal(ctx.notes[10].has(5), false);
});

test('关闭智能笔记、记录笔记和擦除均不清理关联候选', () => {
  const ctx = moves(false);
  ctx.enter(5);
  assert.equal(ctx.notes[1].has(5), true);
  ctx.autoNotes = true;
  ctx.selected = 9;
  ctx.noteMode = true;
  ctx.enter(5);
  assert.equal(ctx.notes[10].has(5), true);
  ctx.selected = 0;
  ctx.erase();
  assert.equal(ctx.notes[1].has(5), true);
});

test('快速提示清理候选并可撤销，每日只读回顾不能使用提示', async () => {
  const ctx = moves();
  const button = {};
  ctx.$ = () => button;
  ctx.quickMode = true; ctx.dailyMode = false; ctx.solution = Array(81).fill(5); ctx.hintCount = 0;
  vm.runInContext(section("  $('hint').onclick", "  $('continue').onclick"), ctx);
  await button.onclick();
  assert.equal(ctx.board[0], 5);
  assert.equal(ctx.notes[1].has(5), false);
  ctx.undoMove();
  assert.equal(ctx.board[0], 0);
  assert.equal(ctx.notes[1].has(5), true);
  assert.equal(ctx.hintCount, 1);
  ctx.dailyReview = true;
  await button.onclick();
  assert.equal(ctx.board[0], 0);
});

test('服务端提示按响应目标清理笔记，撤销不取消提示使用记录', async () => {
  const ctx = moves();
  const button = {};
  ctx.$ = () => button;
  Object.assign(ctx, { quickMode: false, dailyMode: false, currentUser: {}, gameGeneration: 1, level: 1,
    hintCount: 0, ensureAttemptStarted: async () => 'key', apiCall: async () => ({ value: 5 }) });
  vm.runInContext(section("  $('hint').onclick", "  $('continue').onclick"), ctx);
  await button.onclick();
  assert.equal(ctx.notes[1].has(5), false);
  ctx.undoMove();
  assert.equal(ctx.board[0], 0);
  assert.equal(ctx.notes[1].has(5), true);
  assert.equal(ctx.hintCount, 1);
});

test('数字面板按九个计数，零剩余仍可用于纠错，超量不显示负数', () => {
  const elements = [];
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, board: Array(81).fill(0), dailyReview: false, numEls: [], enter() {},
    $: () => ({ style: { setProperty() {} }, innerHTML: '', append: el => elements.push(el) }),
    document: { createElement: () => ({ children: [], attrs: {}, classList: { toggle() {} },
      append(...children) { this.children.push(...children); },
      querySelector() { return this.children[1]; }, setAttribute(k, v) { this.attrs[k] = v; } }) }
  });
  vm.runInContext(section('  function renderNumbers()', '  function duplicate('), ctx);
  ctx.board.fill(5, 0, 8); ctx.renderNumbers();
  assert.equal(elements[4].children[1].textContent, '余 1');
  ctx.board[8] = 5; ctx.renderNumbers();
  assert.equal(elements[4].children[1].textContent, '余 0');
  assert.equal(elements[4].disabled, false);
  ctx.board[9] = 5; ctx.renderNumbers();
  assert.equal(elements[4].children[1].textContent, '余 0');
  assert.equal(elements[4].attrs['aria-label'], '数字 5，剩余 0 个');
  ctx.dailyReview = true; ctx.renderNumbers();
  assert.equal(elements[4].disabled, true);
});

test('输入框、可编辑区域和弹窗隔离数字、擦除与撤销，游戏区保留快捷键', () => {
  let handler, modal = false;
  const calls = [];
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    document: { querySelector: () => modal, addEventListener: (_, fn) => { handler = fn; } },
    overlay: { classList: { contains: () => false } }, selected: 0,
    enter: d => calls.push(d), erase: () => calls.push('erase'), undoMove: () => calls.push('undo'), redoMove() {}, render() {}
  });
  vm.runInContext(section('  function gameKeyBlocked(', '  // 页面隐藏/卸载'), ctx);
  const key = (value, target, extra = {}) => handler({ key: value, target, preventDefault() {}, ...extra });
  for (const target of [{ closest: () => ({}) }, { isContentEditable: true }]) {
    key('5', target); key('Backspace', target); key('z', target, { ctrlKey: true });
  }
  const plain = { closest: () => null };
  modal = true; key('5', plain); key('Delete', plain);
  assert.deepEqual(calls, []);
  modal = false;
  key('5', plain); key('Backspace', plain); key('z', plain, { ctrlKey: true });
  key('1', plain, { ctrlKey: true }); key('5', plain, { altKey: true }); key('5', plain, { isComposing: true });
  assert.deepEqual(calls, [5, 'erase', 'undo']);
});

function syncing() {
  const els = {};
  let responder = async () => ({ revision: 2 });
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    currentUser: { id: 1 }, saveKey: 'user-1', saved: { boards: {} },
    quickMode: false, dailyMode: false, navigator: { onLine: true }, gameGeneration: 1,
    $: id => els[id] ||= { dataset: {}, textContent: '' },
    cellsToStr: a => a.join(''), notesToObj: () => ({}), persist() {}, say() {},
    window: { confirm: () => false }, apiCall: (...args) => responder(...args)
  });
  vm.runInContext(section('  let syncState =', '  function queuePush()'), ctx);
  const dirty = () => ({ cells: Array(81).fill(0), notes: [], seconds: 10, ts: 1, revision: 1, pending: true });
  const status = () => { ctx.renderSyncStatus(); return els['sync-panel'].dataset.state; };
  return { ctx, els, dirty, status, respond: fn => { responder = fn; } };
}

test('切换模式后又切回来，旧上传响应仍不得覆盖新读取的棋盘版本', async () => {
  const rt = syncing();
  rt.ctx.saved.boards[1] = rt.dirty();
  let resolve;
  rt.respond(() => new Promise(done => { resolve = done; }));
  const upload = rt.ctx.pushSavedBoard(1);
  rt.ctx.modeEpoch += 2;
  const replacement = rt.dirty();
  replacement.revision = 8;
  rt.ctx.saved = { boards: { 1: replacement } };
  resolve({ revision: 2 });
  await upload;
  assert.equal(replacement.revision, 8);
  assert.equal(replacement.pending, true);
});

test('上传失败可见且保留本地存档，手动重试成功后显示已同步', async () => {
  const rt = syncing();
  rt.ctx.saved.boards[1] = rt.dirty();
  assert.equal(rt.status(), 'pending');
  rt.respond(async () => { throw new Error('离线'); });
  await assert.rejects(rt.ctx.pushSavedBoard(1));
  assert.equal(rt.status(), 'error');
  assert.equal(rt.ctx.saved.boards[1].pending, true);
  assert.equal(rt.els['sync-retry'].hidden, false);
  rt.respond(async () => ({ revision: 3 }));
  await rt.ctx.retryProgressSync();
  assert.equal(rt.status(), 'synced');
  assert.equal(rt.ctx.saved.boards[1].pending, false);
  assert.equal(rt.els['sync-retry'].hidden, true);
});

test('某关上传成功不掩盖另一关失败，冲突取消后仍可手动处理', async () => {
  const rt = syncing();
  rt.ctx.saved.boards = { 1: rt.dirty(), 2: rt.dirty() };
  rt.respond(async route => { if (route === 'progress/1') throw new Error('失败'); return { revision: 2 }; });
  await Promise.allSettled([rt.ctx.pushSavedBoard(1), rt.ctx.pushSavedBoard(2)]);
  assert.equal(rt.status(), 'error');
  let prompts = 0;
  rt.ctx.window.confirm = () => { prompts++; return false; };
  rt.respond(async () => { throw { status: 409, extra: { revision: 4 } }; });
  await rt.ctx.retryProgressSync();
  assert.equal(rt.status(), 'conflict');
  assert.equal(prompts, 1);
  assert.equal(rt.ctx.saved.boards[1].pending, true);
  await rt.ctx.retryProgressSync();
  assert.equal(prompts, 2);
});

test('离线重试不发送请求，旧账号失败响应不污染新账号状态', async () => {
  const rt = syncing();
  rt.ctx.saved.boards[1] = rt.dirty();
  rt.ctx.navigator.onLine = false;
  rt.respond(() => assert.fail('离线重试不应发送请求'));
  await rt.ctx.retryProgressSync();
  assert.equal(rt.status(), 'offline');
  assert.equal(rt.els['sync-retry'].disabled, true);
  rt.ctx.navigator.onLine = true;
  let reject;
  rt.respond(() => new Promise((_, no) => { reject = no; }));
  const pending = rt.ctx.pushSavedBoard(1);
  assert.equal(rt.status(), 'syncing');
  rt.ctx.currentUser = { id: 2 }; rt.ctx.saveKey = 'user-2'; rt.ctx.saved = { boards: {} };
  reject(new Error('旧账号失败'));
  await assert.rejects(pending);
  assert.equal(rt.status(), 'pending');
  assert.equal(rt.ctx.syncStateForUser().error, false);
  assert.equal(rt.ctx.syncStateForUser().failed.size, 0);
});

test('智能笔记和音效偏好互相保留，游客不写游戏进度', () => {
  let settings = { soundOn: false, autoNotes: true };
  const storage = { settings: { read: () => settings, write: value => { settings = value; } } };
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9, storage, autoNotes: true, $: () => button, say() {} });
  const button = {};
  vm.runInContext(section("  $('auto-notes').checked", "  $('hint').onclick"), ctx);
  button.onchange({ target: { checked: false } });
  assert.equal(settings.soundOn, false);
  assert.equal(settings.autoNotes, false);
  vm.runInContext(section('  const store =', '  let saved ='), ctx);
  vm.runInContext("store.write(true, 'soundOn');", ctx);
  assert.equal(settings.soundOn, true);
  assert.equal(settings.autoNotes, false);
});

test('同一账号重新登录可独立上传，旧会话响应不会阻止新会话同步', async () => {
  const rt = syncing();
  rt.ctx.saved.boards[1] = rt.dirty();
  let resolve;
  rt.respond(() => new Promise(yes => { resolve = yes; }));
  const old = rt.ctx.pushSavedBoard(1);
  rt.ctx.currentUser = { id: 1 };
  rt.ctx.saved = { boards: { 1: rt.dirty() } };
  assert.equal(rt.status(), 'pending');
  rt.respond(async () => ({ revision: 4 }));
  await rt.ctx.pushSavedBoard(1);
  assert.equal(rt.status(), 'synced');
  resolve({ revision: 2 }); await old;
  assert.equal(rt.ctx.saved.boards[1].revision, 4);
  assert.equal(rt.status(), 'synced');
});

test('网络恢复自动补传待上传关卡，但不会自动重新弹出冲突确认', async () => {
  const rt = syncing();
  const events = {}, scheduled = [], calls = [];
  rt.ctx.window.addEventListener = (name, fn) => { events[name] = fn; };
  rt.ctx.pushTimer = null;
  rt.ctx.clearTimeout = () => {};
  rt.ctx.setTimeout = fn => { scheduled.push(fn); return scheduled.length; };
  rt.ctx.saved.boards = { 1: rt.dirty(), 2: { ...rt.dirty(), conflicted: true } };
  rt.respond(async route => { calls.push(route); return { revision: 3 }; });
  vm.runInContext(section('  function queuePush()', '  // ===== 音效'), rt.ctx);
  rt.ctx.navigator.onLine = false; events.offline(); rt.ctx.queuePush();
  assert.equal(rt.status(), 'conflict');
  assert.equal(rt.els['sync-retry'].disabled, true);
  assert.equal(scheduled.length, 0);
  rt.ctx.navigator.onLine = true; events.online();
  scheduled.pop()();
  await Promise.all(vm.runInContext('Array.from(progressPushes.values())', rt.ctx));
  assert.deepEqual(calls, ['progress/1']);
  assert.equal(rt.ctx.saved.boards[1].pending, false);
  assert.equal(rt.ctx.saved.boards[2].conflicted, true);
});

test('初次拉取失败显示重试，重试成功后更新状态与关卡', async () => {
  const rt = syncing();
  let reloads = 0;
  Object.assign(rt.ctx, { level: 1, N: 100, completed: new Set(), best: {}, unlocked: 1,
    clamp: (v, min, max) => Math.max(min, Math.min(max, v)),
    strToCells: s => s.split('').map(Number), objToNotes: () => [], render() {}, loadLevel: () => reloads++ });
  vm.runInContext(section('  // 云同步：', '  async function initAuth()'), rt.ctx);
  rt.respond(async () => { throw new Error('网络失败'); });
  await rt.ctx.syncProgress();
  assert.equal(rt.status(), 'error');
  rt.respond(async route => route === 'progress'
    ? { progress: { 1: { cells: '0'.repeat(81), notes: {}, seconds: 12, revision: 2 } } }
    : { completedLevels: [], bestByLevel: {}, unlocked: 1 });
  await rt.ctx.retryProgressSync();
  assert.equal(rt.status(), 'synced');
  assert.equal(reloads, 1);
});
