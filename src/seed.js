import { config } from './config.js';
import { connectDb, disconnectDb } from './db.js';
import { seedSchools } from './modules/schools/schools.service.js';

await connectDb(config.mongoUri);
console.log(`Đã nạp ${await seedSchools()} trường vào danh mục.`);
await disconnectDb();
