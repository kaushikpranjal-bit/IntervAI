const dotenv = require('dotenv');
dotenv.config();

const { startServer } = require('./server');

startServer().catch((err) => {
  console.error('[Startup Fatal Error]:', err.message);
  process.exit(1);
});
