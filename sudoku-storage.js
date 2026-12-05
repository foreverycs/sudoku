(function (root) {
  'use strict';

  const GUEST_KEY = 'quiet-sudoku';
  const SETTINGS_KEY = 'quiet-sudoku-settings';

  function create(storage) {
    // 仅清理已废弃的游客存档，不触碰账号缓存、登录令牌或偏好设置。
    [GUEST_KEY, dailyKey(GUEST_KEY)].forEach(function (key) {
      try { storage.removeItem(key); } catch (e) { /* 清理失败也不再读取游客存档 */ }
    });

    function readKey(key) {
      if (key === GUEST_KEY || key === dailyKey(GUEST_KEY)) return {};
      try { return JSON.parse(storage.getItem(key) || '{}'); } catch (e) { return {}; }
    }

    function writeKey(key, value) {
      // 游客状态由当前游戏页面的内存维护，不写入 localStorage/sessionStorage。
      if (key === GUEST_KEY || key === dailyKey(GUEST_KEY)) return false;
      try { storage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
    }

    function userKey(userId, size) {
      return 'quiet-sudoku-user-' + String(userId) + (size === 4 || size === 6 ? '-mode-' + size : '');
    }

    function dailyKey(progressKey) {
      return 'quiet-sudoku-daily-' + (progressKey === GUEST_KEY ? 'guest' : progressKey);
    }

    function activate(userId, size) {
      const key = userId ? userKey(userId, size) : GUEST_KEY;
      return { key: key, data: readKey(key) };
    }

    return {
      guestKey: GUEST_KEY,
      read: function (key) { return readKey(key || GUEST_KEY); },
      write: function (value, key) { return writeKey(key || GUEST_KEY, value); },
      settings: {
        read: function () { return readKey(SETTINGS_KEY); },
        write: function (value) { return writeKey(SETTINGS_KEY, value); }
      },
      userKey: userKey,
      dailyKey: dailyKey,
      activate: activate
    };
  }

  root.SudokuStorage = { create: create };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SudokuStorage;
})(typeof window !== 'undefined' ? window : globalThis);
