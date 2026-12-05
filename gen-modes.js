// 生成新模式固定题库与服务端答案，保留经典 9×9 题库原样。
const fs = require('node:fs');
const path = require('node:path');
const modes = require('./sudoku-modes.js');
const data = {}, answers = {};
for (const size of [4, 6]) {
  let seed = size * 997;
  const random = () => { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646; };
  const used = new Set(), items = [];
  while (items.length < 100) {
    const target = size === 4 ? 9 - Math.floor(items.length / 25) : 23 - Math.floor(items.length / 10);
    const puzzle = modes.generate(size, target, random), cells = puzzle.cells.join('');
    if (used.has(cells)) continue;
    used.add(cells);
    items.push({ c: cells });
    answers[modes.config(size).offset + items.length] = puzzle.solution.join('');
  }
  data[size] = items;
}
fs.writeFileSync(path.join(__dirname, 'sudoku-mode-data.js'), '// 标准小棋盘题库，每种模式 100 道唯一解题目。\nwindow.SUDOKU_MODE_DATA = ' + JSON.stringify(data) + ';\n');
fs.writeFileSync(path.join(__dirname, 'api/sudoku-mode-answers.php'), '<?php\n// 由 gen-modes.js 生成，仅在服务端使用。\nreturn array(\n' + Object.entries(answers).map(([level, answer]) => `    ${level} => '${answer}'`).join(',\n') + '\n);\n');
console.log('已生成 4×4 与 6×6 各 100 道唯一解题目');
