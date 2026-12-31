import assert from 'node:assert/strict';
import { target, link, read, choose, transition } from './core.mjs';

assert.equal(link(target).id, '040031329184');
assert.throws(() => link('https://test.com/' + target));

const t = 'ParodyParty 787Yen（tax included） ╳ : Out of Stock Check Store Inventory Merging and Shipping Guidelines ? Instant Delivery From 未定 Scheduled Delivery (1 per week) From 未定 Scheduled Delivery (2 per month) From 未定 カートに追加しました';
const a = read(t);
assert.equal(a.price, 787);
assert.equal(a.state, '缺货或预约结束');
assert.equal(a.dates['月2'], '未定');

assert.throws(() => read('年齢確認'));
assert.equal(read('787円（税込）△：予約残りわずか').state, '可预约');

const b = read('787円（税込）○：在庫あり おまとめ目安と発送目安 毎度便 2026/12/26 定期便(週1回) 2026/12/30 定期便(月2回) 2027/1/5');
assert.equal(b.state, '有现货');
assert.ok(transition(a.state, b));
assert.ok(!transition(b.state, b));

const c = (orders, d = b.dates) => choose(d, orders, '2026-12-25');
assert.match(c([]), /^月2.*默认/);
assert.match(c(['月2 2027-01-05']), /^月2.*合并/);
assert.match(c(['月2 2027-01-05', '週1 2026-12-30']), /^週1/);
assert.match(c(['週1 2027-01-05']), /默认/);
assert.match(c([], { '週1': '未定' }), /^週1/);
assert.match(c([], { '毎度便': '未定' }), /^毎度便/);
console.log('CORE_OK');
