/**
 * Tests for lib/github-contributions.mjs — the opt-in GraphQL contributions
 * prototype (response parsing, aggregation and failure handling).
 */

import { describe, it, beforeEach } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';

import {
  CONTRIBUTIONS_QUERY,
  fetchContributions,
  parseContributions
} from '../lib/github-contributions.mjs';
import { requestSummary, resetRequestSummary } from '../lib/github-requests.mjs';

const FROM = '2026-11-19T00:00:00.000Z';
const TO = '2026-11-21T23:59:59.000Z';

function payload() {
  return {
    data: {
      user: {
        contributionsCollection: {
          contributionCalendar: {
            totalContributions: 10,
            weeks: [
              {
                contributionDays: [
                  { date: '2026-11-01', contributionCount: 2 },
                  { date: '2026-11-20', contributionCount: 3 },
                  { date: '2026-11-21', contributionCount: 1 }
                ]
              }
            ]
          },
          restrictedContributionsCount: 4,
          totalCommitContributions: 6,
          totalIssueContributions: 1,
          totalPullRequestContributions: 2,
          totalPullRequestReviewContributions: 1,
          commitContributionsByRepository: [
            {
              repository: { nameWithOwner: 'acme/public', isPrivate: false, visibility: 'PUBLIC' },
              contributions: { totalCount: 5 }
            },
            {
              repository: { nameWithOwner: 'acme/secret', isPrivate: true, visibility: 'PRIVATE' },
              contributions: { totalCount: 1 }
            }
          ],
          issueContributionsByRepository: [],
          pullRequestContributionsByRepository: [
            {
              repository: { nameWithOwner: 'acme/public', isPrivate: false, visibility: 'PUBLIC' },
              contributions: { totalCount: 2 }
            }
          ],
          pullRequestReviewContributionsByRepository: [
            {
              repository: { nameWithOwner: 'acme/public', isPrivate: false, visibility: 'PUBLIC' },
              contributions: { totalCount: 1 }
            }
          ]
        }
      }
    }
  };
}

beforeEach(() => {
  resetRequestSummary();
});

describe('parseContributions', () => {
  it('returns the summary totals from the contribution collection', () => {
    const result = parseContributions(payload(), { from: FROM, to: TO });
    strictEqual(result.status, 'ok');
    deepStrictEqual(result.data.summary, {
      totalContributions: 10,
      restrictedContributions: 4,
      commitContributions: 6,
      issueContributions: 1,
      pullRequestContributions: 2,
      pullRequestReviewContributions: 1
    });
  });

  it('keeps only calendar days inside the requested range, sorted', () => {
    const result = parseContributions(payload(), { from: FROM, to: TO });
    deepStrictEqual(result.data.daily, [
      { date: '2026-11-20', count: 3 },
      { date: '2026-11-21', count: 1 }
    ]);
  });

  it('merges the four by-repository lists into one row per public repository', () => {
    const result = parseContributions(payload(), { from: FROM, to: TO });
    const pub = result.data.repositories.find((r) => r.repository === 'acme/public');
    deepStrictEqual(pub, {
      repository: 'acme/public',
      private: false,
      commits: 5,
      issues: 0,
      pullRequests: 2,
      pullRequestReviews: 1
    });
  });

  it('aggregates private repositories without exposing their names', () => {
    const result = parseContributions(payload(), { from: FROM, to: TO });
    const rows = result.data.repositories.filter((r) => r.private);
    strictEqual(rows.length, 1);
    strictEqual(rows[0].repository, 'private-repos');
    strictEqual(rows[0].commits, 1);
    ok(!JSON.stringify(result.data).includes('acme/secret'));
  });

  it('aggregates internal repositories too', () => {
    const data = payload();
    data.data.user.contributionsCollection.issueContributionsByRepository = [
      {
        repository: { nameWithOwner: 'acme/internal', isPrivate: false, visibility: 'INTERNAL' },
        contributions: { totalCount: 2 }
      }
    ];
    const result = parseContributions(data, { from: FROM, to: TO });
    ok(!JSON.stringify(result.data).includes('acme/internal'));
    const priv = result.data.repositories.find((r) => r.repository === 'private-repos');
    strictEqual(priv.issues, 2);
    strictEqual(priv.private, true);
  });

  it('sorts repositories by their total contribution count', () => {
    const result = parseContributions(payload(), { from: FROM, to: TO });
    strictEqual(result.data.repositories[0].repository, 'acme/public');
    strictEqual(result.data.repositories[1].repository, 'private-repos');
  });

  it('reports a missing user as not_found', () => {
    const result = parseContributions({
      data: { user: null },
      errors: [{ type: 'NOT_FOUND', message: 'Could not resolve to a User' }]
    });
    deepStrictEqual(result, { status: 'not_found' });
  });

  it('treats any other GraphQL error as a failure', () => {
    const result = parseContributions({
      data: null,
      errors: [{ type: 'INSUFFICIENT_SCOPES', message: 'Resource not accessible' }]
    });
    deepStrictEqual(result, { status: 'failed', reason: 'INSUFFICIENT_SCOPES' });
  });

  it('fails when the collection is missing', () => {
    deepStrictEqual(parseContributions({ data: { user: {} } }), {
      status: 'failed',
      reason: 'no contributionsCollection in response'
    });
  });

  it('fails when a total is missing instead of writing a misleading zero', () => {
    const bad = payload();
    delete bad.data.user.contributionsCollection.totalCommitContributions;
    deepStrictEqual(parseContributions(bad), {
      status: 'failed',
      reason: 'incomplete contributionsCollection'
    });
  });

  it('fails on a null response', () => {
    deepStrictEqual(parseContributions(null), { status: 'failed', reason: 'no response' });
  });
});

