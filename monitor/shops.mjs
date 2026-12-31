import { via } from './route.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sold = '缺货或预约结束';

export function shopLink(input) {
  const u = new URL(String(input).trim());
  if (u.protocol !== 'https:' || u.username || u.password || u.port) throw Error('badlink');

  const m = u.pathname.match(/^\/(?:[a-z]{2}(?:-[A-Za-z]+)?\/)?items\/(\d{1,12})\/?$/);
  if (m && /^(?:[a-z0-9-]+\.)?booth\.pm$/.test(u.hostname)) {
    return { url: 'https://booth.pm/ja/items/' + m[1], id: 'B' + m[1], site: 'BOOTH' };
  }

  const id = u.searchParams.get('product_id');
  if (
    /^(www\.)?melonbooks\.co\.jp$/.test(u.hostname) &&
    /^(\/fromagee)?\/detail\/detail\.php$/.test(u.pathname) &&
    /^\d{1,12}$/.test(id)
  ) {
    return {
      url: 'https://www.melonbooks.co.jp' + u.pathname + '?product_id=' + id,
      id: 'M' + id,
      site: 'Melonbooks'
    };
  }
}

export function parseShop(html, b) {
  const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() || '';
  if (/海外からのアクセス制限|アクセス拒否|Just a moment|Access Denied/i.test(title)) {
    throw Error('blocked');
  }

  const offers = [];
  function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (x.availability && typeof x.availability === 'string') offers.push(x);
    for (const v of Object.values(x)) walk(v);
  }

  for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const d = JSON.parse(m[1]);
      for (const p of [d].flat().flatMap((t) => t['@graph'] || t)) {
        if (p['@type'] === 'Product') walk(p.offers);
      }
    } catch {}
  }

  const status = (o) => o.availability.split('/').pop();
  const good = offers.filter((o) => ['InStock', 'LimitedAvailability', 'PreOrder', 'PreSale'].includes(status(o)));
  let state, price;

  if (good.length) {
    state = good.some((o) => !status(o).startsWith('Pre')) ? '可购买' : '可预约';
    price = good[0].price || good[0].lowPrice;
  } else if (offers.length && offers.every((o) => ['OutOfStock', 'SoldOut', 'Discontinued'].includes(status(o)))) {
    state = sold;
  }

  if (!state && b.site === 'Melonbooks' && /メロンブックス|フロマージュブックス/.test(title)) {
    const area = html
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<[^>]*>/g, ' ')
      .normalize('NFKC')
      .replace(/\s+/g, '')
      .split(/関連商品|おすすめ商品|この商品を買った/)[0];
    const a = area.match(/通販在庫[:：]?[○〇◎△×]?([在残品予売取][^]{0,18})/);
    if (a) {
      if (/^(在庫なし|品切れ|売り切れ|予約終了|予約受付終了)/.test(a[1])) state = sold;
      else if (/^(在庫あり|残りわずか|在庫僅少)/.test(a[1])) state = '有现货';
      else if (/^予約受付中/.test(a[1])) state = '可预约';
    }
  }

  if (!state) throw Error('unrecognized');
  return {
    state,
    price: Number(String(price || 0).replaceAll(',', '')) || 0,
    ...(b.name === b.id && title ? { name: title.slice(0, 64) } : {})
  };
}

export async function shopRead(b, route) {
  if (route && b.site === 'Melonbooks') {
    return parseShop(await via(route, shopLink(b.url).url), b);
  }
  const r = await fetch(shopLink(b.url).url, {
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: {
      'Accept-Language': 'ja-JP,ja;q=0.9',
      'User-Agent': UA,
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
    }
  });
  const h = await r.text();
  if (!r.ok) throw Error('HTTP ' + r.status);
  return parseShop(h, b);
}

export async function samples(route) {
  const urls = ['https://booth.pm/ja/items/8758979'];
  return (
    await Promise.all(
      urls.map(async (u) => {
        const b = shopLink(u);
        try {
          const d = await shopRead(b, route);
          return b.site + ' ' + d.state;
        } catch (e) {
          return b.site + ' ' + (/^HTTP \d+$/.test(e.message) ? e.message : '未识别或访问失败');
        }
      })
    )
  ).join(' · ');
}
