#!/usr/bin/env node
// Isolated SMTP capture inbox for end-to-end verification.
// Captures message bodies on disk and exposes metadata only — never the body.
// Ports and inbox directories are supplied per-run; this script never logs a
// captured email body or any credential.
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
let port = 2525;
let dir = '/tmp/e2e-smtp-inbox';
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--port') port = Number(args[i + 1]);
  if (args[i] === '--dir') dir = args[i + 1];
}
if (!Number.isInteger(port) || port <= 0 || port > 65535) {
  console.error('smtp-inbox: --port must be a valid TCP port');
  process.exit(2);
}
fs.mkdirSync(dir, { recursive: true });

let received = 0;
const server = net.createServer(socket => {
  let inData = false;
  let lines = [];
  let buffer = '';
  socket.setEncoding('utf8');
  socket.write('220 inbox.local ESMTP ready\r\n');

  const saveMessage = raw => {
    received += 1;
    const file = path.join(dir, `msg-${String(received).padStart(4, '0')}.eml`);
    fs.writeFileSync(file, raw, { encoding: 'utf8' });
  };

  socket.on('data', chunk => {
    buffer += chunk;
    let splitAt = buffer.indexOf('\r\n');
    while (splitAt >= 0) {
      const line = buffer.slice(0, splitAt);
      buffer = buffer.slice(splitAt + 2);
      if (inData) {
        if (line === '.') {
          inData = false;
          saveMessage(lines.join('\r\n'));
          lines = [];
          socket.write('250 Message accepted for delivery\r\n');
        } else {
          lines.push(line);
        }
        splitAt = buffer.indexOf('\r\n');
        continue;
      }
      const upper = line.toUpperCase();
      if (upper.startsWith('EHLO') || upper.startsWith('HELO')) {
        socket.write('250-inbox.local greets you\r\n250 8BITMIME\r\n');
      } else if (upper.startsWith('MAIL FROM')) {
        socket.write('250 OK\r\n');
      } else if (upper.startsWith('RCPT TO')) {
        socket.write('250 OK\r\n');
      } else if (upper === 'DATA') {
        inData = true;
        lines = [];
        socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
      } else if (upper === 'QUIT') {
        socket.write('221 Bye\r\n');
        socket.end();
      } else if (upper === 'RSET' || upper === 'NOOP') {
        socket.write('250 OK\r\n');
      } else if (upper.startsWith('AUTH') || upper.startsWith('STARTTLS')) {
        socket.write('502 Not implemented\r\n');
      } else {
        socket.write('502 command not supported\r\n');
      }
      splitAt = buffer.indexOf('\r\n');
    }
  });

  socket.on('error', () => {});
  socket.on('close', () => {});
});

server.listen(port, '127.0.0.1', () => {
  console.log(`SMTP inbox listening on 127.0.0.1:${port}`);
});

const shutdown = () => {
  server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
