// اختبارات حماية النسخ الاحتياطي والدمج: node --test tests/backup.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBackup, incomingIsNewer } from '../js/db.js';

const good = () => ({
  version: 1, exportedAt: '2026-12-30T00:00:00.000Z',
  assets: [{ id: 1, name: 'جهاز' }], logs: [{ id: 1, assetId: 1 }],
  measurements: [], settings: { tech: 'عبدالله' },
});

test('نسخة سليمة تمر', () => {
  assert.equal(validateBackup(good()).assets.length, 1);
});

test('نسخة قديمة بلا إعدادات تمر', () => {
  const d = good(); delete d.settings;
  assert.ok(validateBackup(d));
});

test('قسم ناقص يُرفض قبل لمس البيانات', () => {
  const d = good(); delete d.logs;
  assert.throws(() => validateBackup(d), /ناقصة/);
});

test('سجل تالف يُرفض', () => {
  const d = good(); d.assets = ['ليس سجلاً'];
  assert.throws(() => validateBackup(d), /تالفة/);
});

test('رقم مكرر يُرفض', () => {
  const d = good(); d.assets = [{ id: 1 }, { id: 1 }];
  assert.throws(() => validateBackup(d), /مكرر/);
});

test('ملف ليس نسخة يُرفض', () => {
  assert.throws(() => validateBackup(null), /ليس نسخة/);
  assert.throws(() => validateBackup([1, 2]), /ليس نسخة/);
});

test('الوارد الأقدم لا يحدّث الموجود الأحدث', () => {
  const existing = { updatedAt: '2026-12-30T10:00:00Z' };
  const incoming = { updatedAt: '2026-12-29T10:00:00Z' };
  assert.equal(incomingIsNewer(existing, incoming, '2026-12-29T12:00:00Z'), false);
});

test('الوارد الأحدث يحدّث الموجود', () => {
  const existing = { updatedAt: '2026-12-29T10:00:00Z' };
  const incoming = { updatedAt: '2026-12-30T10:00:00Z' };
  assert.equal(incomingIsNewer(existing, incoming), true);
});

test('بلا وقت تحديث يُستخدم وقت تصدير النسخة', () => {
  const existing = { updatedAt: '2026-12-30T10:00:00Z' };
  assert.equal(incomingIsNewer(existing, {}, '2026-12-28T00:00:00Z'), false);
  assert.equal(incomingIsNewer(existing, {}, '2026-12-31T00:00:00Z'), true);
});

test('غياب الوقتين يبقي سلوك الدمج القديم', () => {
  assert.equal(incomingIsNewer({}, {}), true);
});
