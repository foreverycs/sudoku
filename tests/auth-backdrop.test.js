'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'sudoku.js'), 'utf8');

function runtime(fail = false) {
  const elements = new Map(), keys = {};
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set(['show']);
      elements.set(id, {
        value: '测试内容', style: {}, events: {},
        classList: { contains: name => classes.has(name), remove: name => classes.delete(name) },
        addEventListener(name, fn) { this.events[name] = fn; },
      });
    }
    return elements.get(id);
  };
  const noop = () => {};
  const ctx = vm.createContext({ SIZE: 9, BH: 3, BW: 3, CELLS: 81, modeEpoch: 0, modeSize: 9,
    $: element, document: { addEventListener: (name, fn) => { keys[name] = fn; } },
    openAuth: noop, switchAuthTab: noop, openProfile: noop,
    apiCall: async () => { if (fail) throw new Error('认证失败'); return { token: '测试令牌', user: { username: '测试用户' } }; },
    tokenSet: noop, activateUserStorage: noop, updateUserUI: noop, renderLevelCard: noop,
    loadAchievements: noop, loadLeaderboard: noop, loadDailyCard: noop, say: noop,
    syncProgress: async () => false, dailyMode: false, quickMode: false, timerId: null,
  });
  vm.runInContext(source.slice(source.indexOf('  function closeAuth()'), source.indexOf('  // 云同步：')), ctx);
  vm.runInContext(source.slice(source.indexOf('  function bindAuth()'), source.indexOf('\n  bindAuth();')), ctx);
  ctx.bindAuth();
  const emit = (el, name, event = {}) => {
    el.events[name]?.({ target: el, ...event });
    el['on' + name]?.({ target: el, ...event });
  };
  const submit = async form => {
    const button = {};
    await element(form).events.submit({ preventDefault: noop, target: { querySelector: () => button } });
    assert.equal(button.disabled, false);
  };
  return { element, emit, keys, submit, visible: () => element('auth-overlay').classList.contains('show') };
}

test('空白处点击、密码拖选出框、遮罩拖入和触控都保持认证窗口打开', () => {
  const rt = runtime(), overlay = rt.element('auth-overlay'), input = rt.element('login-password');
  for (const [start, end, extra] of [[overlay, overlay, {}], [input, overlay, {}], [overlay, input, {}], [overlay, overlay, { pointerType: 'touch' }]]) {
    rt.emit(overlay, 'pointerdown', { target: start, button: 0, isPrimary: true, ...extra });
    rt.emit(overlay, 'pointerup', { target: end, ...extra });
    rt.emit(overlay, 'click');
    assert.equal(rt.visible(), true);
  }
});

test('右上角 X 和 Esc 关闭认证窗口，其他按键不关闭', () => {
  const rt = runtime();
  rt.keys.keydown({ key: 'Enter' });
  assert.equal(rt.visible(), true);
  rt.emit(rt.element('auth-close'), 'click');
  assert.equal(rt.visible(), false);
  const escape = runtime();
  escape.keys.keydown({ key: 'Escape' });
  assert.equal(escape.visible(), false);
});

test('登录和注册认证成功后关闭窗口', async () => {
  for (const form of ['login-form', 'register-form']) {
    const rt = runtime();
    await rt.submit(form);
    assert.equal(rt.visible(), false);
  }
});

test('登录和注册认证失败后保留窗口与错误提示', async () => {
  for (const [form, message] of [['login-form', 'login-msg'], ['register-form', 'reg-msg']]) {
    const rt = runtime(true);
    await rt.submit(form);
    assert.equal(rt.visible(), true);
    assert.equal(rt.element(message).textContent, '认证失败');
  }
});
