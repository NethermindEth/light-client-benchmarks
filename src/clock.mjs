// Measures the local clock offset with SNTP so block-timestamp delays are correct on hosts whose
// clock is not synchronized. offsetMs is added to local time to get true time.

import dgram from 'node:dgram';

const NTP_EPOCH_OFFSET = 2208988800;

function query(host, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const packet = Buffer.alloc(48);
    packet[0] = 0x1b; // LI 0, version 3, client mode
    const timer = setTimeout(() => { socket.close(); reject(new Error('NTP timeout')); }, timeoutMs);
    let t1;
    socket.on('message', msg => {
      const t4 = Date.now();
      clearTimeout(timer);
      socket.close();
      const read = o => (msg.readUInt32BE(o) - NTP_EPOCH_OFFSET) * 1000 + (msg.readUInt32BE(o + 4) / 2 ** 32) * 1000;
      const t2 = read(32), t3 = read(40);
      resolve({ offsetMs: ((t2 - t1) + (t3 - t4)) / 2, rttMs: (t4 - t1) - (t3 - t2) });
    });
    socket.on('error', e => { clearTimeout(timer); socket.close(); reject(e); });
    t1 = Date.now();
    socket.send(packet, 123, host);
  });
}

/** Returns the median offset over several samples, or null when NTP is unreachable. */
export async function measureClockOffset(host = 'pool.ntp.org', samples = 5) {
  const results = [];
  for (let i = 0; i < samples; i++) {
    try { results.push(await query(host)); } catch { }
  }
  if (!results.length) return null;
  results.sort((a, b) => a.offsetMs - b.offsetMs);
  const mid = results[Math.floor(results.length / 2)];
  return { host, offsetMs: Math.round(mid.offsetMs), rttMs: Math.round(mid.rttMs), samples: results.length };
}
