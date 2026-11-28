'use strict';
/* Netlify serverless entry — netlify.toml rewrites all /api/* requests here.
   The shared app handler (../../app.js) is a standard Node http (req, res)
   handler; serverless-http adapts it to the Netlify/Lambda event model.
   app.js itself never listens on a port — only server.js does that
   (standalone mode), so requiring it here is safe.
   Production data lives in PostgreSQL via DATABASE_URL (serverless FS is
   ephemeral, so the data.json fallback is in-memory only here). */
const serverless = require('serverless-http');
const app = require('../../app');

/* Depending on how the function is reached, Netlify may deliver either the
   original path (/api/settings) or the rewritten function path
   (/.netlify/functions/api/settings). Normalize the latter back to /api/*
   so the app's routing always matches. */
const PREFIX = '/.netlify/functions/api';
function normalized(req, res) {
  if (req.url === PREFIX || req.url.startsWith(PREFIX + '?')) {
    req.url = '/api' + req.url.slice(PREFIX.length);
  } else if (req.url.startsWith(PREFIX + '/')) {
    req.url = '/api' + req.url.slice(PREFIX.length);
  }
  return app(req, res);
}

module.exports.handler = serverless(normalized);
