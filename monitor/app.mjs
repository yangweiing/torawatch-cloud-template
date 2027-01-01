import http from 'node:http';
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { via, hints } from './route.mjs';
import { shopLink, parseShop, shopRead, samples } from './shops.mjs';
import { parseKey } from './key.mjs';
import { link, read, choose, target, transition } from './core.mjs';

const { BUCKET, PORT = 8080, SECRET } = process.env;
let config = {},
  BARK_KEY = '',
  expires = 0;

async function request(url, opts = {}) {
  return fetch(url, { signal: AbortSignal.timeout(12000), redirect: 'error', ...opts });
}

async function settings(m, patch) {
  if (!SECRET) {
    if (patch) {
      config = { ...config, ...patch };
      if (!config.route) delete config.route;
      if (config.key) config.key = parseKey(config.key);
      BARK_KEY = config.key || '';
    }
    return;
  }
  if (!patch && expires > Date.now()) return;
  const url = 'https://secretmanager.googleapis.com/v1/' + SECRET;
  const res = await request(url + '/versions/latest:access', { headers: m.headers });
  if (!res.ok) throw Error('config');
  const obj = await res.json();
  config = JSON.parse(Buffer.from(obj.payload.data, 'base64').toString() || '{}');
  if (patch) {
    const next = { key: patch.key ?? config.key, route: patch.route ?? config.route };
    if (!next.route) delete next.route;
    if (next.key) next.key = parseKey(next.key);
    const wr = await request(url + ':addVersion', {
      method: 'POST',
      headers: { ...m.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: { data: Buffer.from(JSON.stringify(next)).toString('base64') } })
    });
    if (!wr.ok) throw Error('write' + wr.status);
    config = next;
  }
  BARK_KEY = config.key || '';
  expires = Date.now() + 300000;
}

const seed = { books: [], orders: [], paused: false };
const api = 'https://storage.googleapis.com/';

async function load() {
  if (!BUCKET) {
    try {
      return [JSON.parse(await fs.readFile('state.json', 'utf8')), null];
    } catch (e) {
      if (e.code === 'ENOENT') return [structuredClone(seed), null];
      throw e;
    }
  }
  const token = await (
    await request('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
      headers: { 'Metadata-Flavor': 'Google' }
    })
  ).json();
  const headers = { Authorization: 'Bearer ' + token.access_token };
  const res = await request(api + 'storage/v1/b/' + BUCKET + '/o/state.json?alt=media', { headers });
  if (res.status === 404) return [structuredClone(seed), { headers, v: '0' }];
  if (!res.ok || !res.headers.has('x-goog-generation')) throw Error('storage');
  return [await res.json(), { headers, v: res.headers.get('x-goog-generation') }];
}

async function save(data, meta) {
  const body = JSON.stringify(data);
  if (!BUCKET) {
    await fs.writeFile('state.tmp', body, { mode: 0o600 });
    return fs.rename('state.tmp', 'state.json');
  }
  const r = await request(
    api + 'upload/storage/v1/b/' + BUCKET + '/o?uploadType=media&name=state.json&ifGenerationMatch=' + meta.v,
    { method: 'POST', headers: { ...meta.headers, 'Content-Type': 'application/json' }, body }
  );
  if (!r.ok) throw Error('storage');
  meta.v = (await r.json()).generation;
  if (!meta.v) throw Error('version');
}

function parseKeys(raw) {
  const list = String(raw || '')
    .split(/[\s,，;；]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  return [...new Set(list.map((x) => parseKey(x)))];
}

async function bark(title, body, url, keys) {
  const targets = keys?.length ? keys : BARK_KEY ? [BARK_KEY] : [];
  if (!targets.length) throw Error('key');
  const urgent = url && !title.includes('检查失败') && !title.includes('公开样品');
  const extra = urgent
    ? { level: 'timeSensitive', call: '1', sound: 'alarm', isArchive: '1' }
    : { isArchive: '1' };
  const results = await Promise.allSettled(
    targets.map(async (device_key) => {
      const r = await request('https://api.day.app/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_key, title, body, url, group: 'ToraWatch', ...extra })
      });
      if (!r.ok || (await r.json()).code !== 200) throw Error('push');
    })
  );
  if (!results.some((x) => x.status === 'fulfilled')) throw Error('push');
}

