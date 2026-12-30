const path = require('node:path');
const { createApp } = require('./app');

const port = Number(process.env.PORT) || 3000;
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data.sqlite');
// SESSION_SECRET keeps sign-ins valid across restarts; without it every restart signs everyone out.
createApp({ dbFile, secret: process.env.SESSION_SECRET, seed: process.env.SEED_DEMO !== 'false' }).listen(port, () => console.log(`Ajaia Docs on http://localhost:${port}`));
