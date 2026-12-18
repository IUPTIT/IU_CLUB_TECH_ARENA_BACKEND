import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { startDb, stopDb } from './helpers.js';

before(startDb);
after(stopDb);

test('GET /api/health báo máy chủ và cơ sở dữ liệu đang chạy', async () => {
  const res = await request(createApp()).get('/api/health');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, { status: 'ok', db: 'connected' });
});

test('đường dẫn lạ trả 404 có mã lỗi', async () => {
  const res = await request(createApp()).get('/api/khong-co');
  assert.equal(res.status, 404);
  assert.equal(res.body.error.code, 'NOT_FOUND');
});
