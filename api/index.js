'use strict';
/* Vercel serverless entry — vercel.json rewrites all /api/* requests here.
   The app handler is a standard Node http (req, res) handler, which is
   exactly what Vercel Node functions accept. Production data lives in
   PostgreSQL via DATABASE_URL (serverless FS is read-only/ephemeral). */
module.exports = require('../app');
