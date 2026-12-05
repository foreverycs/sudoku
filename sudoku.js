(() => {
  'use strict';
  // ?reset=1 清空本地进度（保留登录 token），用于异常恢复/重新开始
  if (new URLSearchParams(location.search).has('reset')) {
    try {
      localStorage.removeItem('quiet-sudoku');
      Object.keys(localStorage).filter(k => k.indexOf('quiet-sudoku-user-') === 0 || k.indexOf('quiet-sudoku-daily-') === 0).forEach(k => localStorage.removeItem(k));
    } catch { /* 忽略 */ }
    location.replace(location.pathname + '?v=' + Date.now());
    return;
  }
  const MODES = window.SudokuModes;
  let modeEpoch = 0;
  let modeSize = 9, SIZE = 9, BH = 3, BW = 3, CELLS = 81;
  let DATA = window.SUDOKU_DATA || [];
  const guestModes = new Map();
  const N = DATA.length || 100;
  const labels = ['晨间练习', '轻松起步', '数字漫步', '午后片刻', '静心推理', '思路交汇', '专注时分', '层层深入', '终极挑战', '大师之路'];

  let localStorageRef = null;
  try { localStorageRef = window.localStorage; } catch (e) { /* storage disabled */ }
  const safeLocalStorage = {
    getItem(key) { try { return localStorageRef ? localStorageRef.getItem(key) : null; } catch (e) { return null; } },
    setItem(key, value) { try { if (localStorageRef) localStorageRef.setItem(key, value); } catch (e) { /* storage disabled */ } },
    removeItem(key) { try { if (localStorageRef) localStorageRef.removeItem(key); } catch (e) { /* storage disabled */ } }
  };
  const storage = window.SudokuStorage.create(safeLocalStorage);
  let saveKey = storage.guestKey;
  const store = {
    read(key) { return key === 'soundOn' ? storage.settings.read() : storage.read(saveKey); },
    write(d, key) { return key === 'soundOn' ? storage.settings.write({ ...storage.settings.read(), soundOn: d }) : storage.write(d, saveKey); }
  };
  let saved = store.read();
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  let unlocked = clamp(saved.unlocked || 1, 1, N);
  let completed = new Set(Array.isArray(saved.completed) ? saved.completed.filter(x => x >= 1 && x <= N) : []);
  let level = clamp(saved.level || 1, 1, unlocked);
  let best = (saved.best && typeof saved.best === 'object') ? saved.best : {};
  let challenge = !!saved.challenge;

  let board = [], given = [], notes = [], selected = -1, noteMode = false, history = [], redoStack = [], seconds = 0, timerId = null, sayTimer = null, playAcc = 0, playStart = 0;
  let hintCount = 0, errorCount = 0;
  let solution = [];
  let autoNotes = storage.settings.read().autoNotes !== false;

  // ===== 每日挑战（dailyMode 复用棋盘，不写 saved.boards / 不占 completed） =====
  const DAILY_KEY = 'quiet-sudoku-daily';
  const dailyStore = {
    key() { return storage.dailyKey(saveKey); },
    read() {
      if (saveKey === storage.guestKey) return {};
      try {
        const key = this.key();
        let raw = localStorage.getItem(key);
        if (raw === null) {
          raw = localStorage.getItem(DAILY_KEY);
          if (raw !== null) {
            let legacy = {};
            try { legacy = JSON.parse(raw) || {}; } catch (e) { legacy = {}; }
            const accept = window.confirm('发现此设备旧版的每日挑战进度。是否迁入当前存档？');
            if (accept) { localStorage.setItem(key, raw); localStorage.removeItem(DAILY_KEY); }
            else return {};
          }
        }
        return JSON.parse(raw || '{}');
      } catch { return {}; }
    },
    write(d) {
      if (saveKey === storage.guestKey) return;
      try { localStorage.setItem(this.key(), JSON.stringify(d)); } catch { /* 禁用时不保存 */ }
    }
  };
  let dailyMode = false, dailyData = null, dailyDone = false, dailySavedDate = '';
  let dailyReview = false;
  let quickMode = false;
  // 服务端尝试（幂等结算）：首次操作时调用 game/start 拿 attempt_key
  let attemptKey = '';
  let attemptStartP = null;
  let gameGeneration = 0;
  function resetGameAttempt() {
    gameGeneration++;
    attemptKey = ''; attemptStartP = null;
  }
  let dailyAttemptKey = '';
  let dailyAttemptStartP = null;
  function ensureAttemptStarted() {
    if (!currentUser || quickMode) return Promise.resolve(null);
    if (dailyMode) {
      if (dailyAttemptKey) return Promise.resolve(dailyAttemptKey);
      if (!dailyAttemptStartP) {
        const generation = gameGeneration, owner = currentUser;
        dailyAttemptStartP = apiCall('daily/start', 'POST', {})
          .then(d => {
            if (generation !== gameGeneration || owner !== currentUser || !dailyMode) return null;
            dailyAttemptKey = d.attempt_key; return dailyAttemptKey;
          })
          .catch(e => { if (generation === gameGeneration && owner === currentUser) dailyAttemptStartP = null; throw e; });
      }
      return dailyAttemptStartP;
    }
    if (attemptKey) return Promise.resolve(attemptKey);
    if (!attemptStartP) {
      const generation = gameGeneration, owner = currentUser, startLevel = level;
      attemptStartP = apiCall('game/start', 'POST', { level })
        .then(d => {
          if (generation !== gameGeneration || owner !== currentUser || startLevel !== level) return null;
          attemptKey = d.attempt_key; return attemptKey;
        })
        .catch(e => { if (generation === gameGeneration && owner === currentUser) attemptStartP = null; throw e; });
    }
    return attemptStartP;
  }

  const $ = id => document.getElementById(id);
  const boardEl = $('board');

  // ===== 账号 & 云同步（阶段二） =====
  const API_BASE = '/api/index.php?r=';
  const TOKEN_KEY = 'sudoku_token';
  const tokenGet = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
  const tokenSet = t => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* 隐私模式忽略 */ } };
  let currentUser = null;
  let leaderScope = 'all';
  let leaderPeriod = 'all';
  const cellsToStr = a => a.map(x => x | 0).join('');
  const notesToObj = n => { const o = {}; for (let i = 0; i < n.length; i++) { const s = n[i]; const arr = (s instanceof Set) ? [...s] : (Array.isArray(s) ? s : []); if (arr.length) o[i] = arr; } return o; };
  const strToCells = s => String(s || '').split('').map(x => { x = +x; return (x >= 0 && x <= SIZE) ? x : 0; });
  const objToNotes = o => { const a = Array.from({ length: CELLS }, () => []); if (o && typeof o === 'object') for (const k in o) if (/^(0|[1-9][0-9]*)$/.test(k) && +k < CELLS && Array.isArray(o[k])) a[k] = o[k].filter(x => x >= 1 && x <= SIZE); return a; };
  async function apiCall(route, method, data) {
    const requestSize = modeSize, offset = MODES.config(requestSize).offset;
    const originalRoute = route;
    route = route.replace(/^(progress\/)(\d+)/, (_, prefix, lv) => prefix + (+lv + offset));
    if (/^leaderboard(?:\/friends)?&/.test(route)) route = route.replace(/(&level=)(\d+)/, (_, prefix, lv) => prefix + (+lv + offset));
    if (route === 'me/stats' || route === 'profile') route += '&size=' + requestSize;
    if (/^game\//.test(route) && data && data.level) data = { ...data, level: data.level + offset };
    const headers = { 'Content-Type': 'application/json' };
    const t = tokenGet();
    if (t) headers.Authorization = 'Bearer ' + t;
    const opts = { method: method || 'GET', headers };
    if (data !== undefined && data !== null) opts.body = JSON.stringify(data);
    const res = await fetch(API_BASE + route, opts);
    let json = null;
    try { json = await res.json(); } catch { /* 空响应 */ }
    if (!json) { const e = new Error('网络异常或服务器无响应'); e.status = 0; throw e; }
    if (!json.ok) {
      const e = new Error(json.error || '请求失败');
      e.status = res.status;
      e.extra = json.extra; // 409 冲突时附带最新云端记录
      throw e;
    }
    const result = json.data;
    if (originalRoute === 'progress') {
      result.progress = Object.fromEntries(Object.entries(result.progress || {}).filter(([key]) => +key > offset && +key <= offset + 100).map(([key, value]) => [+key - offset, value]));
    }
    if (originalRoute === 'me/stats') {
      result.completedLevels = (result.completedLevels || []).map(lv => lv - offset);
      result.bestByLevel = Object.fromEntries(Object.entries(result.bestByLevel || {}).map(([key, value]) => [+key - offset, value]));
    }
    return result;
  }

  const fmt = s => String((s / 60) | 0).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  const difficulty = l => ['入门', '入门', '简单', '简单', '中等', '中等', '困难', '困难', '挑战', '挑战'][Math.min(9, Math.floor((l - 1) / 10))];

  function persist() {
    if (saveKey === storage.guestKey) return; // 游客试玩仅保留当前页面内存状态。
    store.write({ unlocked, completed: [...completed], level, boards: saved.boards || {}, challenge, best });
  }
  function activateUserStorage(user) {
    const uid = user && (user.id || user.uid);
    if (!uid) return false;
    const nextKey = storage.userKey(uid, modeSize);
    if (saveKey === nextKey) return false;
    guestModes.clear();
    const active = storage.activate(uid, modeSize);
    saveKey = active.key;
    saved = active.data;
    unlocked = clamp(saved.unlocked || 1, 1, N);
    completed = new Set(Array.isArray(saved.completed) ? saved.completed.filter(x => x >= 1 && x <= N) : []);
    level = clamp(saved.level || 1, 1, unlocked);
    best = (saved.best && typeof saved.best === 'object') ? saved.best : {};
    challenge = !!saved.challenge;
    saved.boards = saved.boards || {};
    render();
    loadLevel(level);
    return true;
  }
  function activateGuestStorage() {
    if (saveKey === storage.guestKey) return;
    guestModes.clear();
    saveKey = storage.guestKey;
    saved = store.read();
    unlocked = clamp(saved.unlocked || 1, 1, N);
    completed = new Set(Array.isArray(saved.completed) ? saved.completed.filter(x => x >= 1 && x <= N) : []);
    level = clamp(saved.level || 1, 1, unlocked);
    best = (saved.best && typeof saved.best === 'object') ? saved.best : {};
    challenge = !!saved.challenge;
    saved.boards = saved.boards || {};
    render();
    loadLevel(level);
  }
  function saveGame() {
    if (quickMode) return;
    if (dailyMode) { saveDailyLocal(); return; }
    saved.boards = saved.boards || {};
    const prev = saved.boards[level] || {};
    saved.boards[level] = { cells: board.slice(), notes: notes.map(s => [...s]), seconds, ts: Math.max(Date.now(), (Number(prev.ts) || 0) + 1), revision: prev.revision || 0, pending: !!currentUser, conflicted: !!prev.conflicted };
    persist();
    queuePush();
  }

  function switchMode(size, sync = true) {
    if (![4, 6, 9].includes(size) || size === modeSize) return;
    if (board.length) saveGame();
    if (currentUser && navigator.onLine !== false) {
      Object.keys(saved.boards || {}).filter(key => saved.boards[key].pending && !saved.boards[key].conflicted)
        .forEach(key => pushSavedBoard(+key).catch(() => {}));
    }
    if (!currentUser) guestModes.set(modeSize, { unlocked, completed: [...completed], level, boards: saved.boards || {}, challenge, best });
    clearInterval(timerId); timerId = null; playStart = 0;
    clearTimeout(pushTimer);
    progressSyncGeneration++;
    modeEpoch++;
    modeSize = size;
    const config = MODES.config(size);
    SIZE = size; BH = config.rows; BW = config.cols; CELLS = size * size;
    DATA = size === 9 ? window.SUDOKU_DATA : window.SUDOKU_MODE_DATA[size];
    saveKey = currentUser ? storage.userKey(currentUser.id || currentUser.uid, size) : storage.guestKey;
    saved = currentUser ? store.read() : guestModes.get(size) || {};
    unlocked = clamp(saved.unlocked || 1, 1, N);
    completed = new Set(saved.completed || []);
    level = clamp(saved.level || 1, 1, unlocked);
    best = saved.best || {}; challenge = !!saved.challenge;
    $('challenge').checked = challenge;
    saved.boards = saved.boards || {};
    $('overlay').classList.remove('show');
    shareCtx = null;
    loadLevel(level);
    if (currentUser && sync) syncProgress().then(changed => { if (modeSize === size && changed) loadLevel(level); });
  }

  function loadLevel(l) {
    document.body.classList.remove('daily-review-mode');
    dailyMode = false; dailyData = null; dailyDone = false; dailySavedDate = '';
    dailyReview = false;
    quickMode = false;
    resetGameAttempt(); // 新关卡重置服务端尝试
    dailyAttemptKey = ''; dailyAttemptStartP = null;
    $('modal-title').textContent = '恭喜完成本关！';
    $('modal-replay').style.display = '';
    $('modal-share').style.display = 'none';
    $('modal-next').textContent = '下一关 ›';
    level = clamp(l, 1, N);
    const d = DATA[level - 1];
    const clue = d ? d.c.split('').map(Number) : [];
    solution = [];
    const st = saved.boards ? saved.boards[level] : null;
    const cb = st && st.cells;
    board = (Array.isArray(cb) && cb.length === CELLS && cb.every(x => x >= 0 && x <= SIZE)) ? cb.slice() : clue.slice();
    given = clue.map(x => x > 0);
    const nb = st && st.notes;
    notes = Array.from({ length: CELLS }, (_, i) => Array.isArray(nb && nb[i]) ? new Set(nb[i].filter(x => x >= 1 && x <= SIZE)) : new Set());
    history = []; selected = -1;
    redoStack = []; hintCount = 0; errorCount = 0;
    seconds = Math.min(1e5, Math.max(0, (st && st.seconds) | 0));
    noteMode = false;
    $('notes').classList.remove('active');
    persist(); render();
    // 进入关卡不立即计时，首次操作（填数）才开始
    playAcc = seconds * 1000;
    playStart = 0;
    updateTimer();
    loadLeaderboard(level);
  }

  function startTimer() {
    clearInterval(timerId);
    playAcc = seconds * 1000;
    playStart = Date.now();
    updateTimer();
    timerId = setInterval(() => { updateTimer(); if (seconds > 0 && seconds % 5 === 0) saveGame(); }, 1000);
  }
  function updateTimer() {
    seconds = Math.min(1e5, Math.floor((playAcc + (playStart ? Date.now() - playStart : 0)) / 1000));
    $('timer').textContent = fmt(seconds);
  }
  function pauseTimer() {
    // Signed-in ranked attempts use server wall-clock time; keep the UI clock consistent while backgrounded.
    if (currentUser && !quickMode) return;
    if (!timerId || !playStart) return;
    playAcc += Date.now() - playStart;
    playStart = 0;
    updateTimer();
  }
  function resumeTimer() {
    if (!timerId || playStart) return;
    playStart = Date.now();
    updateTimer();
  }

  function render() {
    document.querySelectorAll('[data-mode-size]').forEach(button => {
      const active = +button.dataset.modeSize === modeSize;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    $('mode-rules').textContent = '数字 1～' + SIZE + '，每行、每列和每个 ' + BH + '×' + BW + ' 宫内不重复';
    if (quickMode) {
      $('level-top').textContent = '快速';
      $('title').textContent = '快速对局';
      $('difficulty').textContent = '随机练习';
    } else if (dailyMode && dailyData) {
      $('level-top').textContent = '每日';
      $('title').textContent = '今日挑战';
      $('difficulty').textContent = '每日一题';
    } else {
      $('level-top').textContent = String(level).padStart(2, '0');
      $('title').textContent = labels[Math.min(9, Math.floor((level - 1) / 10))];
      $('difficulty').textContent = difficulty(level);
    }
    $('completed').textContent = completed.size;
    $('progress-text').textContent = completed.size + ' / ' + N;
    $('progress-bar').style.width = completed.size + '%';
    $('best').textContent = best[level] ? ('本关最佳 ' + fmt(best[level])) : '';

    paintBoard();

    renderNumbers();
    renderLevels();
    renderLeaderStats();
    renderChapters();
    renderSyncStatus();
  }

  function renderLeaderStats() {
    const box = $('leader-stats');
    if (!box) return;
    $('ls-completed').textContent = completed.size;
    $('ls-best').textContent = best[level] ? fmt(best[level]) : '--';
    $('ls-unlocked').textContent = unlocked;
  }

  function renderChapters() {
    const root = $('chapter-list');
    if (!root) return;
    root.innerHTML = '';
    for (let c = 0; c < 10; c++) {
      const start = c * 10 + 1;
      let done = 0;
      for (let i = start; i < start + 10; i++) if (completed.has(i)) done++;
      const name = document.createElement('span');
      name.className = 'ch-name';
      name.textContent = labels[c];
      const bar = document.createElement('span');
      bar.className = 'ch-bar';
      const fill = document.createElement('i');
      fill.style.width = (done * 10) + '%';
      bar.append(fill);
      const cnt = document.createElement('span');
      cnt.className = 'ch-count';
      cnt.textContent = done + '/10';
      const row = document.createElement('div');
      row.className = 'ch-row';
      row.append(name, bar, cnt);
      root.append(row);
    }
  }

  let cellEls = [];
  let boardBuilt = false;
  let numEls = [], levelEls = [];
  function buildBoard() {
    boardEl.innerHTML = '';
    boardEl.style.setProperty('--size', SIZE);
    boardEl.style.setProperty('--note-cols', BW);
    boardEl.style.setProperty('--note-rows', BH);
    boardEl.dataset.size = SIZE;
    boardEl.setAttribute('aria-label', SIZE + '×' + SIZE + ' 数独棋盘');
    cellEls = [];
    for (let i = 0; i < CELLS; i++) {
      const b = document.createElement('button');
      b.className = 'cell';
      b.setAttribute('role', 'gridcell');
      b.onclick = () => { selected = i; sfx('select'); paintBoard(); };
      boardEl.append(b);
      cellEls[i] = b;
    }
    boardBuilt = true;
  }
  function paintCell(i) {
    const b = cellEls[i], r = (i / SIZE) | 0, c = i % SIZE, v = board[i];
    b.className = 'cell';
    if ((c + 1) % BW === 0 && c < SIZE - 1) b.classList.add('box-right');
    if ((r + 1) % BH === 0 && r < SIZE - 1) b.classList.add('box-bottom');
    if (c === SIZE - 1) b.classList.add('edge-right');
    if (r === SIZE - 1) b.classList.add('edge-bottom');
    b.setAttribute('aria-label', `第${r + 1}行第${c + 1}列${v ? '，' + v : ''}`);
    if (given[i]) b.classList.add('given');
    if (selected >= 0) {
      const sr = (selected / SIZE) | 0, sc = selected % SIZE;
      if (i === selected) b.classList.add('selected');
      else if (r === sr || c === sc || ((r / BH | 0) === (sr / BH | 0) && (c / BW | 0) === (sc / BW | 0))) b.classList.add('related');
      const selVal = board[selected];
      if (selVal && v === selVal && i !== selected) b.classList.add('same');
    }
    b.textContent = v || '';
    if (!v && notes[i] && notes[i].size) {
      const box = document.createElement('span');
      box.className = 'notes';
      for (let d = 1; d <= SIZE; d++) { const s = document.createElement('span'); s.textContent = notes[i].has(d) ? d : ''; box.append(s); }
      b.append(box);
    } else if (v) {
      if (!challenge && !given[i] && duplicate(i, v)) b.classList.add('conflict');
    }
  }
  function paintBoard() {
    if (!boardBuilt || cellEls.length !== CELLS) buildBoard();
    for (let i = 0; i < CELLS; i++) paintCell(i);
  }

  function renderNumbers() {
    const nums = $('numbers');
    nums.style.setProperty('--num-cols', SIZE === 9 ? 5 : SIZE);
    if (numEls.length !== SIZE + 1) {
      nums.innerHTML = '';
      numEls = [];
      for (let d = 1; d <= SIZE; d++) {
        const btn = document.createElement('button');
        btn.className = 'num';
        const digit = document.createElement('span'); digit.textContent = d;
        const count = document.createElement('small'); count.className = 'num-count';
        btn.append(digit, count);
        btn.onclick = () => enter(d);
        nums.append(btn);
        numEls[d] = btn;
      }
    }
    for (let d = 1; d <= SIZE; d++) {
      const remaining = Math.max(0, SIZE - board.filter(x => x === d).length);
      numEls[d].querySelector('.num-count').textContent = '余 ' + remaining;
      numEls[d].setAttribute('aria-label', '数字 ' + d + '，剩余 ' + remaining + ' 个');
      numEls[d].classList.toggle('exhausted', remaining === 0);
      numEls[d].disabled = dailyReview;
    }
  }

  function duplicate(i, v) {
    const r = (i / SIZE) | 0, c = i % SIZE;
    for (let k = 0; k < SIZE; k++) if ((k !== c && board[r * SIZE + k] === v) || (k !== r && board[k * SIZE + c] === v)) return true;
    const br = (r / BH) | 0, bc = (c / BW) | 0;
    for (let y = br * BH; y < br * BH + BH; y++) for (let x = bc * BW; x < bc * BW + BW; x++) if ((y !== r || x !== c) && board[y * SIZE + x] === v) return true;
    return false;
  }

  function checkComplete() {
    if (!board.every(x => x >= 1 && x <= SIZE)) return false;
    if (dailyMode) settleDaily(seconds);
    else if (quickMode) {
      if (board.every((value, i) => value === solution[i])) win();
      else say('棋盘有误，请检查后再试');
    } else if (currentUser) settleComplete(seconds);
    else if (board.every((value, i) => !duplicate(i, value))) win();
    else say('棋盘有误，请检查后再试');
    return true;
  }

  function enter(d) {
    if (dailyReview) { say('历史回顾为只读模式'); return; }
    if (selected < 0 || given[selected] || !Number.isInteger(d) || d < 1 || d > SIZE) return;
    if (!playStart) startTimer(); // 首次操作（填数/笔记）才开始计时
    if (currentUser) ensureAttemptStarted().catch(() => { /* 启动失败不阻塞本地操作，结算时再试 */ });
    history.push({ board: board.slice(), notes: notes.map(s => new Set(s)) });
    redoStack = [];
    if (noteMode) {
      if (notes[selected].has(d)) notes[selected].delete(d); else notes[selected].add(d);
      sfx('note');
    } else {
      board[selected] = d; notes[selected].clear();
      cleanPeerNotes(selected, d);
      const conflict = duplicate(selected, d);
      if (conflict) errorCount++;
      if (checkComplete()) { saveGame(); render(); return; }
      const left = board.filter(x => !x).length;
      sfx(conflict && !challenge ? 'wrong' : 'place');
      say(challenge ? '已填入 ' + d : '还剩 ' + left + ' 格');
    }
    saveGame(); render();
  }

  function cleanPeerNotes(cell, digit) {
    if (!autoNotes) return;
    const row = Math.floor(cell / SIZE), col = cell % SIZE;
    for (let i = 0; i < CELLS; i++) {
      const r = Math.floor(i / SIZE), c = i % SIZE;
      if (!board[i] && (r === row || c === col || (Math.floor(r / BH) === Math.floor(row / BH) && Math.floor(c / BW) === Math.floor(col / BW)))) notes[i].delete(digit);
    }
  }

  function erase() {
    if (dailyReview) { say('历史回顾为只读模式'); return; }
    if (selected < 0 || given[selected]) return;
    history.push({ board: board.slice(), notes: notes.map(s => new Set(s)) });
    redoStack = [];
    board[selected] = 0; notes[selected].clear();
    sfx('erase');
    saveGame(); render();
  }

  function snapshot() { return { board: board.slice(), notes: notes.map(s => new Set(s)) }; }
  function applySnapshot(h) { board = h.board.slice(); notes = h.notes.map(s => new Set(s)); saveGame(); render(); }
  function undoMove() {
    if (dailyReview) { say('历史回顾为只读模式'); return; }
    const h = history.pop();
    if (!h) { say('暂无可撤销操作'); return; }
    redoStack.push(snapshot());
    if (redoStack.length > 200) redoStack.shift();
    applySnapshot(h);
  }
  function redoMove() {
    if (dailyReview) { say('历史回顾为只读模式'); return; }
    const h = redoStack.pop();
    if (!h) { say('暂无可重做操作'); return; }
    history.push(snapshot());
    applySnapshot(h);
  }

  function reviewLine(t) {
    const blanks = given.filter(v => !v).length || 1;
    const avg = Math.max(1, Math.round((t || 0) / blanks));
    return '提示 ' + hintCount + ' 次 · 冲突 ' + errorCount + ' 次 · 平均每格 ' + avg + ' 秒';
  }

  function win(result) {
    sfx('win');
    if (quickMode) { updateTimer(); const t = seconds; clearInterval(timerId); timerId = null; playStart = 0; quickWin(t); return; }
    if (dailyMode) { dailyWin(); return; }
    updateTimer();
    completed.add(level);
    unlocked = Math.max(unlocked, Math.min(N, level + 1));
    const t = result ? result.seconds : seconds, prev = best[level];
    const isRecord = result ? !!result.isRecord : !prev || t < prev;
    if (result) { if (result.bestSeconds) best[level] = result.bestSeconds; }
    else if (isRecord) best[level] = t;
    saveGame();
    clearInterval(timerId); timerId = null;
    playStart = 0; // 完成停表
    $('modal-time').textContent = fmt(t);
    $('modal-best').textContent = result && result.usedHint ? '提示局不计入最佳' : isRecord ? '新纪录！' : fmt(result ? result.bestSeconds : prev);
    $('modal-review').textContent = reviewLine(t);
    $('modal-record').style.display = isRecord ? 'inline-block' : 'none';
    $('modal-gain').style.display = 'none';
    shareCtx = { size: modeSize, mode: 'level', level, seconds: t, isRecord };
    $('modal-share').style.display = '';
    $('overlay').classList.add('show');
    render();
  }

  function say(text) {
    $('message').textContent = text;
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { if ($('message').textContent === text) $('message').textContent = ''; }, 6000);
  }

  function renderLevels() {
    const root = $('levels');
    if (!levelEls.length) {
      root.innerHTML = '';
      levelEls = [];
      for (let i = 1; i <= N; i++) {
        const b = document.createElement('button');
        const num = document.createElement('span');
        num.className = 'lvl-num';
        num.textContent = i;
        b.append(num);
        b.onclick = () => loadLevel(i);
        root.append(b);
        levelEls[i] = b;
      }
    }
    for (let i = 1; i <= N; i++) {
      const b = levelEls[i];
      b.className = 'level' + (i === level ? ' current' : '') + (completed.has(i) ? ' done' : '') + (i > unlocked ? ' locked' : '');
      let mini = b.querySelector('.best-mini');
      if (best[i]) {
        if (!mini) { mini = document.createElement('small'); mini.className = 'best-mini'; b.append(mini); }
        mini.textContent = fmt(best[i]);
      } else if (mini) {
        mini.remove();
      }
      b.title = `第 ${i} 关 · ${difficulty(i)}${best[i] ? ' · 最佳 ' + fmt(best[i]) : ''}`;
      b.disabled = i > unlocked;
    }
  }

  // 事件绑定
  $('undo').onclick = undoMove;
  $('redo').onclick = redoMove;
  $('restart').onclick = () => {
    if (quickMode) { startQuick(); say('已重新生成快速对局'); return; }
    if (dailyMode) { dailyStore.write({}); loadDaily(); say('今日挑战已重新开始'); return; }
    if (saved.boards) delete saved.boards[level];
    clearInterval(timerId); timerId = null; playAcc = 0; playStart = 0;
    loadLevel(level);
    say('已重新开始第 ' + level + ' 关');
  };
  $('erase').onclick = erase;
  $('notes').onclick = () => { noteMode = !noteMode; $('notes').classList.toggle('active', noteMode); say(noteMode ? '笔记模式已开启' : '笔记模式已关闭'); };
  $('auto-notes').checked = autoNotes;
  $('auto-notes').onchange = e => {
    autoNotes = e.target.checked;
    storage.settings.write({ ...storage.settings.read(), autoNotes });
    say(autoNotes ? '智能笔记已开启：填数时清理关联候选' : '智能笔记已关闭');
  };
  $('hint').onclick = async () => {
    if (dailyReview) return;
    if (dailyMode) { say('每日挑战不提供答案提示，请依据行、列和宫自行推理'); return; }
    if (selected < 0 || given[selected]) { say('先选中一个空格'); return; }
    if (quickMode) {
      history.push(snapshot());
      board[selected] = solution[selected]; notes[selected].clear();
      cleanPeerNotes(selected, board[selected]);
      hintCount++; redoStack = [];
      sfx('hint'); saveGame(); render(); if (!checkComplete()) say('已填入一个正确数字'); return;
    }
    if (!currentUser) { say('请登录后使用提示'); openAuth('login'); return; }
    const generation = gameGeneration, owner = currentUser, hintLevel = level, cell = selected, original = board[selected];
    try {
      const key = await ensureAttemptStarted();
      if (!key || generation !== gameGeneration || owner !== currentUser) return;
      const d = await apiCall('game/hint', 'POST', { level: hintLevel, attempt_key: key, cell });
      if (generation !== gameGeneration || owner !== currentUser) return;
      if (board[cell] !== original) { say('提示已使用，但该格已修改，本局不计入排行榜'); return; }
      history.push(snapshot());
      board[cell] = d.value; notes[cell].clear();
      cleanPeerNotes(cell, d.value);
      hintCount++; redoStack = [];
      sfx('hint'); saveGame(); render(); if (!checkComplete()) say('已填入一个正确数字，本局不计入排行榜');
    } catch (e) { if (generation === gameGeneration && owner === currentUser) say('提示失败：' + (e.message || '请检查网络')); }
  };
  $('continue').onclick = () => loadLevel(level);
  $('daily-btn').onclick = () => loadDaily();

  // 挑战模式开关
  const chk = $('challenge');
  if (chk) {
    chk.checked = challenge;
    chk.addEventListener('change', e => { challenge = e.target.checked; persist(); render(); say(challenge ? '挑战模式已开启：不提示对错' : '挑战模式已关闭'); });
  }

  // 弹窗按钮
  const overlay = $('overlay');
  $('modal-next').onclick = () => { overlay.classList.remove('show'); if (quickMode) { loadLevel(level); return; } if (dailyMode) { loadLevel(level); return; } if (level < N) loadLevel(level + 1); else say('已是最后一关'); };
  $('modal-replay').onclick = () => { overlay.classList.remove('show'); if (quickMode) { loadLevel(level); return; } if (dailyMode) { loadLevel(level); return; } if (saved.boards) delete saved.boards[level]; loadLevel(level); };
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.classList.remove('show'); });

  // 输入控件与所有弹窗独立处理键盘，避免输入账号信息时修改棋盘。
  function gameKeyBlocked(e) {
    const target = e.target;
    return !!((target && (target.isContentEditable || (typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))))
      || document.querySelector('.overlay.show, .auth-overlay.show'));
  }

  // 键盘
  document.addEventListener('keydown', e => {
    if (overlay.classList.contains('show')) { if (e.key === 'Escape') overlay.classList.remove('show'); return; }
    if (gameKeyBlocked(e) || e.isComposing || e.defaultPrevented) return;
    if (e.altKey) return;
    if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || e.key === 'Y')) { e.preventDefault(); redoMove(); return; }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); redoMove(); return; }
    if ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); undoMove(); return; }
    if (e.ctrlKey || e.metaKey) return;
    if (e.key >= '1' && e.key <= String(SIZE)) { enter(+e.key); return; }
    if (e.key === 'Backspace' || e.key === 'Delete') { erase(); return; }
    if (selected >= 0 && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      let r = (selected / SIZE) | 0, c = selected % SIZE;
      if (e.key === 'ArrowUp') r = (r + SIZE - 1) % SIZE;
      if (e.key === 'ArrowDown') r = (r + 1) % SIZE;
      if (e.key === 'ArrowLeft') c = (c + SIZE - 1) % SIZE;
      if (e.key === 'ArrowRight') c = (c + 1) % SIZE;
      selected = r * SIZE + c; render();
    }
  });

  // 页面隐藏/卸载：暂停计时并保存；页面可见：恢复计时
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { pauseTimer(); saveGame(); }
    else resumeTimer();
  });
  window.addEventListener('pagehide', saveGame);

  // 深浅色主题：三态循环 跟随系统(auto) → 浅色(light) → 深色(dark)
  const THEME_KEY = 'quiet-sudoku-theme';
  const mqDark = window.matchMedia('(prefers-color-scheme: dark)');
  const themeBtn = $('theme');
  // 移动端部分浏览器（iOS 隐私模式/WebView）localStorage 可能抛错，须隔离，避免中断主题切换
  const themeGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const themeSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* 仅不持久化，本次仍可切换 */ } };
  function applyTheme() {
    const mode = themeGet(THEME_KEY) || 'auto'; // 默认跟随系统
    const dark = mode === 'auto' ? mqDark.matches : mode === 'dark';
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.classList.toggle('light', !dark);
    if (themeBtn) {
      themeBtn.textContent = mode === 'auto' ? '🌗' : (mode === 'dark' ? '🌙' : '☀️');
      themeBtn.setAttribute('aria-pressed', dark);
      themeBtn.title = mode === 'auto' ? '主题：跟随系统' : (mode === 'dark' ? '主题：深色' : '主题：浅色');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#1c211d' : '#f5f6f3');
  }
  if (themeBtn) {
    themeBtn.onclick = () => {
      const cur = themeGet(THEME_KEY) || 'auto';
      const next = cur === 'auto' ? 'light' : (cur === 'light' ? 'dark' : 'auto');
      themeSet(THEME_KEY, next);
      applyTheme();
      say(next === 'auto' ? '🌗 主题：跟随系统' : (next === 'dark' ? '🌙 主题：深色' : '☀️ 主题：浅色'));
    };
    const onSchemeChange = () => { const m = themeGet(THEME_KEY) || 'auto'; if (m === 'auto') applyTheme(); };
    if (mqDark.addEventListener) mqDark.addEventListener('change', onSchemeChange);
    else if (mqDark.addListener) mqDark.addListener(onSchemeChange); // 旧 iOS Safari 兼容
  }
  applyTheme();

  // ===== 账号 & 云同步：UI 绑定与初始化（阶段二） =====
  let pushTimer = null;

  // ===== 等级 & 勋章（阶段三/四） =====
  const TITLES = ['晨间新手', '轻松起步', '数字漫步', '午后片刻', '静心推理', '思路交汇', '专注时分', '层层深入', '终极挑战', '大师之路'];
  const titleFor = lv => TITLES[Math.min(9, Math.floor(((lv || 1) - 1) / 10))];
  const ACH_ICON = { progress: '🏆', speed: '⚡', persistence: '⏳', challenge: '⛰️', daily: '📅' };
  const ACH_CODE_ICON = { prog_1: '🏆', prog_10: '🥉', prog_25: '🥈', prog_50: '🥇', prog_100: '💎', speed_60: '⚡', speed_30: '💨', persist_1h: '⏳', persist_10h: '⏰', chal_hard: '⛰️', daily_7: '📅' };
  const achIcon = a => a.icon || ACH_CODE_ICON[a.code] || ACH_ICON[a.category] || '🎖️';
  let achList = [];

  function toast(text) {
    const box = document.createElement('div');
    box.className = 'toast';
    box.textContent = text;
    $('toasts').append(box);
    setTimeout(() => box.classList.add('show'), 10);
    setTimeout(() => { box.classList.remove('show'); setTimeout(() => box.remove(), 300); }, 3200);
  }

  function renderLevelCard(user) {
    if (!user) { $('level-card').style.display = 'none'; return; }
    $('level-card').style.display = '';
    const lv = user.level || 1;
    $('lv-num').textContent = lv;
    $('lv-title').textContent = titleFor(lv);
    const expNext = user.expNext || 100;
    const levelExp = (user.levelExp != null) ? user.levelExp : (user.exp || 0);
    const pct = expNext ? Math.min(100, Math.round(levelExp / expNext * 100)) : 0;
    $('lv-bar').style.width = pct + '%';
    $('lv-exp').textContent = levelExp + ' / ' + expNext;
  }

  function fmtSec(s) {
    s = Math.max(0, Math.floor(s || 0));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60), h = Math.floor(m / 60);
    if (h > 0) return h + 'h' + (m % 60 ? (m % 60) + 'm' : '');
    return m + 'm';
  }
  function achProgText(a) {
    const p = a.progress || 0, t = a.target || 0;
    if (a.category === 'progress') return '完成 ' + p + ' / ' + t + ' 关';
    if (a.category === 'speed') return '最快 ' + (p ? p + 's' : '--') + ' / ' + t + 's';
    if (a.category === 'persistence') return '累计 ' + fmtSec(p) + ' / ' + fmtSec(t);
    if (a.category === 'challenge') return '第 ' + p + ' 关 / 第 ' + t + ' 关';
    if (a.category === 'daily') return '连续 ' + p + ' / ' + t + ' 天';
    return p + ' / ' + t;
  }
  function achProgPct(a) {
    const p = a.progress || 0, t = a.target || 0;
    if (!t) return 0;
    if (a.category === 'speed') return Math.min(100, Math.max(0, Math.round((1 - p / t) * 100)));
    return Math.min(100, Math.round(p / t * 100));
  }
  function renderAchievements(list) {
    const head = $('ach-head'), wall = $('ach-wall');
    if (!currentUser || !list || !list.length) { head.style.display = 'none'; wall.style.display = 'none'; return; }
    head.style.display = '';
    wall.style.display = '';
    const unlockedCount = list.filter(a => a.unlocked).length;
    $('ach-count').textContent = unlockedCount + ' / ' + list.length;
    wall.innerHTML = '';
    list.forEach(a => {
      const b = document.createElement('button');
      b.className = 'ach' + (a.unlocked ? ' unlocked' : '');
      b.setAttribute('data-cat', a.category || '');
      b.title = a.name + (a.unlocked ? '（已解锁）' : '（未解锁）') + '\n' + a.description + (a.points ? ' · +' + a.points + ' 经验' : '');
      const progHtml = a.unlocked
        ? '<span class="ach-tick">✓</span>'
        : '<span class="ach-bar"><i style="width:' + achProgPct(a) + '%"></i></span>'
          + '<span class="ach-prog">' + achProgText(a) + '</span>';
      b.innerHTML = '<span class="ach-icon">' + achIcon(a) + '</span>'
        + '<span class="ach-name">' + esc(a.name) + '</span>'
        + progHtml;
      wall.append(b);
    });
  }

  async function loadAchievements() {
    if (!currentUser) { renderAchievements([]); return; }
    try {
      achList = (await apiCall('achievements', 'GET')).achievements || [];
      renderAchievements(achList);
    } catch (e) { /* 网络忽略 */ }
  }

  // ===== 排行榜（阶段六） =====
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m])); }
  function fmtClock(s) {
    if (s == null) return '--';
    const m = Math.floor(s / 60), sec = s % 60;
    return (m < 10 ? '0' + m : '' + m) + ':' + (sec < 10 ? '0' + sec : '' + sec);
  }
  async function loadLeaderboard(lv) {
    const el = $('leader-list');
    if (!el) return;
    const cur = lv || level || 1, requestMode = modeSize;
    const intro = $('leader-intro');
    const friendsScope = leaderScope === 'friends';
    const periodLabel = leaderPeriod === 'week' ? '本周' : leaderPeriod === 'month' ? '本月' : '总榜';
    if (intro) intro.textContent = MODES.config(modeSize).name + ' · 第 ' + cur + ' 关 · ' + periodLabel + '最佳用时' + (friendsScope ? ' · 好友' : '');
    const uid = currentUser ? currentUser.id : -1;
    const rowHtml = (u, i, extraTag) => {
      const me = u.id === uid;
      const ava = avatarHtml(u);
      return '<div class="lb-row' + (me ? ' me' : '') + '">'
        + '<span class="lb-rank">' + (i + 1) + '</span>'
        + '<span class="lb-ava">' + ava + '</span>'
        + '<span class="lb-info"><span class="lb-name">' + esc(u.nickname || u.username) + (extraTag || '') + '</span>'
        + '<span class="lb-meta"><span>⏱ ' + fmtClock(u.best) + '</span></span></span>'
        + '</div>';
    };
    try {
      const route = (friendsScope ? 'leaderboard/friends' : 'leaderboard') + '&level=' + cur + '&limit=15&period=' + leaderPeriod;
      const d = await apiCall(route, 'GET');
      if (requestMode !== modeSize) return;
      const list = d.ranking || [];
      if (!list.length) {
        el.innerHTML = '<div class="leader-loading">' + (friendsScope ? '暂无好友上榜，先添加好友吧' : '暂无上榜用户') + '</div>';
        return;
      }
      let html = list.map((u, i) => rowHtml(u, i)).join('');
      // 当前用户不在 top 时固定显示底行，好友榜和全站榜保持一致
      if (d.my && d.my.rank) {
        html += '<div class="lb-sep">···</div>'
          + rowHtml(d.my, d.my.rank - 1, '<small class="lb-mytag">我的排名</small>');
      }
      el.innerHTML = html;
    } catch (e) {
      if (requestMode !== modeSize) return;
      el.innerHTML = '<div class="leader-loading">排行榜加载失败</div>';
    }
  }

  function setLeaderScope(scope) {
    if (scope === 'friends' && !currentUser) { say('请先登录查看好友榜'); return; }
    leaderScope = scope;
    const btns = $('leader-scope').querySelectorAll('button');
    for (const b of btns) b.classList.toggle('active', b.getAttribute('data-scope') === scope);
    loadLeaderboard();
  }

  function bindLeaderPeriod() {
    const root = $('leader-period');
    root.addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('[data-period]') : null;
      if (!btn) return;
      leaderPeriod = btn.getAttribute('data-period');
      root.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      loadLeaderboard();
    });
  }

  async function loadFriendList() {
    const root = $('friend-list');
    if (!currentUser) { root.innerHTML = '<div class="friend-empty">请先登录</div>'; return; }
    root.innerHTML = '<div class="friend-empty">加载中…</div>';
    try {
      const d = await apiCall('friends', 'GET');
      const renderPeople = (target, people, empty, action, label) => {
        if (!target) return;
        if (!people.length) { target.innerHTML = '<div class="friend-empty">' + empty + '</div>'; return; }
        target.innerHTML = people.map(f => '<div class="friend-item">'
        + '<span class="lb-ava">' + avatarHtml(f) + '</span>'
        + '<span class="fi-info"><span class="fi-name">' + esc(f.nickname || f.username) + '</span>'
        + '<span class="fi-meta">@' + esc(f.username) + (f.level ? ' · Lv.' + f.level : '') + '</span></span>'
        + '<button type="button" class="modal-btn ' + (action === 'remove' ? 'ghost' : 'primary') + '" data-fid="' + f.id + '" data-action="' + action + '">' + label + '</button>'
        + (action === 'accept' ? '<button type="button" class="modal-btn ghost" data-fid="' + f.id + '" data-action="reject">拒绝</button>' : '')
        + '</div>').join('');
      };
      renderPeople(root, d.friends || [], '还没有好友，发送或接受申请', 'remove', '移除');
      renderPeople($('friend-incoming'), d.incoming || [], '没有待处理申请', 'accept', '接受');
      renderPeople($('friend-outgoing'), d.outgoing || [], '没有已发送申请', 'cancel', '撤回');
    } catch (e) { root.innerHTML = '<div class="friend-empty">加载失败：' + esc(e.message) + '</div>'; }
  }

  function openFriends() {
    if (!currentUser) { say('请先登录后管理好友'); return; }
    $('friends-overlay').classList.add('show');
    loadFriendList();
  }

  async function addFriend() {
    const input = $('friend-username');
    const name = input.value.trim();
    if (!name) { say('请输入用户名'); return; }
    try {
      await apiCall('friends/add', 'POST', { username: name });
      input.value = '';
      loadFriendList();
      say('好友申请已发送');
    } catch (e) { say('添加失败：' + e.message); }
  }

  async function friendAction(action, fid) {
    try {
      const route = action === 'remove' ? 'friends/remove' : action === 'accept' ? 'friends/accept' : 'friends/reject';
      await apiCall(route, 'POST', { id: fid });
      loadFriendList();
      if (leaderScope === 'friends') loadLeaderboard();
      say(action === 'accept' ? '已成为好友' : action === 'remove' ? '已移除好友' : '申请已处理');
    } catch (e) { say('操作失败：' + e.message); }
  }

  // ===== 每日挑战（阶段七） =====
  function saveDailyLocal() {
    if (!dailyMode || !dailySavedDate) return;
    const ls = dailyStore.read();
    ls.date = dailySavedDate;
    ls.board = board.slice();
    ls.notes = notes.map(s => [...s]);
    ls.seconds = seconds;
    dailyStore.write(ls);
  }

  function updateDailyCard() {
    const badge = $('daily-badge'), dateEl = $('daily-date'), streakEl = $('daily-streak'), btn = $('daily-btn');
    if (!dailyData) return;
    if (dateEl) dateEl.textContent = dailyData.date;
    const solved = !!(dailyData.solved || dailyDone);
    if (badge) { badge.textContent = solved ? '已完成' : '未完成'; badge.classList.toggle('done', solved); }
    if (btn) btn.textContent = solved ? '今日已完成 · 重玩不计分' : '开始今日挑战';
    if (streakEl) streakEl.textContent = '🔥 连胜 ' + (dailyData.streak || 0) + ' 天';
  }

  // 轻量拉取：仅刷新侧边栏卡片状态（不进棋盘）
  async function loadDailyCard() {
    if (!currentUser) return;
    try {
      dailyData = await apiCall('daily', 'GET');
      dailyDone = !!dailyData.solved;
      updateDailyCard();
      const notice = $('daily-reminder');
      if (notice) notice.textContent = dailyDone ? '今日已完成 · 当前连胜 ' + (dailyData.streak || 0) + ' 天' : '今日尚未完成 · 当前连胜 ' + (dailyData.streak || 0) + ' 天';
    } catch (e) { /* 网络忽略，卡片保持默认 */ }
  }

  // 进入今日挑战：复用棋盘，题面来自每日接口，不写 saved.boards
  async function loadDaily() {
    if (!currentUser) { say('请先登录后参加今日挑战'); openAuth('login'); return; }
    switchMode(9, false);
    saveGame();
    resetGameAttempt();
    const dailyGeneration = gameGeneration;
    dailyAttemptKey = ''; dailyAttemptStartP = null;
    try {
      const d = await apiCall('daily', 'GET');
      if (dailyGeneration !== gameGeneration) return;
      resetGameAttempt();
      dailyReview = false;
      document.body.classList.remove('daily-review-mode');
      dailyData = d;
      dailyMode = true;
      quickMode = false;
      clearInterval(timerId); timerId = null;
      dailyDone = !!d.solved;
      dailySavedDate = d.date;
      solution = [];
      const clue = (d.cells || '').split('').map(Number);
      given = clue.map(x => x > 0);
      const ls = dailyStore.read();
      const sd = (ls && ls.date === d.date && Array.isArray(ls.board) && ls.board.length === 81) ? ls : null;
      board = sd ? sd.board.slice() : clue.slice();
      notes = Array.from({ length: 81 }, (_, i) => new Set(sd && Array.isArray(sd.notes && sd.notes[i]) ? sd.notes[i].filter(x => x >= 1 && x <= 9) : []));
      seconds = Math.min(1e5, Math.max(0, (sd && sd.seconds) | 0));
      history = []; selected = -1; noteMode = false;
      redoStack = []; hintCount = 0; errorCount = 0;
      $('notes').classList.remove('active');
      playAcc = seconds * 1000; playStart = 0;
      updateTimer();
      render();
      updateDailyCard();
      if (d.solved) say('今日挑战已完成，用时 ' + fmt(d.solved.seconds));
      else say('今日挑战：每天全球同题，完成后计经验');
    } catch (e) {
      say('今日挑战加载失败：' + (e.message || '网络异常'));
    }
  }

  async function reviewDailyPuzzle(date) {
    if (!currentUser) { say('登录后可回顾每日题目'); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
    switchMode(9, false);
    saveGame();
    resetGameAttempt();
    const reviewGeneration = gameGeneration;
    try {
      const d = await apiCall('daily/puzzle&date=' + encodeURIComponent(date), 'GET');
      if (reviewGeneration !== gameGeneration) return;
      resetGameAttempt();
      dailyData = { date: date, solved: true };
      dailyMode = true; dailyReview = true; quickMode = false; dailyDone = true;
      dailySavedDate = '';
      board = (d.cells || '').split('').map(Number);
      solution = (d.cells || '').split('').map(Number);
      given = board.map(() => true);
      notes = Array.from({ length: 81 }, () => new Set());
      history = []; selected = -1; seconds = 0; playAcc = 0; playStart = 0;
      redoStack = []; hintCount = 0; errorCount = 0;
      clearInterval(timerId); timerId = null;
      $('modal-title').textContent = '每日题目回顾';
      $('modal-replay').style.display = 'none';
      $('modal-next').textContent = '返回闯关 ›';
      $('modal-share').style.display = 'none';
      document.body.classList.add('daily-review-mode');
      render(); updateTimer();
      say(date + ' · 只读回顾，不计时、不计分');
      const bd = document.querySelector('.board');
      if (bd && bd.scrollIntoView) bd.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) { say('题目回顾失败：' + e.message); }
  }

  async function dailyWin() {
    updateTimer();
    const t = seconds;
    dailyDone = true;
    saveDailyLocal();
    clearInterval(timerId); timerId = null; playStart = 0; // 完成停表
    $('modal-title').textContent = '今日挑战完成！';
    $('modal-replay').style.display = 'none';
    $('modal-next').textContent = '返回闯关 ›';
    $('modal-time').textContent = fmt(t);
    $('modal-best').textContent = '每日限定';
    $('modal-review').textContent = reviewLine(t);
    $('modal-record').style.display = 'none';
    $('modal-gain').style.display = 'none';
    shareCtx = { size: modeSize, mode: 'daily', seconds: t, isRecord: false };
    $('modal-share').style.display = '';
    $('overlay').classList.add('show');
    render();
    updateDailyCard();
  }

  let dailySubmitting = false;
  async function settleDaily(clientSeconds) {
    if (dailySubmitting || dailyReview) return;
    dailySubmitting = true;
    const submittedBoard = cellsToStr(board), submittedDate = dailySavedDate, submittedKey = saveKey, epoch = modeEpoch;
    try {
      let key = dailyAttemptKey;
      if (!key) { try { key = await ensureAttemptStarted(); } catch (e) { /* 启动失败 */ } }
      if (epoch !== modeEpoch) return;
      if (!key) { say('每日挑战计时启动失败，成绩未提交'); return; }
      const d = await apiCall('daily/complete', 'POST', { seconds: clientSeconds, cells: submittedBoard, attempt_key: key });
      if (epoch !== modeEpoch || !dailyMode || dailyReview || dailySavedDate !== submittedDate || saveKey !== submittedKey || cellsToStr(board) !== submittedBoard) return;
      if (d.seconds) {
        seconds = d.seconds;
        playAcc = seconds * 1000; playStart = 0;
        $('modal-time').textContent = fmt(seconds);
        shareCtx = { size: modeSize, mode: 'daily', seconds, isRecord: false };
        saveDailyLocal();
      }
      sfx('win');
      dailyWin();
      dailyAttemptKey = ''; dailyAttemptStartP = null;
      if (currentUser) {
        currentUser.exp = d.exp;
        currentUser.level = d.level;
        currentUser.expNext = d.expNext;
        currentUser.levelExp = d.levelExp;
        updateUserUI();
        renderLevelCard(currentUser);
      }
      renderModalGain({ expGain: d.expGain, first: d.firstToday, newAchievements: d.newAchievements });
      if (d.newAchievements && d.newAchievements.length) {
        sfx('unlock');
        d.newAchievements.forEach(a => toast('🏅 解锁勋章：' + a.name));
      }
      if (d.levelUp) toast('🎉 升级到 Lv.' + d.level + '！');
      if (d.streak != null && dailyData) dailyData.streak = d.streak;
      loadAchievements();
      loadDailyCard();
    } catch (e) { say('每日挑战未确认完成：' + (e.message || '请检查网络后重试')); }
    finally { dailySubmitting = false; }
  }

  // ===== 成绩分享卡片（阶段③） =====
  let shareCtx = null;

  function drawMiniGrid(g, x, y, size) {
    const m = MODES.config(shareCtx.size || 9), cell = size / m.size;
    g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1;
    for (let i = 0; i <= m.size; i++) {
      g.beginPath(); g.moveTo(x + i * cell, y); g.lineTo(x + i * cell, y + size); g.stroke();
      g.beginPath(); g.moveTo(x, y + i * cell); g.lineTo(x + size, y + i * cell); g.stroke();
    }
    g.lineWidth = 2.5;
    for (let i = 0; i <= m.size; i += m.cols) {
      g.beginPath(); g.moveTo(x + i * cell, y); g.lineTo(x + i * cell, y + size); g.stroke();
    }
    for (let i = 0; i <= m.size; i += m.rows) {
      g.beginPath(); g.moveTo(x, y + i * cell); g.lineTo(x + size, y + i * cell); g.stroke();
    }
  }

  function buildShareCard() {
    if (!shareCtx) return null;
    const W = 600, H = 800, P = 40;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const isDaily = shareCtx.mode === 'daily';

    // 背景渐变
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#63bb5f'); grad.addColorStop(1, '#2f7a44');
    g.fillStyle = grad; g.fillRect(0, 0, W, H);
    // 装饰网格
    drawMiniGrid(g, W - 170, 54, 96);

    // 品牌
    g.fillStyle = '#ffffff'; g.textBaseline = 'top';
    g.font = '700 30px system-ui, sans-serif';
    g.fillText('数独 · 静心一刻', P, 58);
    g.font = '400 17px system-ui, sans-serif'; g.globalAlpha = .82;
    g.fillText('一格一数，慢慢来就好', P, 98);
    g.globalAlpha = 1;

    // 标题（关卡/今日挑战/快速对局）
    const title = isDaily ? '今日挑战' : (shareCtx.mode === 'quick' ? '快速对局' : ('第 ' + shareCtx.level + ' 关'));
    g.font = '700 42px system-ui, sans-serif';
    g.fillText(title, P, 240);
    g.font = '400 18px system-ui, sans-serif';
    g.fillText(MODES.config(shareCtx.size || 9).name, P, 205);

    // 用时
    g.font = '700 78px system-ui, sans-serif';
    g.fillText(fmt(shareCtx.seconds), P, 312);
    g.font = '400 18px system-ui, sans-serif'; g.globalAlpha = .85;
    g.fillText('本关用时', P, 418); g.globalAlpha = 1;

    // 排名 / 纪录
    let sub = '🎖 已完成';
    if (shareCtx.isRecord) sub = '🎉 新纪录！';
    else if (shareCtx.rank) sub = '🏆 第 ' + shareCtx.rank + ' 名';
    g.font = '600 27px system-ui, sans-serif';
    g.fillText(sub, P, 470);

    // 底部：用户名 + 日期
    const name = currentUser ? (currentUser.nickname || currentUser.username) : '游客';
    g.font = '500 21px system-ui, sans-serif'; g.globalAlpha = .92;
    g.fillText(name, P, H - 138);
    g.fillText(new Date().toLocaleDateString('zh-CN'), P, H - 106);
    g.globalAlpha = 1;

    // 底部条
    g.fillStyle = 'rgba(255,255,255,.3)'; g.fillRect(P, H - 64, W - 2 * P, 2);
    g.font = '400 15px system-ui, sans-serif'; g.globalAlpha = .7;
    g.fillText('sudoku.southerly.top', P, H - 48); g.globalAlpha = 1;
    return c;
  }

  async function openShare() {
    try {
      // 关卡模式：拉当前关排名（如未上榜则显示「已完成」）
      if (shareCtx && !shareCtx.rank && !shareCtx.isRecord && currentUser && shareCtx.mode !== 'daily' && shareCtx.mode !== 'quick') {
        try {
          const d = await apiCall('leaderboard&level=' + shareCtx.level + '&limit=15', 'GET');
          if (d.my && d.my.rank) shareCtx.rank = d.my.rank;
        } catch (e) { /* 排名失败不影响卡片 */ }
      }
      const c = buildShareCard();
      if (!c) { say('暂无可分享的成绩'); return; }
      $('share-img').src = c.toDataURL('image/png');
      $('share-overlay').classList.add('show');
      $('share-system').style.display = (navigator.share && navigator.canShare) ? '' : 'none';
    } catch (e) { say('生成分享卡片失败'); }
  }

  function bindShare() {
    $('modal-share').onclick = openShare;
    $('share-save').onclick = () => {
      const a = document.createElement('a');
      a.href = $('share-img').src;
      a.download = 'sudoku-成绩.png';
      a.click();
    };
    $('share-copy').onclick = async () => {
      try {
        const blob = await (await fetch($('share-img').src)).blob();
        if (!navigator.clipboard || !window.ClipboardItem) { say('当前浏览器不支持复制图片，可保存图片'); return; }
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        toast('已复制到剪贴板');
      } catch (e) { say('复制失败，可保存图片'); }
    };
    $('share-system').onclick = async () => {
      try {
        const blob = await (await fetch($('share-img').src)).blob();
        const file = new File([blob], 'sudoku.png', { type: 'image/png' });
        await navigator.share({ files: [file], title: '数独成绩' });
      } catch (e) { /* 用户取消或失败忽略 */ }
    };
    $('share-close').onclick = () => $('share-overlay').classList.remove('show');
    $('share-overlay').addEventListener('click', e => { if (e.target === $('share-overlay')) $('share-overlay').classList.remove('show'); });
  }

  function renderModalGain(d) {
    const el = $('modal-gain');
    if (!d || !d.expGain) { el.style.display = 'none'; return; }
    let html = '<div class="mg-exp">+' + d.expGain + ' 经验</div>';
    const tags = [];
    if (d.first) tags.push('首次完成');
    if (d.isRecord) tags.push('新纪录');
    if (tags.length) html += '<div class="mg-tags">' + tags.map(t => '<span>' + t + '</span>').join('') + '</div>';
    if (d.newAchievements && d.newAchievements.length) {
      html += '<div class="mg-ach">' + d.newAchievements.map(a =>
        '<span class="mg-ach-item">' + achIcon(a) + ' ' + a.name + (a.points ? ' +' + a.points : '') + '</span>'
      ).join('') + '</div>';
    }
    el.innerHTML = html;
    el.style.display = '';
  }

  let levelSubmitting = null;
  async function settleComplete(seconds) {
    const generation = gameGeneration, owner = currentUser, submitLevel = level, cells = cellsToStr(board);
    if (levelSubmitting === generation) return;
    levelSubmitting = generation;
    try {
      let key = attemptKey;
      if (!key) { try { key = await ensureAttemptStarted(); } catch (e) { /* 启动失败则跳过 */ } }
      if (generation !== gameGeneration || owner !== currentUser) return;
      if (!key) { say('未登录或尝试启动失败，本次成绩未计入'); return; }
      const clientSeconds = seconds;
      const d = await apiCall('game/complete', 'POST', { level: submitLevel, seconds: clientSeconds, attempt_key: key, cells });
      if (generation !== gameGeneration || owner !== currentUser) return;
      if (cellsToStr(board) !== cells) { say('提交的棋盘已通过验证，请恢复提交时的棋盘后再次提交'); return; }
      if (currentUser) {
        currentUser.exp = d.exp;
        currentUser.level = d.level;
        currentUser.expNext = d.expNext;
        currentUser.levelExp = d.levelExp;
        updateUserUI();
        renderLevelCard(currentUser);
      }
      if (d.seconds) {
        seconds = d.seconds;
        if (d.bestSeconds) best[level] = d.bestSeconds;
        $('modal-best').textContent = d.isRecord ? '新纪录！' : fmt(d.bestSeconds || d.seconds);
        $('modal-record').style.display = d.isRecord ? 'inline-block' : 'none';
        shareCtx = { size: modeSize, mode: 'level', level, seconds: d.seconds, isRecord: !!d.isRecord };
        $('modal-time').textContent = fmt(seconds);
        saveGame();
      }
      win(d);
      renderModalGain(d);
      if (d.newAchievements && d.newAchievements.length) {
        sfx('unlock');
        d.newAchievements.forEach(a => toast('🏅 解锁勋章：' + a.name));
      }
      if (d.levelUp) toast('🎉 升级到 Lv.' + d.level + '！');
      loadAchievements();
    } catch (e) { if (generation === gameGeneration && owner === currentUser) say('本关验证失败：' + (e.message || '请检查网络后重试')); }
    finally { if (levelSubmitting === generation) levelSubmitting = null; }
  }

  let syncState = { owner: null, key: '', error: false, failed: new Set(), lastSynced: 0, loading: false, retrying: false };
  let syncSessionId = 0;
  function syncStateForUser() {
    if (syncState.owner !== currentUser || syncState.key !== saveKey) {
      syncSessionId++;
      syncState = { owner: currentUser, key: saveKey, error: false, failed: new Set(), lastSynced: 0, loading: false, retrying: false };
    }
    return syncState;
  }
  function renderSyncStatus() {
    const panel = $('sync-panel'), label = $('sync-status'), retry = $('sync-retry');
    const state = syncStateForUser();
    state.failed.forEach(lv => {
      const entry = (saved.boards || {})[lv];
      if (!entry || (!entry.pending && !entry.conflicted)) state.failed.delete(lv);
    });
    const boards = Object.values(saved.boards || {});
    const pending = boards.filter(b => b.pending).length;
    const conflicts = boards.filter(b => b.conflicted).length;
    const uploading = [...progressPushes.keys()].some(key => key.startsWith(saveKey + ':' + syncSessionId + ':'));
    let kind = 'guest', text = '游客试玩，进度仅保留在本页', canRetry = false;
    if (quickMode) text = '快速对局为临时练习，不保存进度';
    else if (dailyMode) text = currentUser ? '每日棋盘保存在本机，通关需联网确认' : '每日挑战需登录并联网确认成绩';
    else if (currentUser) {
      if (conflicts) { kind = 'conflict'; text = conflicts + ' 关存档冲突，本地改动已保留'; canRetry = true; }
      else if (navigator.onLine === false) { kind = 'offline'; text = '当前离线' + (pending ? '，' + pending + ' 关改动待上传' : '，联网后可同步存档'); canRetry = true; }
      else if (state.loading || uploading || state.retrying) { kind = 'syncing'; text = '正在同步云存档…'; }
      else if (state.error || state.failed.size) { kind = 'error'; text = '同步失败' + (pending ? '，' + pending + ' 关改动待上传' : '，请重试'); canRetry = true; }
      else if (pending) { kind = 'pending'; text = pending + ' 关改动待上传'; canRetry = true; }
      else if (state.lastSynced) {
        kind = 'synced'; text = '已同步 · ' + new Date(state.lastSynced).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
      } else { kind = 'pending'; text = '尚未确认云存档状态'; canRetry = true; }
    }
    panel.dataset.state = kind;
    // 同步期间计时保存仍会刷新状态，仅在文案变化时通知读屏软件。
    if (label.textContent !== text) label.textContent = text;
    retry.hidden = !canRetry;
    retry.disabled = state.retrying || navigator.onLine === false;
    retry.textContent = conflicts ? '处理冲突' : '重试同步';
  }

  async function retryProgressSync() {
    if (!currentUser || navigator.onLine === false) { renderSyncStatus(); return; }
    const state = syncStateForUser(), owner = currentUser, ownerKey = saveKey;
    if (state.retrying) return;
    state.retrying = true;
    renderSyncStatus();
    try {
      const pending = Object.keys(saved.boards || {}).filter(k => saved.boards[k].pending || saved.boards[k].conflicted);
      if (pending.length) {
        // 用户主动重试才重新打开冲突确认；自动联网重试不会清除冲突标记。
        pending.forEach(k => { saved.boards[k].conflicted = false; saved.boards[k].pending = true; });
        persist();
        await Promise.allSettled(pending.map(k => pushSavedBoard(+k)));
      } else {
        const generation = gameGeneration;
        const changed = await syncProgress();
        if (currentUser === owner && saveKey === ownerKey && generation === gameGeneration && changed && !dailyMode && !quickMode) loadLevel(level);
      }
    } finally {
      if (currentUser === owner && saveKey === ownerKey) { state.retrying = false; renderSyncStatus(); }
    }
  }

  // 每个账号/关卡串行上传；冲突时用户确认后才覆盖云端，旧云端由服务端留快照。
  const progressPushes = new Map();
  function pushSavedBoard(lv) {
    if (!currentUser || !saved.boards || !saved.boards[lv] || saved.boards[lv].conflicted) return Promise.resolve();
    const ownerKey = saveKey, owner = currentUser, epoch = modeEpoch;
    const state = syncStateForUser();
    const uploadKey = ownerKey + ':' + syncSessionId + ':' + lv;
    if (progressPushes.has(uploadKey)) return progressPushes.get(uploadKey);
    const run = async () => {
      let conflictRetried = false;
      while (currentUser === owner && saveKey === ownerKey && modeEpoch === epoch && saved.boards && saved.boards[lv]) {
        const st = saved.boards[lv], sentTs = st.ts;
        const payload = { cells: cellsToStr(st.cells), notes: notesToObj(st.notes || []), seconds: st.seconds | 0, baseRevision: st.revision || 0 };
        let d;
        try { d = await apiCall('progress/' + lv, 'PUT', payload); }
        catch (e) {
          if (currentUser !== owner || saveKey !== ownerKey || modeEpoch !== epoch) throw e;
          state.failed.add(lv);
          if (saved.boards && saved.boards[lv] && e.status === 409 && e.extra) {
            if (!conflictRetried && window.confirm('第 ' + lv + ' 关的云端进度已变化。是否用本地进度更新云端？旧云端将保留在存档历史中；取消则两端均不变。')) {
              saved.boards[lv].revision = e.extra.revision;
              saved.boards[lv].pending = true;
              persist();
              conflictRetried = true;
              continue;
            }
            saved.boards[lv].conflicted = true;
            persist();
            say('第 ' + lv + ' 关云端冲突，本地改动已保留，尚未上传');
          }
          throw e;
        }
        if (currentUser !== owner || saveKey !== ownerKey || modeEpoch !== epoch || !saved.boards || !saved.boards[lv]) return;
        const latest = saved.boards[lv];
        latest.revision = d && d.revision ? d.revision : latest.revision || 0;
        if (latest.ts === sentTs) latest.pending = false;
        state.failed.delete(lv);
        state.lastSynced = Date.now();
        persist();
        if (latest.ts === sentTs) return;
      }
    };
    const promise = run().finally(() => {
      progressPushes.delete(uploadKey);
      if (currentUser === owner && saveKey === ownerKey && modeEpoch === epoch) renderSyncStatus();
    });
    progressPushes.set(uploadKey, promise);
    renderSyncStatus();
    return promise;
  }

  function queuePush() {
    renderSyncStatus();
    clearTimeout(pushTimer);
    if (!currentUser || navigator.onLine === false) return;
    pushTimer = setTimeout(() => {
      if (!currentUser || navigator.onLine === false) return;
      const pending = Object.keys(saved.boards || {}).filter(k => saved.boards[k].pending && !saved.boards[k].conflicted);
      pending.forEach(k => pushSavedBoard(+k).catch(() => {}));
    }, 800);
  }

  $('sync-retry').onclick = retryProgressSync;
  window.addEventListener('offline', renderSyncStatus);
  window.addEventListener('online', () => { queuePush(); });

  // ===== 音效（阶段⑥）：Web Audio 合成，无需音频文件 =====
  let soundOn = store.read('soundOn').soundOn !== false; // 默认开
  let audioCtx = null;
  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { try { audioCtx = new AC(); } catch (e) { /* 忽略 */ } }
    }
    if (audioCtx && audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) { /* 忽略 */ } }
    return audioCtx;
  }
  function tone(freq, dur, delay, type, vol) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol || 0.16, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t0); osc.stop(t0 + dur + 0.03);
  }
  function sfx(name) {
    if (!soundOn) return;
    try {
      switch (name) {
        case 'place':  tone(660, 0.09); break;
        case 'wrong':  tone(180, 0.15, 0, 'sawtooth', 0.1); break;
        case 'note':   tone(440, 0.06, 0, 'triangle', 0.1); break;
        case 'erase':  tone(300, 0.07, 0, 'triangle', 0.1); break;
        case 'hint':   tone(520, 0.08); tone(700, 0.09, 0.09); break;
        case 'select': tone(880, 0.035, 0, 'sine', 0.05); break;
        case 'win':    [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.17, i * 0.12, 'triangle', 0.2)); break;
        case 'unlock': tone(392, 0.1); tone(523, 0.12, 0.1); tone(659, 0.14, 0.22); break;
      }
    } catch (e) { /* 音频失败静默 */ }
  }
  function updateSoundBtn() {
    const b = $('sound');
    if (b) b.textContent = soundOn ? '🔊' : '🔇';
  }
  function toggleSound() {
    soundOn = !soundOn;
    store.write(soundOn, 'soundOn');
    updateSoundBtn();
    if (soundOn) sfx('place');
    say(soundOn ? '🔊 音效已开启' : '🔇 音效已关闭');
  }

  // ===== 快速对局（阶段⑤）：本地生成唯一解随机数独，不计入进度/经验 =====
  function shuffleArr(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }
  // 生成完整 9x9 解（随机回溯）
  function genFullGrid() {
    const g = Array(81).fill(0);
    const rows = Array.from({ length: 9 }, () => Array(10).fill(0));
    const cols = Array.from({ length: 9 }, () => Array(10).fill(0));
    const boxes = Array.from({ length: 9 }, () => Array(10).fill(0));
    function fill(pos) {
      if (pos === 81) return true;
      const r = (pos / 9) | 0, c = pos % 9, b = ((r / 3) | 0) * 3 + ((c / 3) | 0);
      const nums = shuffleArr([1, 2, 3, 4, 5, 6, 7, 8, 9]);
      for (let k = 0; k < 9; k++) {
        const n = nums[k];
        if (rows[r][n] || cols[c][n] || boxes[b][n]) continue;
        rows[r][n] = cols[c][n] = boxes[b][n] = 1; g[pos] = n;
        if (fill(pos + 1)) return true;
        rows[r][n] = cols[c][n] = boxes[b][n] = 0; g[pos] = 0;
      }
      return false;
    }
    return fill(0) ? g : null;
  }
  // 回溯计数解（MRV 选候选最少空位，提前 >limit 停止）
  function countSolutions(g, limit) {
    let count = 0;
    const grid = g.slice();
    function solve() {
      let best = -1, bestCands = null;
      for (let i = 0; i < 81; i++) {
        if (grid[i] === 0) {
          const used = Array(10).fill(0);
          const r = (i / 9) | 0, c = i % 9;
          for (let k = 0; k < 9; k++) { used[grid[r * 9 + k]] = 1; used[grid[k * 9 + c]] = 1; }
          const br = ((r / 3) | 0) * 3, bc = ((c / 3) | 0) * 3;
          for (let dr = 0; dr < 3; dr++) for (let dc = 0; dc < 3; dc++) used[grid[(br + dr) * 9 + (bc + dc)]] = 1;
          const cands = [];
          for (let n = 1; n <= 9; n++) if (!used[n]) cands.push(n);
          if (!cands.length) return; // 死路
          if (best < 0 || cands.length < bestCands.length) { best = i; bestCands = cands; if (cands.length === 1) break; }
        }
      }
      if (best < 0) { count++; return; }
      for (let k = 0; k < bestCands.length; k++) {
        grid[best] = bestCands[k];
        solve();
        grid[best] = 0;
        if (count >= limit) return;
      }
    }
    solve();
    return count;
  }
  // 从完整解挖洞，保持唯一解，直到剩 targetClues 个线索
  function makePuzzle(targetClues) {
    if (SIZE !== 9) return MODES.generate(SIZE, targetClues);
    const sol = genFullGrid();
    if (!sol) return null;
    const cells = sol.slice();
    const order = shuffleArr(Array.from({ length: 81 }, (_, i) => i));
    let clues = 81;
    for (let k = 0; k < 81 && clues > targetClues; k++) {
      const idx = order[k];
      const backup = cells[idx];
      cells[idx] = 0;
      if (countSolutions(cells, 2) !== 1) cells[idx] = backup; // 恢复以保证唯一解
      else clues--;
    }
    return { cells: cells.slice(), solution: sol };
  }

  function startQuick() {
    if (!dailyMode && board.length) saveGame();
    const target = SIZE === 4 ? 7 : SIZE === 6 ? 18 : 34 + ((Math.random() * 8) | 0);
    const p = makePuzzle(target);
    if (!p) { say('生成快速对局失败，请重试'); return; }
    resetGameAttempt();
    dailyReview = false;
    document.body.classList.remove('daily-review-mode');
    dailyAttemptKey = ''; dailyAttemptStartP = null;
    quickMode = true; dailyMode = false; dailyData = null; dailyDone = false; dailySavedDate = '';
    solution = p.solution.slice();
    board = p.cells.slice();
    given = board.map(x => x > 0);
    notes = Array.from({ length: CELLS }, () => new Set());
    history = []; selected = -1; seconds = 0; noteMode = false;
    redoStack = []; hintCount = 0; errorCount = 0;
    $('notes').classList.remove('active');
    $('modal-share').style.display = 'none';
    render();
    clearInterval(timerId); timerId = null; playAcc = 0; playStart = 0;
    updateTimer();
    say('⚡ 快速对局已开始（' + p.cells.filter(x => x > 0).length + ' 线索）');
    const bd = document.querySelector('.board');
    if (bd && bd.scrollIntoView) bd.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function quickWin(t) {
    $('modal-title').textContent = '快速对局完成！';
    $('modal-record').style.display = 'none';
    $('modal-time').textContent = fmt(t);
    $('modal-best').textContent = '--';
    $('modal-review').textContent = reviewLine(t);
    $('modal-gain').style.display = 'none';
    shareCtx = { size: modeSize, mode: 'quick', seconds: t, isRecord: false };
    $('modal-share').style.display = '';
    $('overlay').classList.add('show');
    render();
  }

  // ===== 个人主页 + 头像（阶段④） =====
  const AVATARS = ['🦊','🐱','🐼','🐸','🦁','🐯','🐰','🦉','🐨','🐶','🦄','🐙','🌿','⭐','🔥','🌈'];

  // 统一头像渲染：URL 用 <img>，emoji/短文本用文本，否则首字母
  function avatarHtml(u) {
    const a = u && u.avatar;
    if (a) {
      if (/^(https?:|data:image)/i.test(a)) return '<img src="' + esc(a) + '" alt="">';
      return '<span class="ava-emoji">' + esc(a) + '</span>';
    }
    return '<span class="ava-letter">' + esc((u.nickname || u.username || '?').charAt(0).toUpperCase()) + '</span>';
  }

  let profileData = null;
  let dailyCal = null;

  async function openProfile() {
    if (!currentUser) return;
    $('profile-overlay').classList.add('show');
    try {
      const d = await apiCall('profile', 'GET');
      profileData = d;
      renderProfile(d);
      if (!$('pf-history-level').options.length) $('pf-history-level').innerHTML = Array.from({ length: N }, (_, i) => '<option value="' + (i + 1) + '">第 ' + (i + 1) + ' 关</option>').join('');
      $('pf-history-level').value = String(level);
      $('pf-mode-label').textContent = MODES.config(modeSize).name;
      loadProgressHistory();
      dailyCalInit();
      loadDailyCalendar();
    } catch (e) { say('加载主页失败：' + e.message); }
  }
  function closeProfile() { $('profile-overlay').classList.remove('show'); }

  function recordLabel(id) { const decoded = MODES.decode(+id); return decoded ? MODES.config(decoded.size).name + ' · 第 ' + decoded.level + ' 关' : '未知关卡'; }

  function renderProfile(d) {
    const u = d.user;
    $('pf-avatar').innerHTML = avatarHtml(u);
    $('pf-nick').textContent = u.nickname || u.username;
    $('pf-username').textContent = '@' + (u.username || '');
    $('pf-level').textContent = 'Lv.' + (u.level || 1);
    const need = d.expNext || 100, into = d.levelExp || 0;
    $('pf-exp-fill').style.width = Math.min(100, Math.round(into / need * 100)) + '%';
    $('pf-exp-text').textContent = into + ' / ' + need;
    const s = d.stats || {};
    $('pf-completed').textContent = s.complete_count || 0;
    $('pf-total').textContent = fmtClock(s.total_seconds || 0);
    $('pf-best').textContent = s.best_min ? fmtClock(s.best_min) : '--';
    $('pf-max').textContent = s.max_level || 0;
    $('pf-average').textContent = s.average_seconds ? fmtClock(s.average_seconds) : '--';
    $('pf-attempts').textContent = s.attempt_count || 0;
    const dl = d.daily || {};
    $('pf-daily-txt').textContent = '今日挑战：' + (dl.todayDone ? '✅ 已完成' : '未完成');
    $('pf-streak').textContent = '连胜 ' + (dl.streak || 0) + ' 天';
    const ach = d.achievements || [];
    $('pf-ach-count').textContent = ach.length + '/' + (d.achievementTotal || ach.length);
    $('pf-ach').innerHTML = ach.length ? ach.map(a =>
      '<div class="pf-ach-item" title="' + esc(a.description || '') + '">'
      + '<span class="pf-ach-icon">' + esc(a.icon || '🏅') + '</span>'
      + '<span class="pf-ach-name">' + esc(a.name || '') + '</span></div>').join('')
      : '<span class="pf-empty">暂无勋章，完成关卡解锁成就</span>';
    const rec = d.recent || [];
    $('pf-recent').innerHTML = rec.length ? rec.map(r =>
      '<div class="pf-rec"><span class="pf-rec-lv">' + recordLabel(r.level) + '</span>'
      + '<span class="pf-rec-time">' + fmtClock(r.seconds) + '</span>'
      + (r.is_record ? '<span class="pf-rec-badge">纪录</span>' : '')
      + '</div>').join('')
      : '<span class="pf-empty">暂无完成记录</span>';
  }

  function dailyCalInit() {
    const now = new Date();
    dailyCal = { y: now.getFullYear(), m: now.getMonth() + 1 };
  }

  async function loadDailyCalendar() {
    if (!currentUser) return;
    const grid = $('cal-grid');
    if (!dailyCal) dailyCalInit();
    grid.innerHTML = '<span class="pf-empty">加载中…</span>';
    try {
      const d = await apiCall('daily/history&year=' + dailyCal.y + '&month=' + dailyCal.m, 'GET');
      renderDailyCalendar(d);
    } catch (e) { grid.innerHTML = '<span class="pf-empty">加载失败：' + esc(e.message) + '</span>'; }
  }

  function renderDailyCalendar(d) {
    const y = d.year, m = d.month;
    $('cal-title').textContent = y + '年' + m + '月';
    const days = d.days || {};
    const firstDow = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 0=周一
    const dim = new Date(y, m, 0).getDate();
    const now = new Date();
    const todayY = now.getFullYear(), todayM = now.getMonth() + 1, todayD = now.getDate();
    let cells = '';
    for (let i = 0; i < firstDow; i++) cells += '<span class="pf-cal-day blank"></span>';
    for (let day = 1; day <= dim; day++) {
      const sec = days[day];
      const isToday = (y === todayY && m === todayM && day === todayD);
      const isFuture = (y > todayY) || (y === todayY && m > todayM) || (y === todayY && m === todayM && day > todayD);
      let cls = 'pf-cal-day';
      if (sec !== undefined) cls += ' done';
      if (isToday) cls += ' today';
      if (isFuture) cls += ' future';
      const title = sec !== undefined ? ('用时 ' + fmtClock(sec)) : '';
      cells += '<button type="button" class="' + cls + '"' + (title ? ' title="' + title + '"' : '')
        + ' data-day="' + day + '"' + (sec !== undefined ? ' data-sec="' + sec + '"' : '') + '>' + day + '</button>';
    }
    const trail = (7 - ((firstDow + dim) % 7)) % 7;
    for (let i = 0; i < trail; i++) cells += '<span class="pf-cal-day blank"></span>';
    $('cal-grid').innerHTML = cells;

    const s = d.summary || {};
    $('cal-sum').textContent = '累计 ' + (s.total || 0) + ' 天 · 当前连胜 ' + (s.currentStreak || 0)
      + ' · 最长连胜 ' + (s.longestStreak || 0) + ' · 最快 ' + (s.best ? fmtClock(s.best) : '--');
  }

  function dailyCalNav(delta) {
    if (!dailyCal) dailyCalInit();
    dailyCal.m += delta;
    while (dailyCal.m < 1) { dailyCal.m += 12; dailyCal.y--; }
    while (dailyCal.m > 12) { dailyCal.m -= 12; dailyCal.y++; }
    loadDailyCalendar();
  }

  function dailyCalTap(btn) {
    const day = btn.getAttribute('data-day'), sec = btn.getAttribute('data-sec');
    if (!day || !sec) return;
    const date = dailyCal.y + '-' + String(dailyCal.m).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    $('daily-review-action').style.display = '';
    $('daily-review-action').textContent = date + ' · ' + fmtClock(+sec) + ' · 回顾题目';
    $('daily-review-action').onclick = () => reviewDailyPuzzle(date);
    say(date + '：用时 ' + fmtClock(+sec) + ' · 可回顾题目');
  }

  async function loadProgressHistory() {
    if (!currentUser) return;
    const lv = clamp(parseInt($('pf-history-level').value, 10) || level, 1, N);    const root = $('pf-history');
    root.innerHTML = '<span class="pf-empty">加载中…</span>';
    try {
      const d = await apiCall('progress/' + lv + '/history', 'GET');
      const rows = d.history || [];
      if (!rows.length) { root.innerHTML = '<span class="pf-empty">第 ' + lv + ' 关暂无历史快照</span>'; return; }
      root.innerHTML = rows.map(h => '<div class="pf-history-row">'
        + '<div><strong>' + esc(String(h.created_at || '')) + '</strong><span>用时 ' + fmtClock(h.seconds) + ' · 版本 ' + h.revision + '</span></div>'
        + '<button type="button" class="modal-btn ghost" data-history-id="' + h.id + '" data-history-rev="' + d.currentRevision + '" data-history-cells="' + esc(h.cells || '') + '">预览</button>'
        + '</div>').join('');
    } catch (e) { root.innerHTML = '<span class="pf-empty">历史加载失败：' + esc(e.message) + '</span>'; }
  }

  function previewProgressHistory(btn) {
    const cells = strToCells(btn.dataset.historyCells || '');
    if (cells.length !== CELLS) { say('历史快照棋盘数据无效'); return; }
    const lv = clamp(parseInt($('pf-history-level').value, 10) || level, 1, N);
    const overlay = document.createElement('div');
    overlay.className = 'overlay show';
    overlay.innerHTML = '<div class="modal pf-preview"><h3>第 ' + lv + ' 关历史预览</h3><div class="pf-preview-grid"></div><div class="pf-preview-actions"><button class="modal-btn ghost" type="button" data-close>返回</button><button class="modal-btn primary" type="button" data-restore>恢复此版本</button></div></div>';
    const grid = overlay.querySelector('.pf-preview-grid');
    grid.style.setProperty('--size', SIZE);
    grid.innerHTML = cells.map((v, i) => '<div class="pf-preview-cell' + ((i % SIZE + 1) % BW === 0 ? ' box-right' : '') + ((Math.floor(i / SIZE) + 1) % BH === 0 ? ' box-bottom' : '') + '">' + (v || '') + '</div>').join('');
    document.body.appendChild(overlay);
    overlay.querySelector('[data-close]').onclick = () => overlay.remove();
    overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
    overlay.querySelector('[data-restore]').onclick = () => {
      overlay.remove();
      restoreProgressHistory(+btn.dataset.historyId, +btn.dataset.historyRev);
    };
  }

  async function restoreProgressHistory(historyId, baseRevision) {
    const lv = clamp(parseInt($('pf-history-level').value, 10) || level, 1, N);
    if (!window.confirm('恢复第 ' + lv + ' 关的历史进度？当前版本会先保存到历史记录。')) return;
    try {
      const d = await apiCall('progress/' + lv + '/restore', 'POST', { historyId, baseRevision });
      saved.boards = saved.boards || {};
      saved.boards[lv] = { cells: strToCells(d.cells), notes: objToNotes(d.notes), seconds: d.seconds | 0, ts: Date.now(), revision: d.revision };
      persist();
      if (lv === level && !dailyMode && !quickMode) loadLevel(lv);
      say('第 ' + lv + ' 关进度已恢复');
      await loadProgressHistory();
    } catch (e) {
      if (e.status === 409) say('云端进度已变化，请重新加载历史后再恢复');
      else say('恢复失败：' + e.message);
    }
  }

  function openAvatarPicker() {
    $('avatar-grid').innerHTML = AVATARS.map(a =>
      '<button class="avatar-opt" data-ava="' + a + '" type="button">' + a + '</button>').join('');
    $('avatar-overlay').classList.add('show');
  }

  async function pickAvatar(ava) {
    try {
      const d = await apiCall('me/avatar', 'PUT', { avatar: ava });
      if (d.user) {
        currentUser.avatar = d.user.avatar;
        if (profileData) profileData.user = d.user;
      }
      $('avatar-overlay').classList.remove('show');
      updateUserUI();
      loadLeaderboard();
      if ($('profile-overlay').classList.contains('show') && profileData) renderProfile(profileData);
      toast('头像已更新');
    } catch (e) { say('头像更新失败：' + e.message); }
  }

  async function exportMyData() {
    try {
      const d = await apiCall('me/export', 'GET');
      const blob = new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'sudoku-export-' + ((d.user && d.user.username) || 'me') + '-' + Date.now() + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      say('数据已导出');
    } catch (e) { say('导出失败：' + e.message); }
  }

  function clearModeBoardCaches(sizes = [4, 6, 9]) {
    modeEpoch++;
    clearTimeout(pushTimer);
    for (const size of sizes) {
      const key = storage.userKey(currentUser.id || currentUser.uid, size);
      const data = storage.read(key);
      data.boards = {};
      storage.write(data, key);
    }
    if (sizes.includes(modeSize)) saved.boards = {};
  }

  let pendingBackup = null;
  async function refreshBackupStatus() {
    const status = $('backup-status');
    status.textContent = '正在读取本地与云端存档…';
    try {
      const cloud = await apiCall('progress', 'GET');
      const count = Object.keys(cloud.progress || {}).length;
      const localCount = Object.keys((saved && saved.boards) || {}).length;
      status.textContent = MODES.config(modeSize).name + ' · 当前账号「' + (currentUser.nickname || currentUser.username) + '」：本地 ' + localCount + ' 关，云端 ' + count + ' 关。每日完成记录独立同步。';
    } catch (e) { status.textContent = '无法读取云端存档：' + e.message; }
  }

  function backupPayload(data) {
    return {
      backupVersion: 1,
      exportedAt: data.exportedAt || new Date().toISOString(),
      source: { username: data.user && data.user.username ? data.user.username : '' },
      progress: Array.isArray(data.progress) ? data.progress : [],
      daily: Array.isArray(data.daily) ? data.daily : [],
      dailySignature: data.dailySignature || ''
    };
  }

  async function exportRestorableBackup() {
    try {
      const data = await apiCall('me/export', 'GET');
      const payload = backupPayload(data);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url;
      a.download = 'sudoku-backup-' + ((currentUser && currentUser.username) || 'me') + '-' + Date.now() + '.json';
      a.click(); URL.revokeObjectURL(url);
      say('可恢复备份已导出');
    } catch (e) { say('导出失败：' + e.message); }
  }

  async function inspectBackupFile(file) {
    pendingBackup = null;
    $('backup-import').disabled = true;
    if (!file) { $('backup-preview').textContent = ''; return; }
    if (file.size > 5 * 1024 * 1024) { $('backup-preview').textContent = '文件超过 5 MB 限制'; return; }
    try {
      const parsed = JSON.parse(await file.text());
      const version = +parsed.backupVersion || +parsed.version || 0;
      if (version < 1 || version > 2 || !Array.isArray(parsed.progress) || parsed.progress.length > 300) throw new Error('备份版本或进度列表无效');
      const daily = Array.isArray(parsed.daily) ? parsed.daily : [];
      if (daily.length > 3650) throw new Error('每日记录数量超过限制');
      pendingBackup = { version, progress: parsed.progress, daily, dailySignature: parsed.dailySignature || '' };
      const trustedDaily = !!pendingBackup.dailySignature;
      $('backup-preview').textContent = '备份版本 v' + version + ' · ' + parsed.progress.length + ' 关进度 · ' + daily.length + ' 条每日记录。' + (trustedDaily ? '每日记录带服务器签名。' : '此备份无每日记录签名，将只恢复棋盘，不导入每日记录。') + '不会覆盖经验、勋章、历史成绩与账号信息。覆盖云端棋盘前会自动留历史快照。';
      $('backup-import').disabled = false;
    } catch (e) { $('backup-preview').textContent = '无法读取此备份：' + e.message; }
  }

  async function importBackupFile() {
    if (!pendingBackup) return;
    const info = pendingBackup;
    if (!window.confirm('将恢复 ' + info.progress.length + ' 关进度和 ' + info.daily.length + ' 条每日记录到当前账号。此操作不可自动撤销，继续吗？')) return;
    try {
      const result = await apiCall('me/import', 'POST', { version: info.version, progress: info.progress, daily: info.daily, dailySignature: info.dailySignature });
      clearModeBoardCaches([...new Set(info.progress.map(row => MODES.decode(+row.level)).filter(Boolean).map(mode => mode.size))]);
      pendingBackup = null; $('backup-file').value = ''; $('backup-preview').textContent = '';
      await syncProgress(); await refreshBackupStatus(); loadLevel(level);
      say('备份恢复完成：' + result.restoredLevels + ' 关进度' + (result.skippedUntrustedDaily ? '；未恢复无签名每日记录' : ''));
    } catch (e) { say('恢复失败：' + e.message); }
  }

  async function clearCloudEditableData() {
    if (!window.confirm('将删除账号的云端棋盘进度和每日挑战记录；成绩、经验、勋章及进度历史保留。此操作不可撤销，继续吗？')) return;
    try {
      await apiCall('me/storage/clear', 'POST', {});
      clearModeBoardCaches(); persist(); await refreshBackupStatus(); loadLevel(level);
      say('云端棋盘与每日记录已清空');
    } catch (e) { say('清理失败：' + e.message); }
  }

  function openBackupManager() {
    if (!currentUser) { say('请先登录'); return; }
    $('backup-overlay').classList.add('show');
    pendingBackup = null; $('backup-file').value = ''; $('backup-preview').textContent = '';
    $('backup-import').disabled = true; refreshBackupStatus();
  }

  async function changeNickname() {
    const v = $('nick-input').value.trim();
    if (v.length < 2 || v.length > 20) { say('昵称需 2-20 个字符'); return; }
    try {
      const d = await apiCall('me/nickname', 'POST', { nickname: v });
      if (currentUser && d.user) {
        currentUser.nickname = d.user.nickname;
        if (profileData && profileData.user) profileData.user.nickname = d.user.nickname;
      }
      $('nick-input').value = '';
      $('nickname-overlay').classList.remove('show');
      updateUserUI();
      if (profileData) renderProfile(profileData);
      loadLeaderboard();
      say('昵称已更新');
    } catch (e) { say('修改失败：' + e.message); }
  }

  async function changePassword() {
    const old = $('pw-old').value, n1 = $('pw-new').value, n2 = $('pw-new2').value;
    if (n1.length < 6 || n1.length > 64) { say('新密码长度需 6-64 位'); return; }
    if (n1 !== n2) { say('两次输入的新密码不一致'); return; }
    try {
      const d = await apiCall('me/password', 'POST', { old_password: old, new_password: n1 });
      if (d.token) tokenSet(d.token);
      $('pw-old').value = ''; $('pw-new').value = ''; $('pw-new2').value = '';
      $('password-overlay').classList.remove('show');
      say('密码已修改');
    } catch (e) { say('修改失败：' + e.message); }
  }

  async function deleteAccount() {
    const pw = $('del-password').value;
    if (!pw) { say('请输入密码确认'); return; }
    try {
      await apiCall('me/delete', 'POST', { password: pw });
      tokenSet(''); currentUser = null;
      activateGuestStorage();
      updateUserUI(); setLeaderScope('all');
      $('delete-overlay').classList.remove('show');
      $('profile-overlay').classList.remove('show');
      say('账号已删除');
    } catch (e) { say('删除失败：' + e.message); }
  }

  function bindFriends() {
    $('leader-scope').addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('[data-scope]') : null;
      if (btn) setLeaderScope(btn.getAttribute('data-scope'));
    });
    $('friend-manage').onclick = openFriends;
    $('friends-close').onclick = () => $('friends-overlay').classList.remove('show');
    $('friend-add-btn').onclick = addFriend;
    $('friend-username').addEventListener('keydown', e => { if (e.key === 'Enter') addFriend(); });
    $('friend-list').onclick = e => {
      const btn = e.target.closest ? e.target.closest('[data-fid]') : null;
      if (btn) friendAction(btn.getAttribute('data-action') || 'remove', +btn.getAttribute('data-fid'));
    };
    $('friend-incoming').onclick = e => { const btn = e.target.closest ? e.target.closest('[data-fid]') : null; if (btn) friendAction(btn.getAttribute('data-action'), +btn.getAttribute('data-fid')); };
    $('friend-outgoing').onclick = e => { const btn = e.target.closest ? e.target.closest('[data-fid]') : null; if (btn) friendAction(btn.getAttribute('data-action'), +btn.getAttribute('data-fid')); };
    $('friends-overlay').addEventListener('click', e => { if (e.target === $('friends-overlay')) $('friends-overlay').classList.remove('show'); });
  }

  function bindProfile() {
    $('user-chip').onclick = e => { e.stopPropagation(); openProfile(); };
    $('quick-btn').onclick = startQuick;
    $('sound').onclick = toggleSound;
    updateSoundBtn();
    $('profile-close').onclick = closeProfile;
    $('pf-history-level').value = String(level);
    $('pf-history-load').onclick = loadProgressHistory;
    $('pf-history-level').onchange = loadProgressHistory;
    $('pf-history').onclick = e => {
      const btn = e.target.closest ? e.target.closest('[data-history-id]') : null;
      if (btn) previewProgressHistory(btn);
    };
    $('cal-prev').onclick = () => dailyCalNav(-1);
    $('cal-next').onclick = () => dailyCalNav(1);
    $('cal-grid').onclick = e => {
      const btn = e.target.closest ? e.target.closest('[data-sec]') : null;
      if (btn) dailyCalTap(btn);
    };
    $('profile-overlay').addEventListener('click', e => { if (e.target === $('profile-overlay')) closeProfile(); });
    $('pf-avatar').onclick = openAvatarPicker;
    $('avatar-close').onclick = () => $('avatar-overlay').classList.remove('show');
    $('avatar-overlay').addEventListener('click', e => { if (e.target === $('avatar-overlay')) $('avatar-overlay').classList.remove('show'); });
    $('avatar-grid').onclick = e => {
      const btn = e.target.closest ? e.target.closest('.avatar-opt') : null;
      if (btn) pickAvatar(btn.getAttribute('data-ava'));
    };
    $('profile-logout').onclick = () => {
      tokenSet(''); currentUser = null;
      activateGuestStorage();
      updateUserUI(); setLeaderScope('all'); closeProfile();
      say('已退出登录，游客试玩进度不会保存，刷新或关闭页面后清空');
    };
    $('me-nickname').onclick = () => { $('nick-input').value = (currentUser && currentUser.nickname) || ''; $('nickname-overlay').classList.add('show'); $('nick-input').focus(); $('nick-input').select(); };
    $('nickname-close').onclick = () => $('nickname-overlay').classList.remove('show');
    $('nick-submit').onclick = changeNickname;
    $('nickname-overlay').addEventListener('click', e => { if (e.target === $('nickname-overlay')) $('nickname-overlay').classList.remove('show'); });
    $('nickname-overlay').addEventListener('keydown', e => { if (e.key === 'Enter') changeNickname(); });
    $('me-password').onclick = () => { $('pw-old').value = ''; $('pw-new').value = ''; $('pw-new2').value = ''; $('password-overlay').classList.add('show'); };
    $('me-export').onclick = exportMyData;
    $('me-backups').onclick = openBackupManager;
    $('backup-close').onclick = () => $('backup-overlay').classList.remove('show');
    $('backup-overlay').addEventListener('click', e => { if (e.target === $('backup-overlay')) $('backup-overlay').classList.remove('show'); });
    $('backup-file').onchange = e => inspectBackupFile(e.target.files && e.target.files[0]);
    $('backup-export').onclick = exportRestorableBackup;
    $('backup-import').onclick = importBackupFile;
    $('backup-clear').onclick = clearCloudEditableData;
    $('me-delete').onclick = () => { $('del-password').value = ''; $('delete-overlay').classList.add('show'); };
    $('password-close').onclick = () => $('password-overlay').classList.remove('show');
    $('delete-close').onclick = () => $('delete-overlay').classList.remove('show');
    $('pw-submit').onclick = changePassword;
    $('del-submit').onclick = deleteAccount;
    $('password-overlay').addEventListener('click', e => { if (e.target === $('password-overlay')) $('password-overlay').classList.remove('show'); });
    $('delete-overlay').addEventListener('click', e => { if (e.target === $('delete-overlay')) $('delete-overlay').classList.remove('show'); });
    $('password-overlay').addEventListener('keydown', e => { if (e.key === 'Enter') changePassword(); });
    $('delete-overlay').addEventListener('keydown', e => { if (e.key === 'Enter') deleteAccount(); });
  }

  function updateUserUI() {
    renderSyncStatus();
    const loginBtn = $('login-btn'), chip = $('user-chip');
    $('guest-notice').hidden = !!currentUser;
    if (currentUser) {
      loginBtn.style.display = 'none';
      chip.style.display = 'inline-flex';
      const name = currentUser.nickname || currentUser.username || '?';
      $('avatar').innerHTML = avatarHtml(currentUser);
      $('uname').textContent = name;
      $('foot').textContent = '已开启云端同步，闯关进度会自动备份到账号。';
    } else {
      loginBtn.style.display = '';
      chip.style.display = 'none';
      $('foot').textContent = '当前为游客试玩，进度不会保存，刷新或关闭页面后清空。登录后可保存并同步账号进度。';
      renderLevelCard(null);
      renderAchievements([]);
    }
  }

  function switchAuthTab(tab) {
    const isLogin = tab === 'login';
    $('tab-login').classList.toggle('active', isLogin);
    $('tab-register').classList.toggle('active', !isLogin);
    $('login-form').style.display = isLogin ? '' : 'none';
    $('register-form').style.display = isLogin ? 'none' : '';
    $('login-msg').textContent = ''; $('reg-msg').textContent = '';
  }
  function openAuth(tab) {
    switchAuthTab(tab || 'login');
    $('auth-overlay').classList.add('show');
  }
  function closeAuth() { $('auth-overlay').classList.remove('show'); }

  // 云同步：云端为准拉取，合并本地独有关卡并上传备份
  let progressSyncGeneration = 0;
  async function syncProgress() {
    if (!currentUser) return false;
    const owner = currentUser, ownerKey = saveKey, generation = ++progressSyncGeneration;
    const isCurrent = () => currentUser === owner && saveKey === ownerKey && generation === progressSyncGeneration;
    const state = syncStateForUser();
    state.loading = true;
    renderSyncStatus();
    let cloud = {};
    try { cloud = (await apiCall('progress', 'GET')).progress || {}; }
    catch {
      if (isCurrent()) { state.loading = false; state.error = true; renderSyncStatus(); }
      return false;
    }
    if (!isCurrent()) return false;
    // 完成状态独立于最佳成绩：提示局也能通关，但不能生成排行榜成绩。
    let statChanged = false;
    try {
      const st = await apiCall('me/stats', 'GET');
      if (!isCurrent()) return false;
      const cloudBest = st.bestByLevel || {};
      const cloudCompleted = Array.isArray(st.completedLevels) ? st.completedLevels : Object.keys(cloudBest);
      const nextCompleted = new Set(cloudCompleted.map(Number).filter(lv => Number.isInteger(lv) && lv >= 1 && lv <= N));
      const nextBest = {};
      Object.keys(cloudBest).forEach(k => {
        const lv = +k, cb = Math.floor(Number(cloudBest[k]));
        if (Number.isInteger(lv) && lv >= 1 && lv <= N && cb > 0 && cb <= 1e5) nextBest[lv] = cb;
      });
      statChanged = completed.size !== nextCompleted.size || [...completed].some(lv => !nextCompleted.has(lv))
        || Object.keys(best).length !== Object.keys(nextBest).length || Object.keys(nextBest).some(k => best[k] !== nextBest[k]);
      completed = nextCompleted;
      best = nextBest;
      let maxC = 0; completed.forEach(v => { if (v > maxC) maxC = v; });
      const nu = clamp(Number.isInteger(st.unlocked) ? st.unlocked : maxC + 1, 1, N);
      if (nu !== unlocked) { unlocked = nu; statChanged = true; }
      if (level > unlocked) { level = unlocked; statChanged = true; }
    } catch (e) { /* me/stats 失败不影响棋盘同步 */ }
    if (!isCurrent()) return false;
    saved.boards = saved.boards || {};
    let changed = false;
    Object.keys(cloud).forEach(k => {
      const lv = +k;
      if (!lv || lv < 1 || lv > N) return;
      const c = cloud[lv];
      const remote = { cells: strToCells(c.cells), notes: objToNotes(c.notes), seconds: c.seconds | 0 };
      const local = saved.boards[lv];
      const same = local && cellsToStr(local.cells || []) === cellsToStr(remote.cells)
        && JSON.stringify(notesToObj(local.notes || [])) === JSON.stringify(notesToObj(remote.notes))
        && (local.seconds | 0) === remote.seconds;
      const localRev = local ? local.revision | 0 : 0, cloudRev = c.revision | 0;
      const localDirty = local && !same && (local.pending
        || (localRev > 0 && localRev === cloudRev)
        || (local.pending === undefined && local.ts && c.updatedMs && local.ts >= c.updatedMs));
      if (localDirty) {
        local.pending = true;
        local.conflicted = false;
        pushSavedBoard(lv).catch(() => {});
        changed = true;
        return;
      }
      saved.boards[lv] = { cells: remote.cells, notes: remote.notes, seconds: remote.seconds, ts: c.updatedMs || (local && local.ts) || Date.now(), revision: c.revision || 0, pending: false };
      changed = true;
    });
    Object.keys(saved.boards).forEach(k => {
      const lv = +k;
      if (!lv || lv < 1 || lv > N || cloud[lv]) return;
      const b = saved.boards[lv];
      if (!b || !Array.isArray(b.cells)) return;
      b.pending = true;
      b.conflicted = false;
      changed = true;
      pushSavedBoard(lv).catch(() => {});
    });
    if (changed || statChanged) persist();
    state.loading = false;
    state.error = false;
    state.lastSynced = Date.now();
    renderSyncStatus();
    if (statChanged) render();
    return changed || statChanged;
  }

  async function initAuth() {
    if (!tokenGet()) { updateUserUI(); return; }
    try {
      const d = await apiCall('auth/me', 'GET');
      currentUser = d.user;
      activateUserStorage(currentUser);
      currentUser.expNext = d.expNext || 100;
      currentUser.levelExp = d.levelExp || 0;
        updateUserUI();
      renderLevelCard(currentUser);
      loadAchievements();
      loadDailyCard();
      const changed = await syncProgress();
      if (changed) loadLevel(level);
    } catch (err) {
      if (err.status === 401) tokenSet('');
      currentUser = null;
      activateGuestStorage();
      updateUserUI();
      setLeaderScope('all');
    }
  }

  function bindAuth() {
    $('login-btn').onclick = () => openAuth('login');
    $('guest-login').onclick = () => openAuth('login');
    $('tab-login').onclick = () => switchAuthTab('login');
    $('tab-register').onclick = () => switchAuthTab('register');
    $('auth-close').onclick = closeAuth;

    $('login-form').addEventListener('submit', async e => {
      e.preventDefault();
      const username = $('login-username').value.trim();
      const password = $('login-password').value;
      const msg = $('login-msg');
      msg.textContent = '';
      if (!username || !password) { msg.textContent = '请输入用户名和密码'; return; }
      const btn = e.target.querySelector('.auth-submit');
      btn.disabled = true; msg.style.color = 'var(--muted)'; msg.textContent = '登录中…';
      try {
        const d = await apiCall('auth/login', 'POST', { username, password });
        tokenSet(d.token); currentUser = d.user;
        activateUserStorage(currentUser);
        currentUser.expNext = d.expNext || 100;
        currentUser.levelExp = d.levelExp || 0;
        updateUserUI(); closeAuth();
        renderLevelCard(currentUser);
        loadAchievements();
        loadLeaderboard();
        loadDailyCard();
        say('欢迎回来，' + (currentUser.nickname || currentUser.username));
        const changed = await syncProgress();
        if (changed) loadLevel(level);
        if (!dailyMode && !quickMode && timerId) ensureAttemptStarted().catch(() => {});
      } catch (err) {
        msg.style.color = 'var(--red)'; msg.textContent = err.message;
      } finally { btn.disabled = false; }
    });

    $('register-form').addEventListener('submit', async e => {
      e.preventDefault();
      const username = $('reg-username').value.trim();
      const password = $('reg-password').value;
      const nickname = $('reg-nickname').value.trim();
      const msg = $('reg-msg');
      msg.textContent = '';
      if (!username || !password) { msg.textContent = '请输入用户名和密码'; return; }
      const btn = e.target.querySelector('.auth-submit');
      btn.disabled = true; msg.style.color = 'var(--muted)'; msg.textContent = '注册中…';
      try {
        const d = await apiCall('auth/register', 'POST', { username, password, nickname });
        tokenSet(d.token); currentUser = d.user;
        activateUserStorage(currentUser);
        currentUser.expNext = d.expNext || 100;
        currentUser.levelExp = d.levelExp || 0;
        updateUserUI(); closeAuth();
        renderLevelCard(currentUser);
        loadAchievements();
        loadLeaderboard();
        loadDailyCard();
        say('注册成功，欢迎加入！');
        const changed = await syncProgress();
        if (changed) loadLevel(level);
        if (!dailyMode && !quickMode && timerId) ensureAttemptStarted().catch(() => {});
      } catch (err) {
        msg.style.color = 'var(--red)'; msg.textContent = err.message;
      } finally { btn.disabled = false; }
    });

    $('user-chip').onclick = e => { e.stopPropagation(); openProfile(); };
    // 弹窗 Escape 关闭
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && $('auth-overlay').classList.contains('show')) closeAuth();
    });
  }

  bindAuth();
  document.querySelectorAll('[data-mode-size]').forEach(button => { button.onclick = () => switchMode(+button.dataset.modeSize); });
  bindShare();
  bindProfile();
  bindFriends();
  bindLeaderPeriod();
  initAuth();
  loadLeaderboard();
  loadLevel(level);

  // ===== PWA：注册 Service Worker（离线缓存，断网可玩） =====
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').then(reg => {
        const promptUpdate = () => showUpdateBanner(reg);
        if (reg.waiting && navigator.serviceWorker.controller) promptUpdate();
        reg.addEventListener('updatefound', () => {
          const installing = reg.installing;
          if (!installing) return;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) promptUpdate();
          });
        });
      }).catch(() => { /* 不支持或失败时忽略 */ });
    });
  }

  function showUpdateBanner(reg) {
    if (document.getElementById('update-banner')) return;
    const b = document.createElement('button');
    b.id = 'update-banner';
    b.type = 'button';
    b.textContent = '有新版本，点击刷新';
    b.onclick = () => {
      if (reg && reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      location.reload();
    };
    document.body.append(b);
  }
})();
