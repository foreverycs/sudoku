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
    input: '<?php\nrequire_once ' + literal(path.join(root, 'api/modes.php').replaceAll('\\', '/')) + ';\n' + code, encoding: 'utf8', cwd: root, timeout: 10000, windowsHide: true
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

phpTest('笔记索引覆盖全部 81 格，并拒绝越界和非规范索引', () => {
  const result = runPhp(`
    $valid = true;
    for ($i = 0; $i < 81; $i++) $valid = $valid && sudoku_notes_valid(array($i => array(1)), 1);
    foreach (array('-1', '81', '99', '00', '01', '1.5', '1x') as $key) $valid = $valid && !sudoku_notes_valid(array($key => array(1)), 1);
    echo json_encode($valid);
  `);
  assert.equal(result, true);
});

const importHandler = section('api/handlers/profile.php', 'function me_import()', '/** POST me/storage/clear');

phpTest('服务端三种尺寸校验、答案和笔记边界独立，拒绝跨模式提交', () => {
  const validator = section('api/handlers/game.php', 'function validate_solution(', '/** 生成 UUID');
  const result = runPhp(`
    function load_sudoku_answers() { return require 'api/sudoku-answers.php'; }
    ${validator}
    $result = array();
    foreach (array(1 => 9, 101 => 4, 201 => 6) as $level => $size) {
      $answer = sudoku_answer($level);
      $last = $size * $size - 1;
      $result[] = validate_solution($answer, $level);
      $result[] = !validate_solution(str_repeat('1', $size * $size), $level);
      $result[] = sudoku_cells_valid(str_repeat('0', $size * $size), $level);
      $result[] = !sudoku_cells_valid(str_repeat('0', $size * $size - 1), $level);
      $result[] = sudoku_notes_valid(array($last => array($size)), $level);
      $result[] = !sudoku_notes_valid(array($last + 1 => array(1)), $level);
      $result[] = !sudoku_notes_valid(array(0 => array($size + 1)), $level);
      $result[] = !sudoku_notes_valid(array(0 => array(1.5)), $level);
    }
    $result[] = !validate_solution(sudoku_answer(1), 101);
    $result[] = !sudoku_cells_valid(str_repeat('7', 36), 201);
    $result[] = sudoku_mode(301) === false;
    echo json_encode($result);
  `);
  assert.ok(result.length >= 27);
  assert.ok(result.every(Boolean));
});

phpTest('服务端解锁按模式范围查询，经典通关不会解锁小棋盘后续关卡', () => {
  const unlock = section('api/handlers/game.php', 'function require_unlocked_level(', '/** POST game/hint');
  const result = runPhp(`
    $records = array(1, 2, 3, 201, 202);
    function fail($message, $code = 400) { throw new Exception($message); }
    class UnlockDb {
      function prepare($sql) { return new UnlockStatement($sql); }
    }
    class UnlockStatement {
      private $from; private $to;
      function __construct($sql) { preg_match('/BETWEEN (\\d+) AND (\\d+)/', $sql, $m); $this->from = (int)$m[1]; $this->to = (int)$m[2]; }
      function execute($params) { if ($params !== array(12)) throw new Exception('账号错误'); }
      function fetchColumn() { $max = 0; foreach ($GLOBALS['records'] as $lv) if ($lv >= $this->from && $lv <= $this->to) $max = max($max, $lv); return $max; }
    }
    function db() { return new UnlockDb(); }
    ${unlock}
    $result = array();
    foreach (array(4 => true, 5 => false, 101 => true, 102 => false, 203 => true, 204 => false) as $level => $allowed) {
      try { require_unlocked_level(12, $level); $actual = true; } catch (Exception $e) { $actual = false; }
      $result[] = $actual === $allowed;
    }
    echo json_encode($result);
  `);
  assert.deepEqual(result, Array(6).fill(true));
});

