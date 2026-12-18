import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { seedSchools } from '../src/modules/schools/schools.service.js';
import { startDb, stopDb } from './helpers.js';

const app = createApp();

before(async () => {
  await startDb();
  await seedSchools();
});
after(stopDb);

test('nạp danh mục hai lần không tạo trường trùng', async () => {
  const first = await request(app).get('/api/schools');
  await seedSchools();
  const second = await request(app).get('/api/schools');
  assert.equal(second.body.schools.length, first.body.schools.length);
});

test('lọc trường theo tỉnh', async () => {
  const res = await request(app).get('/api/schools').query({ province: 'Hà Nội' });
  assert.equal(res.status, 200);
  assert.ok(res.body.schools.length > 0);
  assert.ok(res.body.schools.every((s) => s.province === 'Hà Nội'));
});

test('tìm trường không cần gõ dấu', async () => {
  const res = await request(app).get('/api/schools').query({ q: 'chu van an' });
  assert.deepEqual(res.body.schools.map((s) => s.name), ['THPT Chu Văn An']);
});

test('ký tự đặc biệt trong ô tìm không làm hỏng truy vấn', async () => {
  const res = await request(app).get('/api/schools').query({ q: '(.*' });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.schools, []);
});

test('danh sách tỉnh có kèm miền', async () => {
  const res = await request(app).get('/api/provinces');
  assert.ok(res.body.provinces.some((p) => p.name === 'Hà Nội' && p.region === 'BAC'));
});
