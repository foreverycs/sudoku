(function (root) {
  'use strict';
  const modes = {
    4: { size: 4, rows: 2, cols: 2, offset: 100, name: '简单 4×4' },
    6: { size: 6, rows: 2, cols: 3, offset: 200, name: '普通 6×6' },
    9: { size: 9, rows: 3, cols: 3, offset: 0, name: '经典 9×9' }
  };
  function config(size) { return modes[size] || modes[9]; }
  function decode(level) {
    const size = level > 200 ? 6 : level > 100 ? 4 : 9;
    const mode = config(size), local = level - mode.offset;
    return Number.isInteger(level) && local >= 1 && local <= 100 ? { size, level: local } : null;
  }
  function peers(a, b, size) {
    const m = config(size), ar = Math.floor(a / m.size), ac = a % m.size;
    const br = Math.floor(b / m.size), bc = b % m.size;
    return ar === br || ac === bc || (Math.floor(ar / m.rows) === Math.floor(br / m.rows) && Math.floor(ac / m.cols) === Math.floor(bc / m.cols));
  }
  // MRV 回溯同时用于题库生成验证和快速对局，最多统计两个解。
  function countSolutions(cells, size, limit = 2) {
    const m = config(size), total = m.size * m.size, board = cells.slice();
    if (board.length !== total || board.some((v, i) => !Number.isInteger(v) || v < 0 || v > m.size || (v && board.some((w, j) => j < i && w === v && peers(i, j, size))))) return 0;
    let count = 0;
    function visit() {
      let best = -1, options = null;
      for (let i = 0; i < total; i++) if (!board[i]) {
        const choices = [];
        for (let d = 1; d <= m.size; d++) if (!board.some((v, j) => v === d && peers(i, j, size))) choices.push(d);
        if (!choices.length) return;
        if (!options || choices.length < options.length) { best = i; options = choices; if (choices.length === 1) break; }
      }
      if (best < 0) { count++; return; }
      for (const value of options) { board[best] = value; visit(); board[best] = 0; if (count >= limit) return; }
    }
    visit();
    return count;
  }
  function generate(size, target, random = Math.random) {
    const m = config(size), n = m.size;
    const shuffle = list => {
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(random() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      return list;
    };
    const range = length => Array.from({ length }, (_, i) => i);
    const digits = shuffle(range(n).map(i => i + 1));
    const rows = shuffle(range(n / m.rows)).flatMap(b => shuffle(range(m.rows)).map(i => b * m.rows + i));
    const cols = shuffle(range(n / m.cols)).flatMap(b => shuffle(range(m.cols)).map(i => b * m.cols + i));
    const solution = range(n * n).map(i => digits[(rows[Math.floor(i / n)] * m.cols + Math.floor(rows[Math.floor(i / n)] / m.rows) + cols[i % n]) % n]);
    const cells = solution.slice();
    let clues = n * n;
    for (const i of shuffle(range(n * n))) {
      if (clues <= target) break;
      const value = cells[i]; cells[i] = 0;
      if (countSolutions(cells, size) === 1) clues--; else cells[i] = value;
    }
    return { cells, solution };
  }
  root.SudokuModes = { config, decode, peers, countSolutions, generate };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SudokuModes;
})(typeof window !== 'undefined' ? window : globalThis);
