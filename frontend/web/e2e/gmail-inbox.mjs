#!/usr/bin/env node
// Isolated Gmail-API capture harness for end-to-end verification of Gmail sender.
// Serves two routes on a loopback port (never accepts non-loopback fronting):
//   POST /token          — mimics Google's refresh-token exchange; responds 200 with a stub access token
//   POST /messages/send — mimics the Gmail API send endpoint; decodes the base64url RFC 2822
//                         message, captures it to disk (same .eml format as the other harnesses) and
//                         responds 200 — mirroring what a real Gmail account does on acceptance.
// The harness never logs the refresh token, the client secret, the access token, or the message
// body; it logs metadata only. Messages are never forwarded to any real recipient or account.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let port = 2531;
let dir = '/tmp/e2e-gmail-inbox';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--port') port = Number(args[i + 1]);
  if (args[i] === '--dir') dir = args[i + 1];
}
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('gmail-inbox: --port must be a valid TCP port');
  process.exit(2);
}
if (!dir) {
  console.error('gmail-inbox: --dir must be set');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });

let received = 0;

function captureMessage(rawPayload) {
  received += 1;
  const file = path.join(dir, `msg-${String(received).padStart(4, '0')}.eml`);
  fs.writeFileSync(file, rawPayload, { encoding: 'utf8' });
}

function decodeRfc2047(value) {
  const match = /^=\?([^?]+)\?([BbQq])\?([^?]+)\?=/.exec(value.trim());
  if (!match) return value;
  const [, charset, encoding, text] = match;
  try {
    const buffer = encoding.toLowerCase() === 'b'
      ? Buffer.from(text, 'base64')
      : Buffer.from(text.replace(/_/g, ' ').replace(/=([0-9A-Fa-f]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16))), 'utf8');
    return buffer.toString(charset && charset !== 'unknown' ? charset : 'utf-8');
  } catch {
    return value;
  }
}

function emlFromRaw(raw) {
  const message = Buffer.from(raw, 'base64url').toString('utf8');
  const split = message.indexOf('\r\n\r\n');
  if (split === -1) return null;
  const headerBlock = message.slice(0, split);
  const body = message.slice(split + 4);
  const headers = {};
  for (const line of headerBlock.split(/\r?\n/)) {
    const colon = line.indexOf(': ');
    if (colon === -1) continue;
    headers[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 2).trim();
  }
  if (!headers.to || !headers.subject || !headers.from) return null;
  return {
    from: headers.from.replace(/\r?\n/g, ' '),
    to: headers.to.replace(/\r?\n/g, ' '),
    subject: decodeRfc2047(headers.subject),
    body,
  };
}

const server = http.createServer((req, res) => {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'method not allowed' }));
    return;
  }

  let raw = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { raw += chunk; });
  req.on('end', () => {
    // 1. Refresh-token exchange — respond with a stub access token. Log metadata only.
    if (req.url === '/token') {
      const params = new URLSearchParams(raw);
      if (params.get('grant_type') !== 'refresh_token'
        || !params.get('client_id') || !params.get('client_secret') || !params.get('refresh_token')) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'invalid_request' }));
        return;
      }
      console.log('gmail-inbox issued a stub access token');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        access_token: 'isolated-e2e-only-access-token',
        expires_in: 3600,
        scope: 'https://www.googleapis.com/auth/gmail.send',
        token_type: 'Bearer',
      }));
      return;
    }

    // 2. Gmail API send — decode the base64url RFC 2822 message and capture it.
    if (req.url === '/messages/send' || req.url === '/messages') {
      let payload = null;
      try { payload = JSON.parse(raw); } catch { /* fall through */ }
      if (!payload || typeof payload.raw !== 'string' || !payload.raw) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'raw must be a base64url encoded message' }));
        return;
      }
      let parsed;
      try { parsed = emlFromRaw(payload.raw); } catch { parsed = null; }
      if (!parsed) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'raw message could not be parsed' }));
        return;
      }
      const content = `From: ${parsed.from}\r\nTo: ${parsed.to}\r\nSubject: ${parsed.subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${parsed.body}`;
      captureMessage(content);
      console.log(`gmail-inbox captured message ${received}`);

      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: `msg_stub_${received}`, threadId: `th_stub_${received}` }));
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Gmail-API inbox listening on 127.0.0.1:${port}`);
});

const shutdown = () => { server.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