describe('fetchContributions', () => {
  it('does not call GitHub without a token', async () => {
    let called = false;
    const fakeFetch = async () => {
      called = true;
      return new Response('{}');
    };

    const result = await fetchContributions('mgifford', { token: '', from: FROM, to: TO, fetchImpl: fakeFetch });

    strictEqual(result.status, 'failed');
    ok(/token/i.test(result.reason));
    strictEqual(called, false);
  });

  it('posts the query and variables and records the request', async () => {
    let seen;
    const fakeFetch = async (url, init) => {
      seen = { url, init };
      return new Response(JSON.stringify(payload()), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    };

    const result = await fetchContributions('mgifford', {
      token: 'test-token',
      from: FROM,
      to: TO,
      fetchImpl: fakeFetch
    });

    strictEqual(result.status, 'ok');
    strictEqual(seen.url, 'https://api.github.com/graphql');
    strictEqual(seen.init.method, 'POST');
    strictEqual(seen.init.headers.Authorization, 'Bearer test-token');
    const body = JSON.parse(seen.init.body);
    strictEqual(body.query, CONTRIBUTIONS_QUERY);
    deepStrictEqual(body.variables, { login: 'mgifford', from: FROM, to: TO });
    deepStrictEqual(requestSummary().requests, { 'api.github.com POST': 1 });
  });

  it('reports an HTTP error without throwing', async () => {
    const fakeFetch = async () => new Response('nope', { status: 401 });
    const result = await fetchContributions('mgifford', {
      token: 'bad',
      from: FROM,
      to: TO,
      fetchImpl: fakeFetch
    });
    deepStrictEqual(result, { status: 'failed', reason: 'HTTP 401' });
  });

  it('reports a network error without throwing', async () => {
    const fakeFetch = async () => {
      throw new Error('offline');
    };
    const result = await fetchContributions('mgifford', {
      token: 't',
      from: FROM,
      to: TO,
      fetchImpl: fakeFetch
    });
    strictEqual(result.status, 'failed');
    ok(result.reason.includes('offline'));
    deepStrictEqual(requestSummary().requests, { 'api.github.com POST': 1 });
  });

  it('reports a non-JSON response without throwing', async () => {
    const fakeFetch = async () => new Response('not json', { status: 200 });
    const result = await fetchContributions('mgifford', {
      token: 't',
      from: FROM,
      to: TO,
      fetchImpl: fakeFetch
    });
    deepStrictEqual(result, { status: 'failed', reason: 'response was not JSON' });
  });
});
