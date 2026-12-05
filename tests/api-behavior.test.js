'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const php = process.env.PHP_BINARY || 'php';
const probe = spawnSync(php, ['-n', '-v'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
const available = !probe.error && probe.status === 0;
if (process.env.PHP_BINARY && !available) throw new Error('PHP_BINARY 指定的 PHP 无法运行');
const phpTest = (name, fn) => test(name, { skip: available ? false : '需要 PHP；可通过 PHP_BINARY 指定解释器' }, fn);
const literal = text => "base64_decode('" + Buffer.from(text).toString('base64') + "')";
const phpJson = value => 'json_decode(' + literal(JSON.stringify(value)) + ', true)';

function section(file, start, end) {
  const source = read(file), from = source.indexOf(start), to = source.indexOf(end, from);
  assert.ok(from >= 0 && to > from, '找不到 PHP 测试函数：' + start);
  return source.slice(from, to);
}

// Run actual PHP handler functions without loading config.php or connecting to a database.
function runPhp(code) {
  const result = spawnSync(php, ['-n', '-d', 'display_errors=stderr', '-d', 'log_errors=0'], {
    input: '<?php\n' + code, encoding: 'utf8', cwd: root, timeout: 10000, windowsHide: true
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

test('备份笔记索引覆盖全部 81 格，并拒绝越界和非规范索引', () => {
  const match = read('api/handlers/profile.php').match(/preg_match\('\/([^']+)\/D', \(string\)\$k\)/);
  assert.ok(match);
  const pattern = new RegExp(match[1]);
  for (let i = 0; i < 81; i++) assert.equal(pattern.test(String(i)), true, '格子 ' + i);
  for (const key of ['-1', '81', '99', '00', '01', '1.5', '1x']) assert.equal(pattern.test(key), false, key);
});

const importHandler = section('api/handlers/profile.php', 'function me_import()', '/** POST me/storage/clear');
function importBackup(notes) {
  return runPhp(`
    $writes = array();
    function current_user() { return array('uid' => 12); }
    function body() { return ${phpJson({ version: 2, progress: [{ level: 1, cells: '0'.repeat(81), notes, seconds: 10 }], daily: [] })}; }
    function ok($data) { echo json_encode(array('ok' => true, 'data' => $data, 'writes' => $GLOBALS['writes'])); exit; }
    function fail($message, $code = 400, $extra = null) { echo json_encode(array('ok' => false, 'error' => $message, 'writes' => $GLOBALS['writes'])); exit; }
    class ImportDb {
      function beginTransaction() {}
      function commit() {}
      function prepare($sql) { return new ImportStatement($sql); }
    }
    class ImportStatement {
      private $sql;
      function __construct($sql) { $this->sql = $sql; }
      function execute($params) {
        if (strpos($this->sql, 'INSERT INTO game_progress (') === 0) $GLOBALS['writes'][] = $params;
      }
      function fetch() { return false; }
    }
    function db() { return new ImportDb(); }
    ${importHandler}
    me_import();
  `);
}

phpTest('PHP 备份导入可恢复前十格及其余所有格子的笔记，包括导出格式的 JSON 字符串', () => {
  const notes = Object.fromEntries(Array.from({ length: 81 }, (_, i) => [i, [i % 9 + 1]]));
  for (const value of [notes, JSON.stringify(notes)]) {
    const result = importBackup(value);
    assert.equal(result.ok, true);
    assert.equal(result.data.restoredLevels, 1);
    assert.equal(result.writes.length, 1);
    const restored = JSON.parse(result.writes[0][3]);
    assert.equal(Object.keys(restored).length, 81);
    for (let i = 0; i < 81; i++) assert.deepEqual(restored[i], notes[i]);
  }
});

phpTest('PHP 备份导入在写数据库前拒绝越界、伪索引和非法笔记值', () => {
  for (const notes of [{ '-1': [1] }, { 81: [1] }, { '01': [1] }, { '0\n': [1] }, { 0: [0] }, { 0: [10] }, { 0: '1' }]) {
    const result = importBackup(notes);
    assert.equal(result.ok, false, JSON.stringify(notes));
    assert.deepEqual(result.writes, []);
  }
});

phpTest('PHP 统计接口将提示通关与无提示最佳分开，解锁范围封顶 100', () => {
  const handler = section('api/handlers/game.php', 'function me_stats()', '/** 排序：');
  const scenarios = [
    { records: [], completed: [], unlocked: 1, best: {} },
    { records: [{ level: 1, seconds: 40, used_hint: 1 }], completed: [1], unlocked: 2, best: {} },
    { records: [{ level: 1, seconds: 40, used_hint: 1 }, { level: 2, seconds: 100, used_hint: 0 }, { level: 2, seconds: 80, used_hint: 0 }], completed: [1, 2], unlocked: 3, best: { 2: 80 } },
    { records: [{ level: 100, seconds: 40, used_hint: 1 }], completed: [100], unlocked: 100, best: {} },
    { records: [{ level: 1, seconds: 80, used_hint: 0 }, { level: 101, seconds: 10, used_hint: 0 }, { level: 201, seconds: 20, used_hint: 1 }], completed: [1], unlocked: 2, best: { 1: 80 } }
  ];
  for (const scenario of scenarios) {
    const result = runPhp(`
      $records = ${phpJson(scenario.records)};
      $queries = array();
      function current_user() { return array('uid' => 12); }
      function user_stats($uid) {
        $max = 0;
        foreach ($GLOBALS['records'] as $row) $max = max($max, $row['level']);
        return array('max_level' => $max);
      }
      function ok($data) { echo json_encode(array('data' => $data, 'queries' => $GLOBALS['queries'])); exit; }
      class StatsDb {
        function prepare($sql) { $GLOBALS['queries'][] = $sql; return new StatsStatement($sql); }
      }
      class StatsStatement {
        private $sql;
        function __construct($sql) { $this->sql = $sql; }
        function execute($params) { if ($params !== array(12)) throw new Exception('错误的账号范围'); }
        function fetchAll() {
          $levels = array();
          foreach ($GLOBALS['records'] as $row) {
            if (strpos($this->sql, 'level BETWEEN 1 AND 100') !== false && ($row['level'] < 1 || $row['level'] > 100)) continue;
            if (strpos($this->sql, 'used_hint = 0') !== false && $row['used_hint']) continue;
            $level = $row['level'];
            $levels[$level] = isset($levels[$level]) ? min($levels[$level], $row['seconds']) : $row['seconds'];
          }
          ksort($levels);
          $rows = array();
          foreach ($levels as $level => $best) $rows[] = array('level' => $level, 'best' => $best);
          return $rows;
        }
      }
      function db() { return new StatsDb(); }
      ${handler}
      me_stats();
    `);
    assert.deepEqual(result.data.completedLevels, scenario.completed);
    assert.equal(result.data.unlocked, scenario.unlocked);
    assert.deepEqual(Object.fromEntries(Object.entries(result.data.bestByLevel)), scenario.best);
    assert.match(result.queries[0], /SELECT DISTINCT level/);
    assert.doesNotMatch(result.queries[0], /used_hint/);
    assert.match(result.queries[1], /used_hint = 0/);
  }
});

function privateDirectory(t) {
  const base = process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : os.tmpdir();
  fs.mkdirSync(base, { recursive: true });
  const dir = fs.mkdtempSync(path.join(base, 'sudoku-api-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

phpTest('PHP 500/503 响应隐藏内部信息，仅私有日志保留详情，并通过请求编号关联', t => {
  const dir = privateDirectory(t), detail = 'SQLSTATE[42S02]: internal_database.secret_table';
  for (const code of [500, 503]) {
    const response = runPhp(`
      define('PRIVATE_DATA_DIR', ${literal(dir)});
      $_GET['r'] = 'progress/1'; $_SERVER['REQUEST_METHOD'] = 'PUT';
      require ${literal(path.join(root, 'api/resp.php'))};
      fail(${literal(detail)}, ${code}, array('internal' => ${literal(detail)}));
    `);
    assert.equal(response.ok, false);
    assert.doesNotMatch(JSON.stringify(response), /SQLSTATE|internal_database|secret_table/);
    assert.deepEqual(Object.keys(response.extra), ['requestId']);
    assert.ok(response.error.includes(response.extra.requestId));
    const logs = fs.readdirSync(path.join(dir, 'logs')).flatMap(file =>
      fs.readFileSync(path.join(dir, 'logs', file), 'utf8').trim().split('\n').map(JSON.parse));
    const matches = logs.filter(line => line.requestId === response.extra.requestId);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].message, detail);
    assert.equal(matches[0].code, code);
  }
});

phpTest('PHP 409 响应保留冲突信息，不生成服务器错误日志', t => {
  const dir = privateDirectory(t);
  const response = runPhp(`
    define('PRIVATE_DATA_DIR', ${literal(dir)});
    require ${literal(path.join(root, 'api/resp.php'))};
    fail('进度冲突', 409, array('revision' => 4));
  `);
  assert.equal(response.error, '进度冲突');
  assert.deepEqual(response.extra, { revision: 4 });
  assert.deepEqual(fs.readdirSync(dir), []);
});
