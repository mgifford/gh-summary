/**
 * Request accounting for the GitHub API.
 *
 * The generators run once per schedule and exit. A module-level tally is
 * therefore enough: every request attempt (including retries and network
 * failures) is counted by host and method, and the lowest remaining rate
 * limit seen for each host/resource is kept.
 *
 * Nothing here is sent anywhere: the summary is only logged at the end of a
 * run so the output shows how many requests the run actually used and which
 * token limit it was working against.
 */

const requestCounts = new Map();
const rateLimits = new Map();

function hostOf(url) {
  try {
    return new URL(url).host || 'unknown';
  } catch {
    return 'unknown';
  }
}

/** Count one request attempt and, when it carries them, remember its rate-limit headers. */
export function recordRequest(url, method = 'GET', response) {
  const host = hostOf(url);
  const verb = String(method || 'GET').toUpperCase();
  const key = `${host} ${verb}`;
  requestCounts.set(key, (requestCounts.get(key) ?? 0) + 1);

  const headers = response?.headers;
  if (!headers || typeof headers.get !== 'function') return;

  const resource = headers.get('x-ratelimit-resource');
  const rawLimit = headers.get('x-ratelimit-limit');
  const rawRemaining = headers.get('x-ratelimit-remaining');
  if (!resource || rawLimit === null || rawRemaining === null) return;

  const limit = Number(rawLimit);
  const remaining = Number(rawRemaining);
  if (!Number.isFinite(limit) || !Number.isFinite(remaining)) return;

  const rawReset = headers.get('x-ratelimit-reset');
  const reset = rawReset === null ? 0 : Number(rawReset);
  const reading = {
    limit,
    remaining,
    reset: Number.isFinite(reset) ? reset : 0
  };

  const readingKey = `${host} ${resource}`;
  const previous = rateLimits.get(readingKey);
  // Responses can arrive out of order. A later reset is a newer window and
  // replaces the old reading; within one window keep the lowest count seen.
  if (
    !previous ||
    reading.reset > previous.reset ||
    (reading.reset === previous.reset && reading.remaining < previous.remaining)
  ) {
    rateLimits.set(readingKey, reading);
  }
}

/**
 * `fetch`, with the attempt counted. Pass a replacement fetch function as the
 * third argument in tests.
 */
export async function countedFetch(url, init, fetchImpl = globalThis.fetch) {
  const method = String(init?.method || 'GET').toUpperCase();
  try {
    const response = await fetchImpl(url, init);
    recordRequest(url, method, response);
    return response;
  } catch (error) {
    recordRequest(url, method);
    throw error;
  }
}

export function requestSummary() {
  return {
    requests: Object.fromEntries(
      [...requestCounts.entries()].sort(([a], [b]) => a.localeCompare(b))
    ),
    rateLimits: Object.fromEntries(
      [...rateLimits.entries()].sort(([a], [b]) => a.localeCompare(b))
    )
  };
}

/** Clear the tally. Only needed by tests; a script runs once per process. */
export function resetRequestSummary() {
  requestCounts.clear();
  rateLimits.clear();
}

/** Lines to log at the end of a run: request counts by host/method, then the rate limits left. */
export function formatRequestSummary(prefix = '[gh-summary]') {
  const { requests, rateLimits: limits } = requestSummary();
  const entries = Object.entries(requests);
  const total = entries.reduce((sum, [, count]) => sum + count, 0);
  const byKey = entries.map(([key, count]) => `${key} ${count}`).join(', ') || 'none';

  const lines = [
    `${prefix} ${total} request${total === 1 ? '' : 's'} this run: ${byKey}`
  ];

  for (const [key, reading] of Object.entries(limits)) {
    const resets = reading.reset
      ? new Date(reading.reset * 1000).toISOString()
      : 'unknown';
    lines.push(
      `${prefix} Rate limit ${key}: ${reading.remaining} of ${reading.limit} left, resets ${resets}`
    );
  }

  return lines.join('\n');
}