async function scan(s, force) {
  for (const b of s.books) {
    if (!force && b.next > Date.now()) continue;
    b.time = new Date().toISOString();
    try {
      let item;
      if (b.site) {
        item = await shopRead(b, config.route);
      } else {
        const r = await request(link(b.url).url, {
          headers: {
            'Accept-Language': 'ja-JP,ja;q=0.9',
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
          }
        });
        if (!r.ok) throw Error('HTTP ' + r.status);
        const html = await r.text();
        const start = html.search(/<section[^>]*product-detail /i);
        if (start < 0 || link(r.url).id !== b.id) throw Error('no product');
        item = read(html.slice(start).split(/id=.recommend[0-9]|id=.kanrenitem/)[0]);
      }
      if (transition(b.state, item)) b.pending = item.state;
      if (item.state === '缺货或预约结束' || b.pending === '检查失败') delete b.pending;
      Object.assign(b, item, { fails: 0, error: '', next: Date.now() + 43000 });
    } catch (e) {
      b.fails = (b.fails || 0) + 1;
      b.next = Date.now() + Math.min(360, 5 * 2 ** Math.min(b.fails, 7)) * 60000;
      b.error = /^HTTP \d+$/.test(e.message) ? e.message : '无法读取公开库存，可能需要验证或限制访问';
      if (b.fails === 3) b.pending = '检查失败';
      if (b.pending !== '检查失败') continue;
    }

    const targets = b.barks?.length ? b.barks : BARK_KEY ? [BARK_KEY] : [];
    if (b.pending && targets.length) {
      try {
        await bark(
          (b.site || '虎穴') + ' · ' + b.pending,
          b.name +
            ' · ' +
            (b.error || ((b.price ? '¥' + b.price + ' · ' : '') + (b.site ? '请打开商品页核对款式' : choose(b.dates, s.orders)))),
          b.url,
          targets
        );
        delete b.pending;
      } catch {
        b.error = 'Bark 未发送成功，将重试';
      }
    }
  }
}

