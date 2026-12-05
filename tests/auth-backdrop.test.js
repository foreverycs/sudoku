'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'sudoku.js'), 'utf8');

function runtime() {
  const events = {};
  let closed = 0;
  const backdrop = { addEventListener: (name, fn) => { events[name] = fn; } };
  const ctx = vm.createContext({ $: () => backdrop, closeAuth: () => closed++ });
  vm.runInContext(source.slice(source.indexOf('  function bindAuthBackdrop()'), source.indexOf('  function bindAuth()')), ctx);
  ctx.bindAuthBackdrop();
  const down = (target, extra = {}) => events.pointerdown({ target, button: 0, isPrimary: true, ...extra });
  const up = target => events.pointerup({ target });
  const click = target => events.click({ target });
  return { backdrop, events, down, up, click, closed: () => closed };
}

test('密码框内开始拖选、遮罩松开时不关闭登录框，下一次正常点遮罩仍可关闭', () => {
  const rt = runtime();
  rt.down({ id: 'login-password' });
  rt.up(rt.backdrop);
  rt.click(rt.backdrop);
  assert.equal(rt.closed(), 0);
  rt.down(rt.backdrop);
  rt.up(rt.backdrop);
  rt.click(rt.backdrop);
  assert.equal(rt.closed(), 1);
});

test('遮罩开始、弹窗内结束以及弹窗内点击均不关闭，取消的指针操作不残留状态', () => {
  const rt = runtime(), input = {};
  rt.down(rt.backdrop); rt.up(input); rt.click(rt.backdrop);
  rt.down(input); rt.up(input); rt.click(input);
  rt.down(rt.backdrop); rt.events.pointercancel(); rt.click(rt.backdrop);
  assert.equal(rt.closed(), 0);
  rt.down(rt.backdrop); rt.up(rt.backdrop); rt.click(rt.backdrop); rt.click(rt.backdrop);
  assert.equal(rt.closed(), 1);
});

test('右键和非主指针不会触发遮罩关闭，触控主指针可正常关闭', () => {
  const rt = runtime();
  rt.down(rt.backdrop, { button: 2 }); rt.up(rt.backdrop); rt.click(rt.backdrop);
  rt.down(rt.backdrop, { isPrimary: false }); rt.up(rt.backdrop); rt.click(rt.backdrop);
  assert.equal(rt.closed(), 0);
  rt.down(rt.backdrop, { pointerType: 'touch' }); rt.up(rt.backdrop); rt.click(rt.backdrop);
  assert.equal(rt.closed(), 1);
});
