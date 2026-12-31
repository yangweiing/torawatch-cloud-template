import tls from 'node:tls';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import { setTimeout as delay } from 'node:timers/promises';
import net from 'node:net';

const run = promisify(execFile);
const bad = () => {
  throw Error('format');
};

export function classify(e, connected) {
  const code = e.code || '';
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') return 'name';
  if (code === 'CERT_HAS_EXPIRED' || code === 'CERT_NOT_YET_VALID') return 'date';
  if (/CERT|ISSUER|SELF_SIGNED|UNABLE_TO_VERIFY|X509/.test(code)) return 'trust';
  if (code === 'ECONNREFUSED') return 'refused';
  if (code === 'ETIMEDOUT') return connected ? 'tlstime' : 'timeout';
  return connected ? 'handshake' : 'unreachable';
}

function probe(node) {
  return new Promise((resolve) => {
    let connected = false,
      done = false;
    const socket = tls.connect({
      host: node.server,
      port: node.port,
      servername: net.isIP(node.sni) ? undefined : node.sni,
      rejectUnauthorized: true,
      ALPNProtocols: node.alpn,
      checkServerIdentity: (_, cert) => tls.checkServerIdentity(node.sni, cert)
    });
    function finish(tag) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(tag);
    }
    const timer = setTimeout(() => finish(connected ? 'tlstime' : 'timeout'), 6500);
    socket.once('connect', () => (connected = true));
    socket.once('secureConnect', () => finish('ok'));
    socket.once('error', (e) => finish(classify(e, connected)));
    socket.once('close', () => finish(connected ? 'handshake' : 'unreachable'));
  });
}

export const hints = {
  dns: '无法解析代理的公网 IPv4，请检查地址',
  timeout: '云端连接代理端口超时，请更换允许海外云端连接的日本代理',
  refused: '代理拒绝连接，请核对端口或换节点',
  unreachable: '云端无法连接该代理的公网地址',
  tlstime: '端口已连通，但 TLS 握手超时',
  handshake: 'TLS 握手断开，请检查端口和 SNI',
  name: '节点证书与 SNI 不匹配',
  date: '节点证书已过期或尚未生效',
  trust: '节点证书链不受信任',
  upstream: '代理未完成商品请求，请核对账号密码、流量余额或节点状态',
  late: '代理请求商品页面超时',
  sitecert: '商品站点证书验证失败',
  large: '商品页面超过大小限制',
  client: '云端请求客户端未就绪'
};

export function parse(raw) {
  if (typeof raw === 'string' && raw.length < 600 && /^(socks5|http):\/\/[^\s]+$/i.test(raw)) {
    let u;
    try {
      u = new URL(raw);
    } catch {
      bad();
    }
    if (!u.hostname || !u.port) bad();
    const n = {
      name: 'MELON',
      type: u.protocol === 'http:' ? 'http' : 'socks5',
      server: u.hostname.replace(/^\[|\]$/g, ''),
      port: Number(u.port)
    };
    if (u.username) {
      n.username = decodeURIComponent(u.username);
      n.password = decodeURIComponent(u.password);
    }
    return n;
  }

  if (typeof raw !== 'string' || raw.length > 3500 || !/^anytls:\/\/[^\s]+$/i.test(raw)) bad();
  let u, pw;
  try {
    u = new URL(raw);
    pw = decodeURIComponent(u.username + (u.password ? ':' + u.password : ''));
  } catch {
    bad();
  }
  if (!pw || pw.length > 1024 || !u.hostname || !['', '/'].includes(u.pathname) || u.port === '0') bad();
  const q = u.searchParams,
    host = u.hostname.replace(/^\[|\]$/g, ''),
    sni = q.get('sni') || q.get('serverName') || q.get('peer') || host;
  if (!/^[\w.:-]+$/.test(host) || !/^[-a-z0-9.:]+$/i.test(sni) || q.has('reality') || q.has('pbk')) bad();
  const node = {
    name: 'MELON',
    type: 'anytls',
    server: host,
    port: Number(u.port || 443),
    password: pw,
    sni,
    'skip-cert-verify': false,
    udp: false
  };
  if (q.get('alpn')) {
    node.alpn = q.get('alpn').split(',');
    if (!node.alpn.every((s) => /^[a-z0-9./-]{1,30}$/i.test(s))) bad();
  }
  return node;
}

export function external(ip) {
  return (
    net.isIPv4(ip) &&
    !/^(?:0|10|127|22[4-9]|2[3-5]\d|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])|198\.1[89]|192\.0\.0)\./.test(
      ip
    )
  );
}

export async function via(raw, url, checkOnly = false) {
  if (!/^https:\/\/www\.melonbooks\.co\.jp(\/fromagee)?\/detail\/detail\.php\?product_id=\d{1,12}$/.test(url)) {
    bad();
  }
  const node = parse(raw);
  if (!checkOnly) {
    const records = await lookup(node.server, { family: 4, all: true }).catch(() => {
      throw Error('dns');
    });
    const ip = records.find((x) => external(x.address));
    if (!ip) throw Error('ip');
    node.server = ip.address;
  }

  const dir = await mkdtemp('/tmp/melon-');
  let proc;
  try {
    const port = 21000 + Math.floor(Math.random() * 20000);
    const target = dir + '/config.yaml';
    const cfg = {
      port,
      'allow-lan': false,
      'bind-address': '127.0.0.1',
      mode: 'rule',
      'log-level': 'silent',
      ipv6: false,
      proxies: [node],
      rules: ['DOMAIN,www.melonbooks.co.jp,MELON', 'MATCH,REJECT']
    };
    await writeFile(target, JSON.stringify(cfg), { mode: 0o600 });
    const args = ['-d', dir, '-f', target];
    const opts = { env: { HOME: dir, PATH: '/usr/bin:/bin' }, cwd: dir };
    proc = spawn('/usr/local/bin/mihomo', args, { ...opts, stdio: 'ignore' });
    let dead = false;
    proc.on('error', () => (dead = true));
    proc.on('exit', () => (dead = true));

    for (let i = 0; i < 50; i++) {
      await delay(100);
      if (dead) throw Error('start');
      const ok = await new Promise((res) => {
        const s = net.connect(port, '127.0.0.1');
        s.once('connect', () => {
          s.destroy();
          res(true);
        });
        s.on('error', () => res(false));
      });
      if (!ok) continue;
      if (checkOnly) return true;

      const cfetchPath = new URL('./cfetch.py', import.meta.url).pathname;
      const { stdout } = await run('/usr/bin/python3', [cfetchPath, 'http://127.0.0.1:' + port, url], {
        ...opts,
        maxBuffer: 6 * 1024 * 1024,
        timeout: 17000
      }).catch(async (e) => {
        if (e.code === 'ENOENT') throw Error('client');
        if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw Error('large');
        if (node.type !== 'anytls') throw Error(e.killed ? 'late' : 'upstream');
        const tag = await probe(node);
        throw Error(tag === 'ok' ? (e.killed ? 'late' : 'upstream') : tag);
      });

      const code = stdout.slice(-3);
      if (code !== '200') throw Error('HTTP ' + code);
      return stdout.slice(0, -3);
    }
    throw Error('start');
  } finally {
    if (proc && proc.exitCode === null) proc.kill('SIGKILL');
    await rm(dir, { recursive: true, force: true });
  }
}
