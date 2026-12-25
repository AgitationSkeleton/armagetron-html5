// Is an Armagetron server reachable over UDP? Sends a small-server-info request
// (descriptor 52) and reports the reply (descriptor 50 = small server info).
// Usage: node scripts/html5/probe-server.mjs [host[:port]]   (default play.viosarcade.xyz:4534)
import dgram from 'node:dgram';
const [host, port = '4534'] = (process.argv[2] || 'play.viosarcade.xyz:4534').split(':');
const s = dgram.createSocket('udp4');
const t0 = Date.now();
// One message: descriptor, message id, data length (u16 words), then the sender id.
s.on('message', (m, r) => {
  console.log(`reply from ${r.address}:${r.port} in ${Date.now() - t0} ms: ${m.length} bytes, descriptor ${m.readUInt16BE(0)}`);
  s.close(); process.exit(0);
});
s.send(Buffer.from([0, 52, 0, 0, 0, 0, 0, 0]), Number(port), host, e => e && console.error(e.message));
setTimeout(() => { console.log(`no reply from ${host}:${port} in 4 s`); process.exit(1); }, 4000);
