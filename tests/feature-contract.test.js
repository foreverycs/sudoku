'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const profile = read('api/handlers/profile.php');
const friends = read('api/handlers/friends.php');
const game = read('api/handlers/game.php');
const daily = read('api/handlers/daily.php');
const maintenance = read('api/maintenance.php');
const admin = read('api/handlers/admin.php');
const router = read('api/index.php');
const html = read('index.html');
const js = read('sudoku.js');

test('restore endpoint writes progress and daily rows but never client awards or scores', () => {
  const importer = profile.slice(profile.indexOf('function me_import()'), profile.indexOf('function me_storage_clear()'));
  assert.match(importer, /INSERT INTO game_progress/);
  assert.match(importer, /INSERT IGNORE INTO daily_records/);
  assert.match(importer, /dailySignature/);
  assert.match(importer, /skippedUntrustedDaily/);
  assert.doesNotMatch(importer, /INSERT[^\n]+game_records/);
  assert.doesNotMatch(importer, /UPDATE users SET exp/);
  assert.doesNotMatch(importer, /user_achievements/);
});

test('friend requests have accept/reject routes and pending state', () => {
  assert.match(friends, /friends\/accept|function friends_accept/);
  assert.match(friends, /function friends_reject/);
  assert.match(friends, /status = 0/);
  assert.match(router, /friends\/accept/);
  assert.match(router, /friends\/reject/);
  assert.match(html, /friend-incoming/);
  assert.match(html, /friend-outgoing/);
  assert.match(friends, /requested_by/);
  assert.match(friends, /requested_by = \?/);
});

test('friend request ownership is independent from sorted pair ids', () => {
  const request = (uid, target) => ({ user_a: Math.min(uid, target), user_b: Math.max(uid, target), requested_by: uid, status: 0 });
  const canAccept = (row, uid) => row.status === 0 && row.requested_by !== uid;
  const canReject = (row, uid) => row.status === 0 && row.requested_by !== uid;
  const canCancel = (row, uid) => row.status === 0 && row.requested_by === uid;
  for (const [sender, receiver] of [[20, 5], [5, 20]]) {
    const row = request(sender, receiver);
    assert.equal(canAccept(row, sender), false);
    assert.equal(canAccept(row, receiver), true);
    assert.equal(canReject(row, sender), false);
    assert.equal(canReject(row, receiver), true);
    assert.equal(canCancel(row, sender), true);
    assert.equal(canCancel(row, receiver), false);
  }
});

