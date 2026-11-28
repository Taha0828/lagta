'use strict';
/* لگطة (Lagta) — standalone server wrapper. All logic lives in app.js.
   Run: node server.js  (listens on PORT, default 3000) */
const http = require('http');
const handler = require('./app');

const PORT = process.env.PORT || 3000;
const server = http.createServer(handler);

handler.ready().then(() => {
  server.listen(PORT, () => console.log('لگطة running on http://localhost:' + PORT));
}).catch(e => { console.error('Boot failed', e); process.exit(1); });
