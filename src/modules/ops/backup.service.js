import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gunzip, gzip } from 'node:zlib';
import mongoose from 'mongoose';
import { config } from '../../config.js';
import { listRounds } from '../rounds/rounds.service.js';

const { EJSON } = mongoose.mongo.BSON;
const zip = promisify(gzip);
const unzip = promisify(gunzip);
const NAME = /^backup-\d{8}-\d{6}-[a-z0-9-]+\.json\.gz$/;
const dir = () => path.resolve(config.backupDir);
const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);

/**
 * Sao lưu toàn bộ cơ sở dữ liệu thành một tệp nén trên đĩa máy chủ.
 * Tệp chứa cả thông tin cá nhân và mật khẩu đã băm: giữ thư mục này ngoài tầm truy cập công khai.
 */
export async function createBackup(tag = 'manual', now = new Date()) {
  const collections = await mongoose.connection.db.collections();
  const data = {};
  let documents = 0;
  for (const c of collections) {
    data[c.collectionName] = await c.find({}).toArray();
    documents += data[c.collectionName].length;
  }
  const body = await zip(EJSON.stringify({ createdAt: now.toISOString(), database: mongoose.connection.name, data }, { relaxed: false }));
  await mkdir(dir(), { recursive: true });
  const file = `backup-${stamp(now)}-${tag.toLowerCase().replace(/[^a-z0-9-]/g, '')}.json.gz`;
  await writeFile(path.join(dir(), file), body);
  return { file, sizeKb: Math.ceil(body.length / 1024), collections: collections.length, documents, createdAt: now.toISOString() };
}

export async function listBackups() {
  const names = (await readdir(dir()).catch(() => [])).filter((n) => NAME.test(n)).sort().reverse();
  return Promise.all(
    names.slice(0, 20).map(async (file) => {
      const info = await stat(path.join(dir(), file));
      return { file, sizeKb: Math.ceil(info.size / 1024), createdAt: info.mtime.toISOString() };
    }),
  );
}

/** Khôi phục từ một tệp sao lưu. Chỉ chạy khi cơ sở dữ liệu đang trống, để không ghi đè dữ liệu đang có. */
export async function restoreBackup(file) {
  if (!NAME.test(path.basename(file))) throw new Error('Tên tệp sao lưu không hợp lệ.');
  const db = mongoose.connection.db;
  for (const c of await db.collections()) {
    if ((await c.estimatedDocumentCount()) > 0) {
      throw new Error(`Cơ sở dữ liệu "${mongoose.connection.name}" đang có dữ liệu (${c.collectionName}). Chỉ khôi phục vào cơ sở dữ liệu trống.`);
    }
  }
  const { data } = EJSON.parse((await unzip(await readFile(file))).toString('utf8'), { relaxed: false });
  let documents = 0;
  for (const [name, docs] of Object.entries(data)) {
    if (docs.length === 0) continue;
    await db.collection(name).insertMany(docs);
    documents += docs.length;
  }
  return { collections: Object.keys(data).length, documents };
}

export const BACKUP_RULES = { beforeStartMinutes: 120, afterEndMinutes: 15, windowMinutes: 10 };

/**
 * Sao lưu tự động quanh mỗi đêm thi: 2 giờ trước giờ mở đề và 15 phút sau giờ đóng.
 * Gọi mỗi phút; mỗi mốc chỉ tạo một tệp nhờ nhãn trong tên tệp.
 */
export async function runScheduledBackups(now = new Date()) {
  const made = [];
  const existing = (await listBackups()).map((b) => b.file);
  for (const round of await listRounds()) {
    const marks = [
      [`r${round.roundNo}-truoc-thi`, new Date(new Date(round.startsAt).getTime() - BACKUP_RULES.beforeStartMinutes * 60000)],
      [`r${round.roundNo}-sau-thi`, new Date(new Date(round.endsAt).getTime() + BACKUP_RULES.afterEndMinutes * 60000)],
    ];
    for (const [tag, at] of marks) {
      const late = (now - at) / 60000;
      if (late < 0 || late >= BACKUP_RULES.windowMinutes) continue;
      const day = stamp(at).slice(0, 8);
      if (existing.some((f) => f.startsWith(`backup-${day}`) && f.endsWith(`-${tag}.json.gz`))) continue;
      made.push(await createBackup(tag, now));
    }
  }
  return made;
}