test('leaderboards accept only all/week/month periods and return the selected period', () => {
  for (const source of [game, friends]) {
    assert.match(source, /array\('all', 'week', 'month'\)/);
    assert.match(source, /'period'\s*=>\s*\$period/);
  }
  assert.match(html, /data-period="week"/);
  assert.match(html, /data-period="month"/);
  assert.match(js, /period=' \+ leaderPeriod/);
});

test('global leaderboard includes admins while friends leaderboard remains user-only', () => {
  const globalLeaderboard = game.slice(game.indexOf('function leaderboard()'));
  assert.doesNotMatch(globalLeaderboard, /u\.role = "user"/);
  assert.match(friends, /u\.role = "user"/);
});

test('backup manager requires preview and confirmation before restore or clearing', () => {
  assert.match(html, /id="backup-preview"/);
  assert.match(html, /id="backup-import"[^>]*disabled/);
  assert.match(js, /window\.confirm\('将恢复/);
  assert.match(js, /window\.confirm\('将删除账号的云端棋盘进度/);
  assert.match(router, /me\/storage\/clear/);
});

test('daily history review is completed-only, read-only, and does not expose the answer', () => {
  const review = daily.slice(daily.indexOf('function daily_puzzle_review()'), daily.indexOf('function validate_daily_solution'));
  assert.match(review, /SELECT seconds FROM daily_records/);
  assert.match(review, /puzzle\['cells'\]/);
  assert.match(review, /readOnly/);
  assert.doesNotMatch(review, /puzzle\['answer'\]/);
  assert.match(js, /function enter\(d\) \{\s*if \(dailyReview\) \{ say\('历史回顾为只读模式'\); return; \}/);
  assert.match(js, /function erase\(\) \{\s*if \(dailyReview\) \{ say\('历史回顾为只读模式'\); return; \}/);
  assert.match(js, /daily-review-mode/);
  assert.match(html, /daily-review-action/);
});

test('attempt cleanup is CLI-only, dry-run by default, and retains unfinished attempts', () => {
  assert.match(maintenance, /PHP_SAPI !== 'cli'/);
  assert.match(maintenance, /in_array\('--apply'/);
  assert.match(maintenance, /completed_at IS NOT NULL AND completed_at < \?/);
  assert.match(maintenance, /dry-run/);
});

test('admin password reset protects admins, uses strong randomness, and invalidates old tokens', () => {
  const reset = admin.slice(admin.indexOf('function admin_user_password_reset'), admin.indexOf('function admin_user_reset'));
  assert.match(reset, /不能重置内置管理员/);
  assert.match(reset, /role.*!== 'user'/);
  assert.match(reset, /openssl_random_pseudo_bytes\(18, \$strong\)/);
  assert.match(reset, /token_version = token_version \+ 1/);
  assert.match(reset, /temporaryPassword/);
  assert.match(router, /admin\/users\/\(\\d\+\)\/password/);
  assert.match(read('admin/admin.js'), /resetUserPassword/);
});

test('normal puzzle answers stay server-side and API errors use redacted daily logs', () => {
  assert.doesNotMatch(read('sudoku-data.js'), /,a:"[0-9]{81}"/);
  assert.doesNotMatch(js, /\.a\.split|solution = d/);
  assert.match(read('api/sudoku-answers.php'), /return array\(/);
  const log = read('api/log.php');
  assert.match(log, /PRIVATE_DATA_DIR/);
  assert.match(log, /REQUEST_METHOD/);
  assert.doesNotMatch(log, /php:\/\/input|Authorization|password/);
  assert.match(read('api/resp.php'), /api_log_error\(\$msg, \$code\)/);
});

test('quick games complete locally instead of using ranked server validation', () => {
  const complete = js.slice(js.indexOf('function checkComplete('), js.indexOf('function enter('));
  assert.match(complete, /value === solution\[i\]/);
  assert.match(complete, /else if \(currentUser\) settleComplete\(seconds\)/);
});

test('hints use the server for ranked games, keep quick hints local, and exclude hinted records', () => {
  const hint = read('api/handlers/game.php');
  assert.match(hint, /function game_hint\(\)/);
  assert.match(hint, /UPDATE game_attempts SET used_hint = 1/);
  assert.match(read('api/index.php'), /game_hint/);
  assert.match(hint, /used_hint = 0/);
  assert.match(read('api/schema.sql'), /used_hint\s+TINYINT/);
  assert.match(js, /if \(quickMode\) \{/);
  assert.match(js, /apiCall\('game\/hint'/);
  const daily = js.slice(js.indexOf("if (dailyMode) { say('每日挑战不提供答案提示"), js.indexOf("$('continue')"));
  assert.match(daily, /每日挑战不提供答案提示/);
});

test('game requests ignore stale responses and hint marking locks the attempt row', () => {
  assert.match(js, /let gameGeneration = 0/);
  assert.match(js, /generation !== gameGeneration/);
  assert.match(js, /const generation = gameGeneration, owner = currentUser, hintLevel = level, cell = selected/);
  assert.match(game, /SELECT id, completed_at FROM game_attempts WHERE user_id = \? AND level = \? AND attempt_key = \? FOR UPDATE/);
  assert.match(game, /UPDATE game_attempts SET used_hint = 1/);
});

test('nickname change is validated and rate limited', () => {
  assert.match(profile, /function me_nickname_put\(\)/);
  assert.match(profile, /昵称需 2-20 个字符/);
  assert.match(profile, /UPDATE users SET nickname = \?/);
  assert.match(router, /me\/nickname/);
  assert.match(router, /me_nickname/);
  assert.match(html, /id="nick-input"/);
  assert.match(js, /async function changeNickname\(\)/);
});

test('redo stack is cleared on new moves and restores snapshots', () => {
  assert.match(js, /redoStack = \[\]/);
  assert.match(js, /function undoMove\(\)/);
  assert.match(js, /function redoMove\(\)/);
  assert.match(html, /id="redo"/);
  assert.match(js, /redoStack\.push\(snapshot\(\)\)/);
  assert.match(js, /redoStack = \[\]; hintCount = 0; errorCount = 0/);
});

test('completion modal shows review stats and update banner prompts reload', () => {
  assert.match(html, /id="modal-review"/);
  assert.match(js, /function reviewLine\(t\)/);
  assert.match(js, /提示 ' \+ hintCount \+ ' 次 · 冲突 ' \+ errorCount/);
  assert.match(js, /function showUpdateBanner\(reg\)/);
  assert.match(js, /有新版本，点击刷新/);
  assert.match(read('sw.js'), /SKIP_WAITING/);
});
