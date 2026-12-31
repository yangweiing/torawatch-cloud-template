import { shopLink } from './shops.mjs';

export const target = 'https://ecs.toranoana.jp/joshi/ec/item/040031329184/';

export function link(input) {
  const raw = String(input || '').trim();
  const u = new URL(raw);
  if (u.protocol !== 'https:' || u.username || u.password || u.port) {
    throw Error('badlink');
  }
  if (u.hostname === 'ecs.toranoana.jp') {
    const m = u.pathname.match(/^\/([^/]+)\/ec\/item\/(\d{8,16})\/?$/);
    if (m) {
      return {
        url: `https://ecs.toranoana.jp/${m[1]}/ec/item/${m[2]}/`,
        id: m[2]
      };
    }
  }
  const shop = shopLink(raw);
  if (shop) return shop;
  throw Error('badlink');
}

export function read(html) {
  const text = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim();

  if (/年齢確認|Just a moment|Access Denied/i.test(text)) {
    throw Error('blocked');
  }

  const pm = text.match(/([0-9,]+)\s*(?:円|Yen)/i);
  const price = pm ? Number(pm[1].replaceAll(',', '')) || 0 : 0;

  let state = '';
  if (/[×╳]\s*[:：]\s*(?:在庫なし|売り切れ|Out of Stock|品切れ|予約終了)/i.test(text)) {
    state = '缺货或预约结束';
  } else if (/[○〇◎△]\s*[:：]\s*(?:予約|Pre-?order)/i.test(text)) {
    state = '可预约';
  } else if (/[○〇◎△]\s*[:：]\s*(?:在庫あり|残りわずか|In Stock)/i.test(text)) {
    state = '有现货';
  } else if (/カートに追加しました|カートに入れる/.test(text) && !/[×╳]\s*[:：]/.test(text)) {
    state = '有现货';
  } else if (/予約する/.test(text)) {
    state = '可预约';
  }

  if (!state) throw Error('unrecognized');

  const normDate = (v) => {
    if (!v || v === '未定') return '未定';
    const parts = v.split(/[/-]/).map((x) => x.padStart(2, '0'));
    return parts.length === 3 ? `${parts[0]}-${parts[1]}-${parts[2]}` : v;
  };

  const dates = {};
  const patterns = [
    ['毎度便', /(?:毎度便|Instant Delivery)[^0-9未定]{0,12}(20\d\d[/-]\d{1,2}[/-]\d{1,2}|未定)/i],
    ['週1', /(?:定期便\s*\(週1回\)|Scheduled Delivery\s*\(1 per week\))[^0-9未定]{0,12}(20\d\d[/-]\d{1,2}[/-]\d{1,2}|未定)/i],
    ['月2', /(?:定期便\s*\(月2回\)|Scheduled Delivery\s*\(2 per month\))[^0-9未定]{0,12}(20\d\d[/-]\d{1,2}[/-]\d{1,2}|未定)/i]
  ];
  for (const [k, re] of patterns) {
    const m = text.match(re);
    if (m) dates[k] = normDate(m[1]);
  }

  return { state, price, dates };
}

export function transition(prev, item) {
  const available = ['有现货', '可预约', '可购买'];
  return available.includes(item.state) && prev !== item.state;
}

export function choose(dates = {}, orders = [], today = new Date().toISOString().slice(0, 10)) {
  const validOrders = orders
    .map((x) => String(x || '').trim())
    .filter((x) => /^(月2|週1) 20\d\d-\d\d-\d\d$/.test(x))
    .filter((x) => x.slice(3) >= today);

  const matches = [];
  for (const cycle of ['週1', '月2']) {
    const d = dates[cycle];
    if (d && d !== '未定' && validOrders.includes(`${cycle} ${d}`)) {
      matches.push({ cycle, date: d });
    }
  }
  if (matches.length) {
    matches.sort((a, b) => a.date.localeCompare(b.date));
    return `${matches[0].cycle} ${matches[0].date}（可与已有订单合并）`;
  }

  for (const cycle of ['月2', '週1', '毎度便']) {
    if (dates[cycle]) {
      return `${cycle} ${dates[cycle]}（默认推荐）`;
    }
  }
  return '请打开商品页核对配送方式';
}
