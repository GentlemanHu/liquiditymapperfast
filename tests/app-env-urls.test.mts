import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowedServiceUrl, resolveConfiguredUrl } from '../src/app/env-url.ts';
import { DEFAULT_HISTORY_BASE, HISTORY_BASE, historyUrl } from '../src/app/history-url.ts';
import { DEFAULT_LIQ_LEVELS_URL, LIQ_LEVELS_URL, liqLevelsUrl } from '../src/app/liq-url.ts';

const FALLBACK = 'https://default.example/v1';

test('resolveConfiguredUrl keeps fallback when unset and disables on empty or off', () => {
  assert.equal(resolveConfiguredUrl(undefined, FALLBACK), FALLBACK);
  assert.equal(resolveConfiguredUrl('', FALLBACK), '');
  assert.equal(resolveConfiguredUrl('   ', FALLBACK), '');
  assert.equal(resolveConfiguredUrl('off', FALLBACK), '');
  assert.equal(resolveConfiguredUrl('OFF', FALLBACK), '');
});

test('resolveConfiguredUrl accepts https and loopback http, strips trailing slashes when asked', () => {
  assert.equal(resolveConfiguredUrl('https://history.example/v1/', FALLBACK, { stripTrailingSlash: true }), 'https://history.example/v1');
  assert.equal(resolveConfiguredUrl('https://levels.example/v1/btc/liquidations.json', FALLBACK), 'https://levels.example/v1/btc/liquidations.json');
  assert.equal(resolveConfiguredUrl('http://127.0.0.1:8791/v1/', FALLBACK, { stripTrailingSlash: true }), 'http://127.0.0.1:8791/v1');
  assert.equal(resolveConfiguredUrl('http://localhost:8790/v1/btc/liquidations.json', FALLBACK), 'http://localhost:8790/v1/btc/liquidations.json');
});

test('resolveConfiguredUrl returns empty on unsafe, remote http, credential-bearing, or malformed inputs', () => {
  for (const bad of [
    'http://remote.example/v1',
    'javascript:alert(1)',
    'data:text/plain,hi',
    'https://user:pass@remote.example/v1',
    'https://remote.example/v1?x=1',
    'https://remote.example/v1#frag',
    'not a url',
    123,
    null,
  ]) {
    assert.equal(resolveConfiguredUrl(bad, FALLBACK), '', `expected empty for ${String(bad)}`);
  }
  assert.equal(isAllowedServiceUrl(new URL('https://ok.example/path')), true);
  assert.equal(isAllowedServiceUrl(new URL('http://evil.example/path')), false);
});

test('default builds resolve to documented public defaults while query overrides remain loopback-only', () => {
  assert.equal(HISTORY_BASE, DEFAULT_HISTORY_BASE);
  assert.equal(LIQ_LEVELS_URL, DEFAULT_LIQ_LEVELS_URL);
  assert.equal(historyUrl('BTC', '?history=https://evil.example/v1'), `${DEFAULT_HISTORY_BASE}/btc`);
  assert.equal(historyUrl('BTC', '?history=http://127.0.0.1:8791/v1'), 'http://127.0.0.1:8791/v1/btc');
  assert.equal(historyUrl('BTC', '?history=off'), '');
  assert.equal(liqLevelsUrl('?levels=https://evil.example/v1/btc/liquidations.json'), DEFAULT_LIQ_LEVELS_URL);
  assert.equal(liqLevelsUrl('?levels=http://localhost:8790/v1/btc/liquidations.json'), 'http://localhost:8790/v1/btc/liquidations.json');
});
