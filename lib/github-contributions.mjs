/**
 * Opt-in GitHub GraphQL "contributions" summary.
 *
 * The Events API (used by generate-data.mjs) only exposes a rolling window of
 * about 300 public events. GitHub's GraphQL contributionsCollection covers a
 * date range instead, so this module is a prototype for comparing the two.
 *
 * It is NOT a drop-in replacement for the event stream: it returns aggregate
 * counts for commits, issues, pull requests and pull request reviews (by day
 * and by repository), not individual events, comments, discussions, wiki
 * edits, releases or commit messages.
 *
 * Privacy: private repositories are never named in the output; their counts
 * are merged into a single "private-repos" entry. Private contributions only
 * appear when the token belongs to the tracked user and can read them.
 */

import { countedFetch } from './github-requests.mjs';

export const GRAPHQL_ENDPOINT = 'https://api.github.com/graphql';

/**
 * One query for the whole period. `maxRepositories: 100` is the connection
 * maximum. The per-repository contribution connections are narrowed to
 * totalCount so the query stays cheap (only one contribution node per repo).
 */
export const CONTRIBUTIONS_QUERY = `query UserContributions(
  $login: String!
  $from: DateTime!
  $to: DateTime!
) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
      restrictedContributionsCount
      totalCommitContributions
      totalIssueContributions
      totalPullRequestContributions
      totalPullRequestReviewContributions
      commitContributionsByRepository(maxRepositories: 100) {
        repository {
          nameWithOwner
          isPrivate
          visibility
        }
        contributions(first: 1) {
          totalCount
        }
      }
      issueContributionsByRepository(maxRepositories: 100) {
        repository {
          nameWithOwner
          isPrivate
          visibility
        }
        contributions(first: 1) {
          totalCount
        }
      }
      pullRequestContributionsByRepository(maxRepositories: 100) {
        repository {
          nameWithOwner
          isPrivate
          visibility
        }
        contributions(first: 1) {
          totalCount
        }
      }
      pullRequestReviewContributionsByRepository(maxRepositories: 100) {
        repository {
          nameWithOwner
          isPrivate
          visibility
        }
        contributions(first: 1) {
          totalCount
        }
      }
    }
  }
}`;

function isCount(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Turn a GraphQL response into the prototype's output shape.
 *
 * Any GraphQL error is treated as a failure rather than writing partial
 * counts: a missing total must not silently become 0. Returns
 * { status: 'ok', data } | { status: 'not_found' } | { status: 'failed', reason }.
 */
export function parseContributions(response, { from, to } = {}) {
  if (!response || typeof response !== 'object') {
    return { status: 'failed', reason: 'no response' };
  }

  const errors = Array.isArray(response.errors) ? response.errors : [];
  if (errors.length > 0) {
    if (errors.some((error) => error?.type === 'NOT_FOUND')) {
      return { status: 'not_found' };
    }
    const first = errors[0] || {};
    return {
      status: 'failed',
      reason: first.type || first.message || 'GraphQL returned an error'
    };
  }

  const collection = response.data?.user?.contributionsCollection;
  if (!collection) {
    return { status: 'failed', reason: 'no contributionsCollection in response' };
  }

  const calendar = collection.contributionCalendar;
  if (
    !calendar ||
    !isCount(calendar.totalContributions) ||
    !Array.isArray(calendar.weeks) ||
    !isCount(collection.totalCommitContributions) ||
    !isCount(collection.totalIssueContributions) ||
    !isCount(collection.totalPullRequestContributions) ||
    !isCount(collection.totalPullRequestReviewContributions)
  ) {
    return { status: 'failed', reason: 'incomplete contributionsCollection' };
  }

  const fromDate = typeof from === 'string' ? from.slice(0, 10) : null;
  const toDate = typeof to === 'string' ? to.slice(0, 10) : null;

  const daily = [];
  for (const week of calendar.weeks) {
    for (const day of week?.contributionDays || []) {
      if (!day?.date || !isCount(day.contributionCount)) continue;
      if (fromDate && day.date < fromDate) continue;
      if (toDate && day.date > toDate) continue;
      daily.push({ date: day.date, count: day.contributionCount });
    }
  }
  daily.sort((a, b) => a.date.localeCompare(b.date));

  // Merge the four per-repository lists into one row per repository. Private
  // repository names are aggregated instead of being written to the output.
  const byRepository = new Map();
  const addCounts = (entries, field) => {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const repository = entry?.repository;
      const count = entry?.contributions?.totalCount;
      if (!repository || !isCount(count)) continue;

      // Only an explicitly public repository is named. Internal and private
      // repositories (or one whose visibility is unknown) are aggregated.
      const isPublic =
        repository.visibility === 'PUBLIC' ||
        (repository.visibility === undefined && repository.isPrivate === false);
      const name = isPublic ? repository.nameWithOwner : 'private-repos';
      if (!name) continue;

      if (!byRepository.has(name)) {
        byRepository.set(name, {
          repository: name,
          private: !isPublic,
          commits: 0,
          issues: 0,
          pullRequests: 0,
          pullRequestReviews: 0
        });
      }
      byRepository.get(name)[field] += count;
    }
  };

  addCounts(collection.commitContributionsByRepository, 'commits');
  addCounts(collection.issueContributionsByRepository, 'issues');
  addCounts(collection.pullRequestContributionsByRepository, 'pullRequests');
  addCounts(collection.pullRequestReviewContributionsByRepository, 'pullRequestReviews');

  const repositories = [...byRepository.values()].sort((a, b) => {
    const totalA = a.commits + a.issues + a.pullRequests + a.pullRequestReviews;
    const totalB = b.commits + b.issues + b.pullRequests + b.pullRequestReviews;
    return totalB - totalA || a.repository.localeCompare(b.repository);
  });

  return {
    status: 'ok',
    data: {
      summary: {
        totalContributions: calendar.totalContributions,
        restrictedContributions: isCount(collection.restrictedContributionsCount)
          ? collection.restrictedContributionsCount
          : 0,
        commitContributions: collection.totalCommitContributions,
        issueContributions: collection.totalIssueContributions,
        pullRequestContributions: collection.totalPullRequestContributions,
        pullRequestReviewContributions: collection.totalPullRequestReviewContributions
      },
      daily,
      repositories
    }
  };
}

/**
 * Run CONTRIBUTIONS_QUERY for `username`. Requests are counted by
 * lib/github-requests.mjs so they show up in the run's summary log.
 */
export async function fetchContributions(
  username,
  { token, from, to, fetchImpl = globalThis.fetch } = {}
) {
  if (!token) {
    return { status: 'failed', reason: 'a GitHub token is required for the GraphQL API' };
  }

  let response;
  try {
    response = await countedFetch(
      GRAPHQL_ENDPOINT,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'gh-summary-pages',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          query: CONTRIBUTIONS_QUERY,
          variables: { login: username, from, to }
        })
      },
      fetchImpl
    );
  } catch (error) {
    return { status: 'failed', reason: `request failed: ${error?.message || error}` };
  }

  if (!response.ok) {
    return { status: 'failed', reason: `HTTP ${response.status}` };
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    return { status: 'failed', reason: 'response was not JSON' };
  }

  return parseContributions(payload, { from, to });
}
