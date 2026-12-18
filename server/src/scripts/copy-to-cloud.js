/**
 * Copies the local database into an empty cloud database (for example MongoDB Atlas).
 * Put CLOUD_MONGODB_URI=... in server/.env, then run: node src/scripts/copy-to-cloud.js
 * The local database is only read. It refuses to write into a database that already has users.
 */
require('dotenv').config();
const mongoose = require('mongoose');

async function main() {
  const target = process.env.CLOUD_MONGODB_URI;
  if (!target) throw new Error('CLOUD_MONGODB_URI is not set in server/.env');
  const from = await mongoose.createConnection(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/intervai').asPromise();
  const to = await mongoose.createConnection(target, { serverSelectionTimeoutMS: 15000 }).asPromise();
  try {
    if (await to.db.collection('users').countDocuments({}, { limit: 1 })) {
      throw new Error('The cloud database already has users, so nothing was copied.');
    }
    for (const { name, type } of await from.db.listCollections().toArray()) {
      if (type !== 'collection' || name.startsWith('system.') || name === 'refreshtokens') continue;
      let batch = [];
      let count = 0;
      const flush = async () => {
        if (batch.length) await to.db.collection(name).insertMany(batch);
        count += batch.length;
        batch = [];
      };
      for await (const doc of from.db.collection(name).find()) {
        batch.push(doc);
        if (batch.length === 200) await flush();
      }
      await flush();
      console.log(`${name}: ${count}`);
    }
  } finally {
    await from.close();
    await to.close();
  }
}

main().catch((err) => {
  console.error('[Copy Error]:', err.message);
  process.exit(1);
});
