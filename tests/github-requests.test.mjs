/**
 * Tests for lib/github-requests.mjs — request counting and rate-limit logging.
 */

import { describe, it, beforeEach } from 'node:test';
import { strictEqual, deepStrictEqual, ok, match } from 'node:assert';

import {
  countedFetch,
  formatRequestSummary,
  recordRequest,
  requestSummary,
  resetRequestSummary
} from '../lib/github-requests.mjs';

function responseWith(headers = {}) {
  return { ok: true, headers: new Headers(headers) };
}

beforeEach(() => {
  resetRequestSummary();
});

describe('recordRequest', () => {
  it('counts requests by host and method', () => {
    recordRequest('https://api.github.com/repos/a/b', 'GET');
    recordRequest('https://api.github.com/graphql', 'POST');
    recordRequest('https://api.github.com/repos/a/b', 'get');
    recordRequest('https://github.com/orgs/x/people', 'GET');

    deepStrictEqual(requestSummary().requests, {
      'api.github.com GET': 2,
      'api.github.com POST': 1,
      'github.com GET': 1
    });
  });

  it('counts a URL that cannot be parsed as an unknown host', () => {
    recordRequest('not a url', 'GET');
    deepStrictEqual(requestSummary().requests, { 'unknown GET': 1 });
  });

  it('defaults the method to GET', () => {
    recordRequest('https://api.github.com/user');
    deepStrictEqual(requestSummary().requests, { 'api.github.com GET': 1 });
  });

  it('keeps the lowest remaining count within one rate-limit window', () => {
    const reset = 1800000000;
    const headers = (remaining) => ({
      'x-ratelimit-resource': 'core',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(remaining),
      'x-ratelimit-reset': String(reset)
    });

    recordRequest('https://api.github.com/a', 'GET', responseWith(headers(4999)));
    recordRequest('https://api.github.com/b', 'GET', responseWith(headers(4950)));
    // A late response from the same window reports a higher count: keep 4950.
    recordRequest('https://api.github.com/c', 'GET', responseWith(headers(4998)));

    deepStrictEqual(requestSummary().rateLimits, {
      'api.github.com core': { limit: 5000, remaining: 4950, reset }
    });
  });

  it('replaces an old window when the reset time moves forward', () => {
    const headers = (reset, remaining) => ({
      'x-ratelimit-resource': 'core',
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(remaining),
      'x-ratelimit-reset': String(reset)
    });

    recordRequest('https://api.github.com/a', 'GET', responseWith(headers(1000, 12)));
    recordRequest('https://api.github.com/a', 'GET', responseWith(headers(4600, 5000)));
    // An out-of-order response for the old window must not replace the new reading.
    recordRequest('https://api.github.com/a', 'GET', responseWith(headers(1000, 1)));

    deepStrictEqual(requestSummary().rateLimits, {
      'api.github.com core': { limit: 5000, remaining: 5000, reset: 4600 }
    });
  });

  it('keeps separate readings for a host and for each resource', () => {
    const headers = (resource, remaining) => ({
      'x-ratelimit-resource': resource,
      'x-ratelimit-limit': '5000',
      'x-ratelimit-remaining': String(remaining),
      'x-ratelimit-reset': '1800000000'
    });

    recordRequest('https://api.github.com/a', 'GET', responseWith(headers('core', 4999)));
    recordRequest('https://api.github.com/graphql', 'POST', responseWith(headers('graphql', 4800)));

    deepStrictEqual(Object.keys(requestSummary().rateLimits).sort(), [
      'api.github.com core',
      'api.github.com graphql'
    ]);
  });

  it('ignores responses without rate-limit headers', () => {
    recordRequest('https://api.github.com/a', 'GET', responseWith());
    deepStrictEqual(requestSummary().rateLimits, {});
  });

  it('ignores non-numeric rate-limit headers', () => {
    recordRequest(
      'https://api.github.com/a',
      'GET',
      responseWith({
        'x-ratelimit-resource': 'core',
        'x-ratelimit-limit': 'lots',
        'x-ratelimit-remaining': '5000'
      })
    );
    deepStrictEqual(requestSummary().rateLimits, {});
  });
});

describe('countedFetch', () => {
  it('returns the response and counts the GET request', async () => {
    const response = responseWith();
    const seen = [];
    const fakeFetch = async (url, init) => {
      seen.push([url, init]);
      return response;
    };

    const result = await countedFetch('https://api.github.com/a', { headers: { a: 'b' } }, fakeFetch);

    strictEqual(result, response);
    deepStrictEqual(seen, [['https://api.github.com/a', { headers: { a: 'b' } }]]);
    deepStrictEqual(requestSummary().requests, { 'api.github.com GET': 1 });
  });

  it('uses the method from init and records its rate-limit headers', async () => {
    const fakeFetch = async () =>
      responseWith({
        'x-ratelimit-resource': 'graphql',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4998',
        'x-ratelimit-reset': '1800000000'
      });

    await countedFetch('https://api.github.com/graphql', { method: 'POST' }, fakeFetch);

    deepStrictEqual(requestSummary().requests, { 'api.github.com POST': 1 });
    deepStrictEqual(requestSummary().rateLimits['api.github.com graphql'], {
      limit: 5000,
      remaining: 4998,
      reset: 1800000000
    });
  });

  it('counts a failed attempt and rethrows the original error', async () => {
    const failure = new Error('network down');
    const fakeFetch = async () => {
      throw failure;
    };

    await countedFetch('https://api.github.com/a', undefined, fakeFetch).then(
      () => {
        throw new Error('expected countedFetch to reject');
      },
      (error) => strictEqual(error, failure)
    );
    deepStrictEqual(requestSummary().requests, { 'api.github.com GET': 1 });
  });
});

describe('formatRequestSummary', () => {
  it('reports the total, the breakdown and the rate limit left', () => {
    recordRequest(
      'https://api.github.com/a',
      'GET',
      responseWith({
        'x-ratelimit-resource': 'core',
        'x-ratelimit-limit': '5000',
        'x-ratelimit-remaining': '4999',
        'x-ratelimit-reset': '1800000000'
      })
    );
    recordRequest('https://api.github.com/a', 'GET');

    const text = formatRequestSummary('[gh-summary]');

    match(text, /^\[gh-summary\] 2 requests this run: api\.github\.com GET 2$/m);
    match(text, /^\[gh-summary\] Rate limit api\.github\.com core: 4999 of 5000 left, resets /m);
    match(text, /2027-01-15T08:00:00\.000Z/);
  });

  it('uses the singular for one request', () => {
    recordRequest('https://api.github.com/a', 'GET');
    strictEqual(
      formatRequestSummary('[x]'),
      '[x] 1 request this run: api.github.com GET 1'
    );
  });

  it('reports no requests when nothing was counted', () => {
    strictEqual(formatRequestSummary('[x]'), '[x] 0 requests this run: none');
  });

  it('uses the supplied prefix', () => {
    recordRequest('https://api.github.com/a', 'GET');
    ok(formatRequestSummary('[custom]').startsWith('[custom] '));
  });
});

describe('resetRequestSummary', () => {
  it('clears both the counts and the rate limits', () => {
    recordRequest('https://api.github.com/a', 'GET');
    resetRequestSummary();
    deepStrictEqual(requestSummary(), { requests: {}, rateLimits: {} });
  });
});
