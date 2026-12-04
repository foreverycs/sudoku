'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const sudokuStorage = require('../sudoku-storage.js');

function memoryStorage() {
  const values = new Map();
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
    values
  };
}

test('游客不读写持久存档，重新创建页面存储时从空进度开始', () => {
  const raw = memoryStorage();
  raw.setItem('quiet-sudoku', JSON.stringify({ level: 17, unlocked: 17, completed: [1, 2] }));
  const store = sudokuStorage.create(raw);
  assert.deepEqual(store.read(), {});
  store.write({ level: 3, unlocked: 3, completed: [1, 2], boards: { 3: { seconds: 40 } } });
  assert.equal(raw.values.has('quiet-sudoku'), false);
  assert.deepEqual(sudokuStorage.create(raw).read(), {});
});

test('账号存档相互隔离，刷新后仍可读取且游客写入不影响账号', () => {
  const raw = memoryStorage();
  const store = sudokuStorage.create(raw);
  const a = store.activate(12);
  store.write({ level: 5, completed: [1, 2, 3, 4], boards: {} }, a.key);
  const b = store.activate(27);
  store.write({ level: 17, completed: [1], boards: {} });

  assert.equal(a.key, 'quiet-sudoku-user-12');
  assert.equal(b.key, 'quiet-sudoku-user-27');
  assert.deepEqual(b.data, {});
  assert.deepEqual(store.read(a.key).completed, [1, 2, 3, 4]);
  assert.deepEqual(sudokuStorage.create(raw).read(a.key).completed, [1, 2, 3, 4]);
  assert.deepEqual(store.read(), {});
});

test('升级仅清理旧游客键，保留账号棋盘、每日存档、令牌和偏好', () => {
  const raw = memoryStorage();
  raw.setItem('quiet-sudoku', '{"level":17}');
  raw.setItem('quiet-sudoku-daily-guest', '{"board":[1]}');
  const preserved = new Map([
    ['quiet-sudoku-user-12', '{"level":5}'],
    ['quiet-sudoku-daily-quiet-sudoku-user-12', '{"date":"2026-12-04"}'],
    ['quiet-sudoku-daily', '{"date":"legacy-account-daily"}'],
    ['quiet-sudoku-settings', '{"soundOn":false}'],
    ['quiet-sudoku-theme', 'dark'],
    ['sudoku_token', 'account-token'],
    ['another-app', 'untouched']
  ]);
  for (const [key, value] of preserved) raw.setItem(key, value);
  sudokuStorage.create(raw);
  assert.equal(raw.values.has('quiet-sudoku'), false);
  assert.equal(raw.values.has('quiet-sudoku-daily-guest'), false);
  assert.deepEqual(raw.values, preserved);
});

test('即使清理被浏览器拒绝，也不读取旧游客进度或提示导入', () => {
  const raw = memoryStorage();
  raw.setItem('quiet-sudoku', '{"level":17}');
  raw.removeItem = () => { throw new Error('storage disabled'); };
  const store = sudokuStorage.create(raw);
  assert.deepEqual(store.read(), {});
  store.write({ level: 2 });
  const account = store.activate(12, true, () => assert.fail('不应再询问游客导入'));
  assert.deepEqual(account.data, {});
  assert.equal(raw.getItem('quiet-sudoku-user-12'), null);
});

test('激活账号不导入游客记录，退出后也不恢复之前的游客记录', () => {
  const raw = memoryStorage();
  const store = sudokuStorage.create(raw);
  const account = { completed: [1, 2], boards: { 3: { seconds: 8 } } };
  store.write({ completed: [1], boards: { 2: { seconds: 15 } } });
  store.write(account, store.userKey(12));

  const active = store.activate(12);
  assert.deepEqual(active.data, account);
  assert.deepEqual(store.activate(null), { key: store.guestKey, data: {} });
  assert.deepEqual(store.activate(27).data, {});
  assert.deepEqual(store.read(store.userKey(12)), account);
});

test('sound setting storage is separate from all progress saves', () => {
  const raw = memoryStorage();
  const store = sudokuStorage.create(raw);
  store.write({ completed: [1] }, store.userKey(12));
  store.settings.write({ soundOn: false });
  store.write({ completed: [1, 2] }, store.userKey(27));

  assert.deepEqual(store.settings.read(), { soundOn: false });
  assert.deepEqual(store.read(store.userKey(12)), { completed: [1] });
  assert.deepEqual(store.read(store.userKey(27)), { completed: [1, 2] });
});

test('daily puzzle saves are isolated with their matching progress account', () => {
  const store = sudokuStorage.create(memoryStorage());
  assert.equal(store.dailyKey(store.guestKey), 'quiet-sudoku-daily-guest');
  assert.equal(store.dailyKey(store.userKey(12)), 'quiet-sudoku-daily-quiet-sudoku-user-12');
  assert.notEqual(store.dailyKey(store.userKey(12)), store.dailyKey(store.userKey(27)));
});
