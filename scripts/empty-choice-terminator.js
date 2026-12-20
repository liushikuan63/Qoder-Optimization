#!/usr/bin/env node
'use strict';
// 供上游重试循环调用。Stop 收到 block 会继续一轮，不能用它终止重试。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { clientRoot } = require('./client-root.js');

const DEFAULT_THRESHOLD = 2;

function advance(state, event, threshold = DEFAULT_THRESHOLD) {
  const limit = Number.isSafeInteger(threshold) && threshold > 0 ? threshold : DEFAULT_THRESHOLD;
  const fingerprint = event?.prompt_fingerprint ?? event?.promptFingerprint;
  const empty = event?.choice_empty ?? event?.choiceEmpty;
  if (empty !== true || typeof fingerprint !== 'string' || !fingerprint.trim()) {
    return { state: { fingerprint: '', emptyStreak: 0 }, terminate: false };
  }
  const previous = state?.fingerprint === fingerprint ? state.emptyStreak : 0;
  const emptyStreak = previous + 1;
  return { state: { fingerprint, emptyStreak }, terminate: emptyStreak >= limit, emptyStreak, threshold: limit };
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

function main() {
  const input = JSON.parse(fs.readFileSync(0, 'utf8'));
  const session = input.session_id ?? input.sessionId;
  if (input.hook_event_name || input.hookEventName || typeof session !== 'string' || !session.trim()) return;
  const empty = input.choice_empty ?? input.choiceEmpty;
  const fingerprint = input.prompt_fingerprint ?? input.promptFingerprint;
  if (typeof empty !== 'boolean') return;
  if (empty && (typeof fingerprint !== 'string' || !fingerprint.trim())) return;

  const dir = process.env.EMPTY_CHOICE_STATE_DIR || path.join(clientRoot(), 'tmp', 'empty-choice-terminator');
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(dir, 'state.sqlite'), { timeout: 2500 });
  try {
    // 整个读改写共用写事务，避免同一轮并发上报时丢失计数。
    db.exec('BEGIN IMMEDIATE');
    db.exec('CREATE TABLE IF NOT EXISTS streaks (session TEXT PRIMARY KEY, fingerprint TEXT, emptyStreak INTEGER)');
    const key = digest(session);
    const state = db.prepare('SELECT fingerprint, emptyStreak FROM streaks WHERE session = ?').get(key);
    const result = advance(state, { choiceEmpty: empty, promptFingerprint: empty ? digest(fingerprint) : '' }, input.threshold);
    if (empty) {
      db.prepare('INSERT OR REPLACE INTO streaks VALUES (?, ?, ?)').run(key, result.state.fingerprint, result.emptyStreak);
    } else {
      db.prepare('DELETE FROM streaks WHERE session = ?').run(key);
    }
    db.exec('COMMIT');
    if (result.terminate) {
      const reason = '同一上下文已连续 ' + result.emptyStreak + ' 次返回空 choice。请停止重复提交，压缩历史或在新会话继续。';
      console.log(JSON.stringify({ decision: 'block', reason }));
    }
  } finally {
    db.close();
  }
}

if (require.main === module) {
  try { main(); } catch { /* 无法确认连续次数时，由调用方按自己的重试预算处理。 */ }
}

module.exports = { advance, DEFAULT_THRESHOLD };
