// 本地 CONNECT 代理：给 git 用。
// 背景：git 自带的解析器把 github.com 解析到被拦的 IP（20.205.243.166），
// 而系统解析器/curl 拿到的是能通的 IP（20.6.7.17）。本代理用 Node 的 getaddrinfo（系统解析器）
// 连目标，从而绕过 git 的坏解析。
// 用法：node scripts/git-proxy.mjs 8899
//       git -c http.proxy=http://127.0.0.1:8899 <command>
import net from 'node:net';

const port = Number(process.argv[2]) || 8899;
const server = net.createServer((client) => {
  let buf = '';
  const onData = (chunk) => {
    buf += chunk.toString('latin1');
    if (!buf.includes('\r\n\r\n')) return;
    client.off('data', onData);
    const first = buf.split('\r\n')[0];
    const [method, target] = first.split(' ');
    if (method !== 'CONNECT') {
      client.end('HTTP/1.1 405 Method Not Allowed\r\n\r\n');
      return;
    }
    const [host, p] = target.split(':');
    // DNS 被污染时（系统解析到坏 IP），用已知可用 IP 直连；可用 GITHUB_IP 覆盖。
    const FIXED = { 'github.com': process.env.GITHUB_IP || '20.6.7.17' };
    const ip = FIXED[host] ?? host;
    const upstream = net.connect(Number(p) || 443, ip, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      const rest = buf.slice(buf.indexOf('\r\n\r\n') + 4);
      if (rest) upstream.write(Buffer.from(rest, 'latin1'));
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
  };
  client.on('data', onData);
  client.on('error', () => {});
});

server.listen(port, '127.0.0.1', () => {
  console.log(`git-proxy listening on 127.0.0.1:${port}`);
});
