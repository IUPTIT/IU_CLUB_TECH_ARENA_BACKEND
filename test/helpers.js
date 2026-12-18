import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { connectDb, disconnectDb } from '../src/db.js';

let mongo;

/** Mở một MongoDB trong bộ nhớ cho cả tệp test. */
export async function startDb() {
  mongo = await MongoMemoryServer.create();
  await connectDb(mongo.getUri());
}

export async function stopDb() {
  await disconnectDb();
  await mongo?.stop();
}

export async function clearDb() {
  const collections = await mongoose.connection.db.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
}
