// Runs file conversion off the main thread so a hostile file cannot freeze or crash the server (app.js sets time and memory limits).
const { parentPort, workerData } = require('node:worker_threads');
const mammoth = require('mammoth');
const { marked } = require('marked');

const { ext, buf } = workerData;
const data = Buffer.from(buf);
(async () => (ext === '.docx' ? (await mammoth.convertToHtml({ buffer: data })).value : marked.parse(data.toString('utf8'))))()
  .then((html) => parentPort.postMessage({ html }))
  .catch(() => parentPort.postMessage({ error: true }));
