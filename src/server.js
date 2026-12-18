import { createApp } from './app.js';
import { config } from './config.js';
import { connectDb } from './db.js';

await connectDb(config.mongoUri);
createApp().listen(config.port, () => {
  console.log(`RIPT Tech Arena API chạy ở cổng ${config.port} (${config.env})`);
});
