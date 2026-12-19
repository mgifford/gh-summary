/**
 * Tests for the half-month date helpers and the saved-query storage in app.js:
 *   getHalfMonthRange, getHalfMonthPeriod, isValidLastQuery, readLastQuery,
 *   saveLastQuery, clearLastQuery
 *
 * The functions are copied from app.js, as the other app.js tests do, so they
 * can be tested without a DOM.
 */

import { describe, it, beforeEach } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';

const LAST_QUERY_STORAGE_KEY = 'gh-summary:last-query:v1';

function parseDateLocal(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const [year, month, day] = parts;
    return new Date(year, month - 1, day);
}

// ── Copied from app.js ───────────────────────────────────────────────────────

function getHalfMonthRange(year, month, half) {
    const mm = String(month).padStart(2, '0');
    if (half === 1) {
        return { from: `${year}-${mm}-01`, to: `${year}-${mm}-15` };
    }
    const lastDay = new Date(year, month, 0).getDate();
    return { from: `${year}-${mm}-16`, to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}` };
}

function getHalfMonthPeriod(date) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const half = date.getDate() <= 15 ? 1 : 2;
    return { year, month, half, ...getHalfMonthRange(year, month, half) };
}

function isValidStoredDate(value) {
    return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && parseDateLocal(value) !== null;
}

function isValidLastQuery(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (typeof value.username !== 'string' || !value.username.trim()) return false;
    if (value.from !== '' && !isValidStoredDate(value.from)) return false;
    if (value.to !== '' && !isValidStoredDate(value.to)) return false;
    if (value.from && value.to && value.from > value.to) return false;
    return true;
}

function readLastQuery() {
    try {
        const raw = window.localStorage.getItem(LAST_QUERY_STORAGE_KEY);
        if (!raw) return null;
        const saved = JSON.parse(raw);
        return isValidLastQuery(saved) ? { ...saved, username: saved.username.trim() } : null;
    } catch {
        return null;
    }
}

function saveLastQuery(username, fromDate, toDate) {
    try {
        window.localStorage.setItem(
            LAST_QUERY_STORAGE_KEY,
            JSON.stringify({ username: username.trim(), from: fromDate || '', to: toDate || '' })
        );
        return true;
    } catch {
        return false;
    }
}

function clearLastQuery() {
    try {
        window.localStorage.removeItem(LAST_QUERY_STORAGE_KEY);
        return true;
    } catch {
        return false;
    }
}

// ── A fake window.localStorage for the storage tests ────────────────────────

function makeStorage() {
    const values = new Map();
    return {
        values,
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key)
    };
}

const window = { localStorage: makeStorage() };

beforeEach(() => {
    window.localStorage = makeStorage();
});

describe('getHalfMonthRange', () => {
    it('first half is the 1st through the 15th', () => {
        deepStrictEqual(getHalfMonthRange(2026, 12, 1), {
            from: '2026-12-01',
            to: '2026-12-15'
        });
    });

    it('second half is the 16th through the last day of the month', () => {
        deepStrictEqual(getHalfMonthRange(2026, 12, 2), {
            from: '2026-12-16',
            to: '2026-12-31'
        });
    });

    it('handles a 30-day month', () => {
        deepStrictEqual(getHalfMonthRange(2026, 4, 2), {
            from: '2026-04-16',
            to: '2026-04-30'
        });
    });

    it('handles February in a non-leap year', () => {
        deepStrictEqual(getHalfMonthRange(2026, 2, 2), {
            from: '2026-02-16',
            to: '2026-02-28'
        });
    });

    it('handles February in a leap year', () => {
        deepStrictEqual(getHalfMonthRange(2024, 2, 2), {
            from: '2024-02-16',
            to: '2024-02-29'
        });
    });

    it('pads single-digit months and days', () => {
        deepStrictEqual(getHalfMonthRange(2026, 1, 2), {
            from: '2026-01-16',
            to: '2026-01-31'
        });
        deepStrictEqual(getHalfMonthRange(2026, 9, 1), {
            from: '2026-09-01',
            to: '2026-09-15'
        });
    });
});

describe('getHalfMonthPeriod', () => {
    it('puts the 1st through the 15th in the first half', () => {
        deepStrictEqual(getHalfMonthPeriod(new Date(2026, 11, 1)), {
            year: 2026,
            month: 12,
            half: 1,
            from: '2026-12-01',
            to: '2026-12-15'
        });
        strictEqual(getHalfMonthPeriod(new Date(2026, 11, 15)).half, 1);
    });

    it('puts the 16th onward in the second half', () => {
        strictEqual(getHalfMonthPeriod(new Date(2026, 11, 16)).half, 2);
        deepStrictEqual(getHalfMonthPeriod(new Date(2026, 11, 31)), {
            year: 2026,
            month: 12,
            half: 2,
            from: '2026-12-16',
            to: '2026-12-31'
        });
    });
});

describe('isValidLastQuery', () => {
    it('accepts a query with both dates', () => {
        strictEqual(
            isValidLastQuery({ username: 'mgifford', from: '2026-12-01', to: '2026-12-15' }),
            true
        );
    });

    it('accepts empty date values', () => {
        strictEqual(isValidLastQuery({ username: 'mgifford', from: '', to: '' }), true);
    });

    it('rejects values that are not an object with a username', () => {
        strictEqual(isValidLastQuery(null), false);
        strictEqual(isValidLastQuery([]), false);
        strictEqual(isValidLastQuery({ username: ' ', from: '', to: '' }), false);
        strictEqual(isValidLastQuery({ from: '', to: '' }), false);
    });

    it('rejects malformed dates', () => {
        strictEqual(isValidLastQuery({ username: 'x', from: 'yesterday', to: '' }), false);
        strictEqual(isValidLastQuery({ username: 'x', from: '2026-12-01', to: '12/15/2026' }), false);
    });

    it('rejects a range whose start is after its end', () => {
        strictEqual(
            isValidLastQuery({ username: 'x', from: '2026-12-15', to: '2026-12-01' }),
            false
        );
    });
});

describe('readLastQuery / saveLastQuery / clearLastQuery', () => {
    it('round-trips the last query, trimming the username', () => {
        strictEqual(saveLastQuery('  mgifford ', '2026-12-01', '2026-12-15'), true);
        deepStrictEqual(readLastQuery(), {
            username: 'mgifford',
            from: '2026-12-01',
            to: '2026-12-15'
        });
    });

    it('returns null when nothing is saved', () => {
        strictEqual(readLastQuery(), null);
    });

    it('ignores corrupt or unexpected stored values', () => {
        window.localStorage.setItem(LAST_QUERY_STORAGE_KEY, '{not json');
        strictEqual(readLastQuery(), null);

        window.localStorage.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify({ username: '', from: '' }));
        strictEqual(readLastQuery(), null);

        window.localStorage.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify(['mgifford']));
        strictEqual(readLastQuery(), null);
    });

    it('clears the saved query', () => {
        saveLastQuery('mgifford', '2026-12-01', '2026-12-15');
        strictEqual(clearLastQuery(), true);
        strictEqual(readLastQuery(), null);
    });

    it('does not throw when storage is blocked', () => {
        window.localStorage = {
            getItem() {
                throw new Error('blocked');
            },
            setItem() {
                throw new Error('blocked');
            },
            removeItem() {
                throw new Error('blocked');
            }
        };
        strictEqual(readLastQuery(), null);
        strictEqual(saveLastQuery('mgifford', '2026-12-01', '2026-12-15'), false);
        strictEqual(clearLastQuery(), false);
        ok(true);
    });
});
