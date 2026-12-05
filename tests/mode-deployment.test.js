'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const js = read('sudoku.js');
const section = (start, end) => js.slice(js.indexOf(start), js.indexOf(end, js.indexOf(start)));

test('从每日历史回顾直接开始快速对局会退出只读模式并允许输入', () => {
  const classes = new Set(['daily-review-mode']), messages = [];
  const element = { style: {}, classList: { remove() {} } };
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    dailyReview: true, dailyMode: true, dailyData: {}, dailyDone: true, dailySavedDate: '', quickMode: false,
    dailyAttemptKey: 'old', dailyAttemptStartP: Promise.resolve('old'),
    board: [], solution: [], given: [], notes: [], history: [], redoStack: [], selected: -1, noteMode: false,
    seconds: 0, playAcc: 0, playStart: 0, timerId: null, hintCount: 0, errorCount: 0,
    currentUser: null, challenge: false, autoNotes: true,
    makePuzzle: () => ({ cells: Array(81).fill(0), solution: Array(81).fill(1) }),
    resetGameAttempt() {}, $: () => element, render() {}, updateTimer() {}, clearInterval() {},
    document: { body: { classList: { remove: name => classes.delete(name) } }, querySelector: () => null },
    say: message => messages.push(message), startTimer: () => { ctx.playStart = 1; },
    checkComplete: () => false, duplicate: () => false, saveGame() {}, sfx() {}
  });
  vm.runInContext(section('  function startQuick()', '  function quickWin('), ctx);
  vm.runInContext(section('  function enter(d)', '  function erase()'), ctx);
  ctx.startQuick();
  assert.equal(ctx.dailyReview, false);
  assert.equal(ctx.dailyMode, false);
  assert.equal(ctx.quickMode, true);
  assert.equal(classes.has('daily-review-mode'), false);
  assert.equal(ctx.dailyAttemptKey, '');
  assert.equal(ctx.dailyAttemptStartP, null);
  ctx.selected = 0;
  ctx.enter(1);
  assert.equal(ctx.board[0], 1);
  assert.equal(messages.some(message => message.includes('只读模式')), false);
});

test('后台请求始终使用当前站点，不把凭证发送到硬编码生产站点', async () => {
  const admin = read('admin/admin.js');
  const declaration = admin.match(/^const API = .+;$/m)[0];
  const handler = admin.slice(admin.indexOf('async function api('), admin.indexOf('// ===== 登录'));
  for (const origin of ['http://localhost:8080', 'https://staging.example']) {
    const calls = [];
    const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
      fetch: async (url, opts) => {
        calls.push({ url: new URL(url, origin + '/admin/'), opts });
        return { json: async () => ({ ok: true, data: {} }) };
      }
    });
    vm.runInContext(declaration + '\nconst token = "test-token";\n' + handler, ctx);
    await ctx.api('admin/users?page=2&q=alice', 'GET');
    assert.equal(calls[0].url.origin, origin);
    assert.equal(calls[0].url.pathname, '/api/index.php');
    assert.equal(calls[0].url.searchParams.get('r'), 'admin/users');
    assert.equal(calls[0].url.searchParams.get('page'), '2');
    assert.equal(calls[0].opts.headers.Authorization, 'Bearer test-token');
  }
});