const nonce = randomUUID();
let busy = false;

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'"
  );
  const send = (status, data) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(data));
  };
  const path = req.url.split('?')[0];
  if (!BUCKET && !/^localhost:|^127\.0\.0\.1:/.test(req.headers.host)) return send(403, 'host');
  if (path === '/' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(await fs.readFile('index.html'));
    return;
  }
  if (busy) return send(409, '正在检查，请稍后刷新');
  busy = true;
  try {
    const [s, m] = await load();
    await settings(m);
    if (path === '/status' && req.method === 'GET') {
      const books = s.books.map(({ barks, ...rest }) => ({ ...rest, barkCount: barks?.length || 0 }));
      return send(200, { ...s, books, nonce, routed: !!config.route, bark: !!BARK_KEY });
    }
    if (
      req.method !== 'POST' ||
      (req.headers['x-tora'] !== nonce && !(BUCKET && path === '/tick' && req.headers['x-watch-task'] === 'true'))
    ) {
      return send(403, '请刷新页面');
    }

    let rawBody = '';
    for await (const buf of req) {
      rawBody += buf;
      if (rawBody.length > 5000) throw Error('size');
    }
    const input = JSON.parse(rawBody || '{}');

    if (path === '/route') {
      if (input.action === 'off') {
        if (config.route) await settings(m, { route: '' });
        return send(200, '已恢复直连。');
      }
      if (!['try', 'save'].includes(input.action)) return send(400, '未知操作');
      const raw = String(input.node || '').trim() || config.route;
      if (!raw) return send(400, '请先粘贴代理链接（http:// 或 socks5://）');
      let b;
      try {
        if (!input.product) throw Error();
        b = shopLink(input.product);
        if (!b || b.site !== 'Melonbooks') throw Error();
      } catch {
        return send(400, '请填写一个在售的 Melonbooks 或 Fromagee 商品链接用于测试');
      }
      let html;
      try {
        html = await via(raw, b.url);
      } catch (e) {
        const msg = {
          ...hints,
          format: '请检查代理链接格式（支持 http://、socks5://、anytls://）',
          ip: '支持公网 IPv4 或可解析出公网 IPv4 的域名',
          start: '代理客户端启动失败'
        }[e.message];
        return send(
          400,
          (msg || (/^HTTP [0-9]{3}$/.test(e.message) ? 'Melonbooks 返回 ' + e.message : '代理连接失败，请检查配置')) +
            '。配置未变。'
        );
      }
      if (
        !/<title[^>]*>[^<]*(メロンブックス|フロマージュブックス|melonbooks|fromagee)/i.test(html) ||
        /海外からのアクセス制限|Just a moment|Access Denied/i.test(html)
      ) {
        return send(400, '未确认 Melonbooks 商品页（可能被限制访问），配置未变');
      }
      let result;
      try {
        result = '已识别库存 · ' + parseShop(html, b).state;
      } catch {
        result = '网站可访问，尚未识别库存，请换一个在售商品再试';
      }
      if (input.action === 'save' && raw !== config.route) await settings(m, { route: raw });
      return send(200, (input.action === 'save' ? '已保存并启用。' : '仅测试，配置未变。') + result);
    }

    if (path === '/bark') {
      const key = parseKey(input.key);
      await settings(m, { key });
      await save(s, m);
      try {
        await bark('ToraWatch', 'Bark 强提醒测试成功（未下单）', target);
        return send(200, 'Bark 已保存，强提醒已发送，请查看手机。');
      } catch (e) {
        return send(200, 'Bark 已保存，但推送未成功。' + (e.message === 'push' ? '请核对设备密钥。' : '请稍后重试'));
      }
    } else if (path === '/samples') {
      const msg = await samples(config.route);
      await bark('ToraWatch · 公开样品测试', msg + '。仅测试未添加商品。', '');
      return send(200, msg + ' · Bark 已接收');
    } else if (path === '/tick') {
      if (s.paused) return send(200, '已暂停');
      s.tick = Date.now();
      await scan(s, false);
      console.log(JSON.stringify({ tick: s.tick, health: s.books.map((b) => [b.id, b.state, b.price, b.error]) }));
    } else if (path === '/scan') {
      await scan(s, true);
    } else if (path === '/test') {
      if (!BARK_KEY) return send(400, '还没有保存 Bark 密钥。请先在上方保存 Bark。');
      await bark('ToraWatch', 'Bark 强提醒测试成功 · 未下单', target);
      return send(200, 'Bark 服务已接收，请检查手机');
    } else if (path === '/pause') {
      s.paused = !!input.paused;
    } else if (path === '/add') {
      let b;
      try {
        b = link(input.url);
      } catch {
        return send(400, '请填写虎穴、BOOTH 或 Melonbooks/Fromagee 的 HTTPS 商品链接');
      }
      const barks = parseKeys(input.barks);
      if (s.books.length >= 20 || s.books.some((x) => x.id === b.id)) return send(400, '商品重复或已达上限');
      s.books.push({ ...b, name: String(input.name || b.id).slice(0, 64), ...(barks.length ? { barks } : {}) });
    } else if (path === '/book-bark') {
      const item = s.books.find((x) => x.id === input.id);
      if (!item) return send(404, '未找到该商品');
      const barks = parseKeys(input.barks);
      if (barks.length) item.barks = barks;
      else delete item.barks;
    } else if (path === '/remove') {
      s.books = s.books.filter((b) => b.id !== input.id);
    } else if (path === '/orders') {
      const orders = String(input.orders || '')
        .trim()
        .split(/\n/)
        .map((x) => x.trim())
        .filter(Boolean);
      if (orders.some((x) => !/^(月2|週1) 20\d\d-\d\d-\d\d$/.test(x) || isNaN(Date.parse(x.slice(3))))) {
        return send(400, '请按 月2 2027-01-05 的格式填写');
      }
      s.orders = [...new Set(orders)];
    } else {
      return send(404, '未知操作');
    }

    for (const b of s.books) b.plan = choose(b.dates || {}, s.orders);
    await save(s, m);
    send(200, '已更新');
  } catch (e) {
    const msg = {
      badkey: 'Bark 格式不正确。请复制设备密钥或以 https://api.day.app/ 开头的完整推送链接。',
      config: '无法读取云端密钥配置，请检查 Secret Manager 权限。',
      storage: '配置状态写入失败，请刷新重试。',
      push: '推送服务拒绝了请求，请检查 Bark 密钥',
      write403: '云端没有保存密钥的权限。'
    };
    send(
      400,
      msg[e.message] ||
        (e.message?.startsWith('write') ? '密钥写入失败，HTTP ' + e.message.slice(5) : '访问云端服务失败，请稍后重试。')
    );
  } finally {
    busy = false;
  }
});

server.listen(Number(PORT), BUCKET ? '0.0.0.0' : '127.0.0.1');
