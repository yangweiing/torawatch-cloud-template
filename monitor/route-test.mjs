import assert from 'node:assert/strict';
import { parse, via, external, classify } from './route.mjs';

const raw = 'anytls://fixture%23pass@example.com:443/?sni=example.com#test';
assert.equal(parse(raw).password, 'fixture#pass');
assert.equal(parse('anytls://test@example.com?insecure=1')['skip-cert-verify'], false);
assert.equal(parse('http://user:pass@proxy.example.com:823').type, 'http');
assert.equal(parse('socks5://user:pass@proxy.example.com:1080').type, 'socks5');
assert.throws(() => parse('https://example.com/'));

for (const ip of ['10.1.1.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '172.17.1.1']) {
  assert(!external(ip));
}
await assert.rejects(via(raw, 'https://booth.pm/', true));

for (const [code, expected] of [
  ['ERR_TLS_CERT_ALTNAME_INVALID', 'name'],
  ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'trust'],
  ['ETIMEDOUT', 'timeout'],
  ['CERT_HAS_EXPIRED', 'date'],
  ['ECONNREFUSED', 'refused']
]) {
  assert.equal(classify({ code }, false), expected);
}
console.log('ROUTE_OK');
