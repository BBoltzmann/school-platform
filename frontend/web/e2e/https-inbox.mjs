#!/usr/bin/env node
// Isolated HTTPS capture inbox for end-to-end verification of the HTTPS sender.
// Accepts any POST (Resend-style /emails, POST {from,to,subject,text}), captures
// the message to disk in the same .eml format the SMTP inbox captures, and
// responds 200 — mirroring what a real provider does on acceptance. The inbox
// never logs the captured email body or any credential; it logs metadata only.
// Ports and inbox directories are supplied per-run.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let port = 2530;
let dir = '/tmp/e2e-https-inbox';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--port') port = Number(args[i + 1]);
  if (args[i] === '--dir') dir = args[i + 1];
}
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('https-inbox: --port must be a valid TCP port');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });

let received = 0;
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
    let payload = null;
    try { payload = JSON.parse(raw); } catch { /* fall through */ }

    const from = typeof payload?.from === 'string' ? payload.from : 'unknown@localhost';
    const to = Array.isArray(payload?.to) ? payload.to.join(', ') : String(payload?.to ?? 'unknown@localhost');
    const subject = typeof payload?.subject === 'string' ? payload.subject : '(no subject)';
    const text = typeof payload?.text === 'string' ? payload.text : '';
    const toPlain = to.replace(/[\r\n]+/g, ' ');

    received += 1;
    const file = path.join(dir, `msg-${String(received).padStart(4, '0')}.eml`);
    const content = `From: ${from}\r\nTo: ${toPlain}\r\nSubject: ${subject}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${text}`;
    fs.writeFileSync(file, content, { encoding: 'utf8' });

    console.log(`https-inbox captured message ${received}`);

    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ id: `msg_stub_${received}` }));
  });
});

server.listen(port, '127.0.0.1', () => {
  console.log(`HTTPS inbox listening on 127.0.0.1:${port}`);
});

const shutdown = () => { server.close(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
