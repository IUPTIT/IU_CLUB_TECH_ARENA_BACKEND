import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';

// Kho lưu tệp trên đĩa máy chủ. Khóa chỉ gồm chữ, số, gạch và một dấu chấm nên không thoát được khỏi thư mục gốc.
const KEY = /^[a-z0-9-]+\/[a-z0-9-]+\.[a-z0-9]+$/;

function resolve(key) {
  if (!KEY.test(key)) throw new Error(`Khóa tệp không hợp lệ: ${key}`);
  return path.join(path.resolve(config.uploadDir), key);
}

export async function putFile(key, buffer) {
  const file = resolve(key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, buffer);
}

/** Trả về null nếu tệp không còn. */
export async function getFile(key) {
  try {
    return await readFile(resolve(key));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}
