'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function workerRuntime() {
  const events = new Map();
  const pages = new Map();
  const origin = 'https://sudoku.test';
  let online = true;
  const context = vm.createContext({
    URL, Response, location: { origin },
    self: { addEventListener: (name, handler) => events.set(name, handler) },
    caches: {
      open: async () => ({ put: async (key, response) => pages.set(key, response) }),
      match: async key => pages.get(key)?.clone()
    },
    fetch: async request => {
      if (!online) throw new Error('离线');
      const pathname = new URL(request.url).pathname;
      if (pathname === '/missing') return new Response('页面不存在', { status: 404 });
      return new Response(pathname);
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8'), context);
  return {
    offline() { online = false; },
    navigate(pathname) {
      let response;
      events.get('fetch')({
        request: { url: origin + pathname, method: 'GET', mode: 'navigate' },
        respondWith(value) { response = value; }
      });
      return response;
    }
  };
}

test('访问牧场与后台后，各游戏离线导航仍返回各自的页面', async () => {
  const worker = workerRuntime();
  const pages = ['/', '/games/pasture/', '/games/pasture/game.html', '/admin/'];
  for (const page of pages) await worker.navigate(page);
  worker.offline();
  for (const page of pages) {
    assert.equal(await (await worker.navigate(page)).text(), page);
  }
  assert.equal(await (await worker.navigate('/index.html')).text(), '/');
});

test('导航错误响应不会写入缓存，未缓存的页面离线返回网络错误', async () => {
  const worker = workerRuntime();
  assert.equal((await worker.navigate('/missing')).status, 404);
  worker.offline();
  assert.equal((await worker.navigate('/missing')).type, 'error');
  assert.equal((await worker.navigate('/unknown')).type, 'error');
});
