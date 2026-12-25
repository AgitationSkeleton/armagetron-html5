// A bare WebSocket client over a TCP socket, for the security tests: it can do what a browser
// never does, such as keep sending after the server has closed the socket (it never answers a
// close frame), or send a frame and close the TCP connection at once.

import net from 'node:net';
import crypto from 'node:crypto';

function frame(op, payload) {
  const data = Buffer.from(payload);
  const mask = crypto.randomBytes(4);
  const len = data.length;
  const head = len < 126 ? Buffer.from([0x80 | op, 0x80 | len])
    : len < 65536 ? Buffer.from([0x80 | op, 0x80 | 126, len >> 8, len & 255])
      : (() => { const b = Buffer.alloc(10); b[0] = 0x80 | op; b[1] = 0x80 | 127; b.writeBigUInt64BE(BigInt(len), 2); return b; })();
  const body = Buffer.alloc(len);
  for (let i = 0; i < len; i++) body[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}

// rawSocket('ws://127.0.0.1:8811/rooms/CODE/ws', {Origin, 'CF-Connecting-IP'}) -> {
//   text(obj), binary(bytes), got: [json messages], packets: [Uint8Array], closeCode, end() }
export function rawSocket(url, headers = {}) {
  const u = new URL(url);
  const sock = net.connect(Number(u.port), u.hostname);
  const key = crypto.randomBytes(16).toString('base64');
  const c = { got: [], packets: [], closeCode: null, open: false, sock };
  let buf = Buffer.alloc(0);
  let upgraded = false;
  c.ready = new Promise((resolve) => {
    sock.on('connect', () => {
      const lines = [`GET ${u.pathname} HTTP/1.1`, `Host: ${u.host}`, 'Upgrade: websocket', 'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13', ...Object.entries(headers).map(([k, v]) => `${k}: ${v}`), '', ''];
      sock.write(lines.join('\r\n'));
    });
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (!upgraded) {
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) return;
        const head = buf.slice(0, end).toString();
        buf = buf.slice(end + 4);
        upgraded = true;
        c.open = / 101 /.test(head.split('\r\n')[0]);
        resolve(c.open);
      }
      for (;;) {
        if (buf.length < 2) return;
        const op = buf[0] & 15;
        let len = buf[1] & 127, off = 2;
        if (len === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const payload = buf.slice(off, off + len);
        buf = buf.slice(off + len);
        if (op === 1) { try { c.got.push(JSON.parse(payload.toString())); } catch (e) { /* not json */ } }
        else if (op === 2) c.packets.push(new Uint8Array(payload));
        else if (op === 8) c.closeCode = payload.length >= 2 ? payload.readUInt16BE(0) : 1005;   // (and no answer)
      }
    });
    sock.on('error', () => resolve(false));
    sock.on('close', () => { if (c.closeCode === null) c.closeCode = 1006; resolve(false); });
  });
  c.text = (obj) => { try { sock.write(frame(1, JSON.stringify(obj))); } catch (e) { /* gone */ } };
  c.binary = (bytes) => { try { sock.write(frame(2, Buffer.from(bytes))); } catch (e) { /* gone */ } };
  c.end = () => { try { sock.destroy(); } catch (e) { /* gone */ } };
  return c;
}