phpTest('新模式真实结算处理函数写入独立关卡，提示局不产生最佳和经典勋章', () => {
  const complete = section('api/handlers/game.php', 'function game_complete()', '/** GET achievements');
  const validate = section('api/handlers/game.php', 'function validate_solution(', '/** 生成 UUID');
  const exp = section('api/handlers/game.php', 'function difficulty_exp(', '/** 用户统计');
  for (const [level, usedHint] of [[101, false], [201, false], [101, true]]) {
    const result = runPhp(`
      $writes = array(); $targetLevel = ${level}; $usedHint = ${usedHint ? 1 : 0};
      function current_user() { return array('uid' => 12); }
      function body() { return array('level' => $GLOBALS['targetLevel'], 'seconds' => 10, 'attempt_key' => 'test', 'cells' => sudoku_answer($GLOBALS['targetLevel'])); }
      function ok($data) { echo json_encode(array('ok' => true, 'data' => $data, 'writes' => $GLOBALS['writes'])); exit; }
      function fail($message, $code = 400) { echo json_encode(array('ok' => false, 'error' => $message)); exit; }
      function require_unlocked_level($uid, $level) { if ($level !== $GLOBALS['targetLevel']) throw new Exception('模式编号错误'); }
      function user_stats($uid) { return array(); }
      function achievement_met($type, $value, $stats, $uid) { throw new Exception('小棋盘不得判定经典勋章'); }
      function calc_level($exp) { return 1; } function level_exp_into($exp, $level) { return $exp; } function exp_needed($level) { return 100; }
      class CompleteDb {
        function beginTransaction() {} function commit() {} function inTransaction() { return false; }
        function prepare($sql) { return new CompleteStatement($sql); }
      }
      class CompleteStatement {
        private $sql;
        function __construct($sql) { $this->sql = $sql; }
        function execute($params) {
          if (strpos($this->sql, 'INSERT INTO game_records') === 0) $GLOBALS['writes'][] = $params;
        }
        function fetch() {
          $sql = $this->sql;
          if (strpos($sql, 'SELECT id, started_at') === 0) return array('id' => 1, 'started_at' => '2026-12-05 00:00:00', 'completed_at' => null, 'used_hint' => $GLOBALS['usedHint']);
          if (strpos($sql, 'SELECT GREATEST') === 0) return array('elapsed' => 4);
          if (strpos($sql, 'SELECT COUNT(*) AS cnt') === 0) return array('cnt' => 0, 'valid_cnt' => 0, 'best' => 0);
          if (strpos($sql, 'SELECT MIN(seconds)') === 0) return array('best_seconds' => $GLOBALS['usedHint'] ? null : 10);
          if (strpos($sql, 'SELECT exp, level') === 0) return array('exp' => 0, 'level' => 1);
          return array('id' => 12);
        }
        function fetchAll() { return array(array('unlocked' => false, 'cond_type' => 'best_seconds_lt', 'cond_value' => 60)); }
      }
      function db() { return new CompleteDb(); }
      ${validate}
      ${exp}
      ${complete}
      game_complete();
    `);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.writes.length, 1);
    assert.equal(result.writes[0][1], level);
    assert.equal(result.writes[0][4], usedHint ? 1 : 0);
    assert.equal(result.data.isRecord, !usedHint);
    assert.deepEqual(result.data.newAchievements, []);
    assert.equal(result.data.expGain, level === 201 ? 20 : usedHint ? 7 : 12);
  }
});

phpTest('备份导入接受不同尺寸的独立关卡，拒绝尺寸和编号不匹配', () => {
  for (const [level, count, valid] of [[101, 16, true], [201, 36, true], [1, 16, false], [101, 81, false], [301, 81, false]]) {
    const result = runPhp(`
      function current_user() { return array('uid' => 12); }
      function body() { return ${phpJson({ version: 2, progress: [{ level, cells: '0'.repeat(count), notes: {}, seconds: 10 }] })}; }
      function ok($data) { echo json_encode(true); exit; }
      function fail($message, $code = 400) { echo json_encode(false); exit; }
      class BackupDb {
        function beginTransaction() {} function commit() {}
        function prepare($sql) { return new BackupStatement(); }
      }
      class BackupStatement { function execute($params) {} function fetch() { return false; } }
      function db() { return new BackupDb(); }
      ${importHandler}
      me_import();
    `);
    assert.equal(result, valid, '关卡 ' + level + ' / ' + count + ' 格');
  }
});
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
    { records: [{ level: 100, seconds: 40, used_hint: 1 }], completed: [100], unlocked: 100, best: {} }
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
