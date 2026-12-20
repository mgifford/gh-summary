/**
 * Tests for the half-month date helpers and saved-query storage.
 *
 * These functions are imported from lib/activity-views.js, the shared module
 * app.js imports, so the tests exercise production code instead of copies.
 */

import { describe, it, beforeEach } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';

import {
    LAST_QUERY_STORAGE_KEY,
    clearLastQuery,
    getHalfMonthPeriod,
    getHalfMonthRange,
    isValidLastQuery,
    readLastQuery,
    saveLastQuery
} from '../lib/activity-views.js';

// ── A fake localStorage for the storage tests ─────────────────────────────

function makeStorage() {
    const values = new Map();
    return {
        values,
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key)
    };
}

let fakeStorage = makeStorage();
Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get: () => fakeStorage,
    set: (value) => { fakeStorage = value; }
});

beforeEach(() => {
    fakeStorage = makeStorage();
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
        globalThis.localStorage.setItem(LAST_QUERY_STORAGE_KEY, '{not json');
        strictEqual(readLastQuery(), null);

        globalThis.localStorage.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify({ username: '', from: '' }));
        strictEqual(readLastQuery(), null);

        globalThis.localStorage.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify(['mgifford']));
        strictEqual(readLastQuery(), null);
    });

    it('clears the saved query', () => {
        saveLastQuery('mgifford', '2026-12-01', '2026-12-15');
        strictEqual(clearLastQuery(), true);
        strictEqual(readLastQuery(), null);
    });

    it('does not throw when storage is blocked', () => {
        globalThis.localStorage = {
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
