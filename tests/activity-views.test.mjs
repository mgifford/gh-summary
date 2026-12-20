/**
 * Tests for the shared activity-views module imported by app.js.
 *
 * These import the production module (rather than copying functions) and use
 * mocked event data, so the "View as of" logic is exercised as the page runs it.
 */

import { describe, it } from 'node:test';
import { strictEqual, deepStrictEqual, ok } from 'node:assert';

import {
    buildAsOfContextHtml,
    buildAsOfResultHtml,
    buildAsOfViews,
    clearLastQuery,
    formatDateInTimeZone,
    formatDateRange,
    getAsOfPeriod,
    getHalfMonthRange,
    getTimeZoneLabel,
    getViewAvailability,
    isValidDateString,
    isValidLastQuery,
    readLastQuery,
    saveLastQuery
} from '../lib/activity-views.js';

const FETCHED_AT = new Date('2026-12-20T17:00:00Z');
const TODAY = '2026-12-20';

function event(type, createdAt, repo = 'owner/repo') {
    return { type, created_at: createdAt, repo: { name: repo } };
}

// ── The period used by "View as of" ─────────────────────────────────────────

describe('getAsOfPeriod', () => {
    it('starts the period on the 1st for a date in the first half', () => {
        deepStrictEqual(getAsOfPeriod('2026-12-15'), {
            asOf: '2026-12-15',
            periodFrom: '2026-12-01',
            periodEnd: '2026-12-15',
            half: 1,
            year: 2026,
            month: 12
        });
    });

    it('the 15th and the 16th start different half-month periods', () => {
        const fifteenth = getAsOfPeriod('2026-12-15');
        const sixteenth = getAsOfPeriod('2026-12-16');
        strictEqual(fifteenth.periodFrom, '2026-12-01');
        strictEqual(sixteenth.periodFrom, '2026-12-16');
        strictEqual(sixteenth.periodEnd, '2026-12-31');
        strictEqual(fifteenth.half, 1);
        strictEqual(sixteenth.half, 2);
    });

    it('handles February month-end in a non-leap year', () => {
        const period = getAsOfPeriod('2026-02-28');
        strictEqual(period.periodFrom, '2026-02-16');
        strictEqual(period.periodEnd, '2026-02-28');
        strictEqual(period.half, 2);
    });

    it('handles February month-end in a leap year', () => {
        const period = getAsOfPeriod('2024-02-29');
        strictEqual(period.periodFrom, '2024-02-16');
        strictEqual(period.periodEnd, '2024-02-29');
    });

    it('the first of a month starts a new first-half period', () => {
        const period = getAsOfPeriod('2026-03-01');
        strictEqual(period.periodFrom, '2026-03-01');
        strictEqual(period.periodEnd, '2026-03-15');
    });

    it('rejects impossible and malformed dates', () => {
        strictEqual(getAsOfPeriod('2026-02-30'), null);
        strictEqual(getAsOfPeriod('2026-13-01'), null);
        strictEqual(getAsOfPeriod('yesterday'), null);
        strictEqual(getAsOfPeriod(''), null);
    });

    it('still exposes the half-month helpers it is built on', () => {
        deepStrictEqual(getHalfMonthRange(2026, 2, 2), {
            from: '2026-02-16',
            to: '2026-02-28'
        });
        strictEqual(isValidDateString('2026-12-10'), true);
        strictEqual(isValidDateString('2026-02-30'), false);
    });
});

// ── Building the two views from one mocked event list ────────────────────────

describe('buildAsOfViews: one fetch, two views', () => {
    const events = [
        event('PushEvent', '2026-11-30T12:00:00Z'),   // before the period
        event('PushEvent', '2026-12-09T12:00:00Z'),   // period, before selected day
        event('IssuesEvent', '2026-12-10T01:00:00Z'), // selected day
        event('PushEvent', '2026-12-10T10:00:00Z'),   // selected day
        event('PushEvent', '2026-12-11T09:00:00Z'),   // after selected day
        event('PushEvent', '2026-12-15T09:00:00Z'),   // later in the same half-month
        event('PushEvent', '2026-12-16T09:00:00Z')    // next period
    ];

    const view = buildAsOfViews(events, {
        asOf: '2026-12-10',
        username: 'alice',
        timeZone: 'UTC',
        fetchedAt: FETCHED_AT,
        today: TODAY
    });

    it('limits the query window to its half-month start through the selected date', () => {
        strictEqual(view.periodFrom, '2026-12-01');
        strictEqual(view.periodEnd, '2026-12-15');
        strictEqual(view.asOf, '2026-12-10');
        strictEqual(view.dayCount, 10);
    });

    it('activity on the selected day excludes earlier and later events', () => {
        strictEqual(view.day.summary.totalEvents, 2);
        deepStrictEqual(view.day.events.map((e) => e.created_at).sort(), [
            '2026-12-10T01:00:00Z',
            '2026-12-10T10:00:00Z'
        ]);
    });

    it('pay-period activity includes the 1st through the selected day only', () => {
        strictEqual(view.period.summary.totalEvents, 3);
        deepStrictEqual(view.period.dailyActivity.map((day) => day.date), [
            '2026-12-10',
            '2026-12-09'
        ]);
        ok(view.period.dailyActivity.every((day) => day.date <= '2026-12-10'));
    });

    it('counts the two views separately and keeps the username', () => {
        strictEqual(view.username, 'alice');
        strictEqual(view.day.summary.totalEvents, 2);
        notEqual(view.day.summary.totalEvents, view.period.summary.totalEvents);
    });

    it('the 15th and 16th produce different periods from the same event list', () => {
        const view15 = buildAsOfViews(events, {
            asOf: '2026-12-15', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        const view16 = buildAsOfViews(events, {
            asOf: '2026-12-16', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(view15.periodFrom, '2026-12-01');
        strictEqual(view15.period.summary.totalEvents, 5);
        strictEqual(view16.periodFrom, '2026-12-16');
        strictEqual(view16.period.summary.totalEvents, 1);
        strictEqual(view16.day.summary.totalEvents, 1);
    });

    it('handles February month-end with events on both sides of the boundary', () => {
        const februaryEvents = [
            event('PushEvent', '2026-02-15T12:00:00Z'), // first half
            event('PushEvent', '2026-02-16T12:00:00Z'), // second half starts
            event('PushEvent', '2026-02-28T12:00:00Z'), // month end, selected day
            event('PushEvent', '2026-03-01T12:00:00Z'), // next period
            event('PushEvent', '2024-02-29T12:00:00Z')  // leap day (not in 2026 range)
        ];
        const february = buildAsOfViews(februaryEvents, {
            asOf: '2026-02-28', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(february.periodFrom, '2026-02-16');
        strictEqual(february.periodEnd, '2026-02-28');
        strictEqual(february.period.summary.totalEvents, 2);
        strictEqual(february.day.summary.totalEvents, 1);

        const leap = buildAsOfViews(februaryEvents, {
            asOf: '2024-02-29', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(leap.periodFrom, '2024-02-16');
        strictEqual(leap.periodEnd, '2024-02-29');
        strictEqual(leap.day.summary.totalEvents, 1);
    });
});

// ── Time-zone boundaries ─────────────────────────────────────────────────────

describe('buildAsOfViews: days use the displayed time zone', () => {
    const lateEveningInToronto = event('PushEvent', '2026-12-11T04:30:00Z'); // Dec 10, 11:30 PM EST
    const lateEveningInUtc = event('IssuesEvent', '2026-12-10T03:30:00Z');  // Dec 9, 10:30 PM EST

    it('an event just before midnight in Toronto belongs to the Toronto day', () => {
        strictEqual(formatDateInTimeZone(new Date(lateEveningInToronto.created_at), 'America/Toronto'), '2026-12-10');
        const view = buildAsOfViews([lateEveningInToronto], {
            asOf: '2026-12-10', timeZone: 'America/Toronto', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(view.day.summary.totalEvents, 1);
        strictEqual(view.period.summary.totalEvents, 1);
    });

    it('the same instant falls on a different day in UTC', () => {
        strictEqual(formatDateInTimeZone(new Date(lateEveningInToronto.created_at), 'UTC'), '2026-12-11');
        const utcView = buildAsOfViews([lateEveningInToronto], {
            asOf: '2026-12-10', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(utcView.day.summary.totalEvents, 0);
        strictEqual(utcView.period.summary.totalEvents, 0);

        const nextUtcDay = buildAsOfViews([lateEveningInToronto], {
            asOf: '2026-12-11', timeZone: 'UTC', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(nextUtcDay.day.summary.totalEvents, 1);
    });

    it('shifts an early-UTC event into the previous Toronto day', () => {
        strictEqual(formatDateInTimeZone(new Date(lateEveningInUtc.created_at), 'America/Toronto'), '2026-12-09');
        const view = buildAsOfViews([lateEveningInUtc], {
            asOf: '2026-12-10', timeZone: 'America/Toronto', fetchedAt: FETCHED_AT, today: TODAY
        });
        strictEqual(view.day.summary.totalEvents, 0);
        strictEqual(view.period.summary.totalEvents, 1);
    });

    it('labels the effective time zone with its abbreviation and offset', () => {
        const label = getTimeZoneLabel('America/Toronto', new Date('2026-12-10T17:00:00Z'));
        strictEqual(label, 'America/Toronto (EST, UTC-05:00)');
        ok(getTimeZoneLabel('UTC', new Date('2026-12-10T17:00:00Z')).includes('UTC'));
    });
});

// ── Today's partial day, cutoff and fetch time ───────────────────────────────

describe('buildAsOfViews: today is a partial day', () => {
    const fetchedAt = new Date('2026-12-20T17:00:00Z'); // noon in Toronto
    const events = [
        event('PushEvent', '2026-12-19T15:00:00Z'),  // previous day, in the period
        event('PushEvent', '2026-12-20T14:00:00Z'),  // 9 AM Toronto, before the fetch
        event('IssuesEvent', '2026-12-20T18:00:00Z') // 1 PM Toronto, after the fetch
    ];

    it('marks today as partial and includes only events up to the fetch time', () => {
        const view = buildAsOfViews(events, {
            asOf: '2026-12-20',
            timeZone: 'America/Toronto',
            fetchedAt,
            today: '2026-12-20'
        });
        strictEqual(view.isToday, true);
        strictEqual(view.day.summary.totalEvents, 1);
        strictEqual(view.period.summary.totalEvents, 2);
        strictEqual(view.day.events[0].created_at, '2026-12-20T14:00:00Z');
    });

    it('a historical view is not marked today and excludes later activity', () => {
        const view = buildAsOfViews(events, {
            asOf: '2026-12-19',
            timeZone: 'America/Toronto',
            fetchedAt,
            today: '2026-12-20'
        });
        strictEqual(view.isToday, false);
        strictEqual(view.day.summary.totalEvents, 1);
        strictEqual(view.period.summary.totalEvents, 1);
    });

    it('shows a separate day cutoff and data fetch time', () => {
        const historical = buildAsOfViews(events, {
            asOf: '2026-12-19', timeZone: 'America/Toronto', fetchedAt, today: '2026-12-20'
        });
        const html = buildAsOfContextHtml(historical);
        ok(html.includes('Day cutoff:'));
        ok(html.includes('11:59:59 PM EST'));
        ok(html.includes('Data fetched:'));
        ok(html.includes('December 20, 2026'));
        ok(html.includes('Effective time zone:'));
        ok(html.includes('America/Toronto'));
        ok(!html.includes('Today — partial day'));

        const todayView = buildAsOfViews(events, {
            asOf: '2026-12-20', timeZone: 'America/Toronto', fetchedAt, today: '2026-12-20'
        });
        const todayHtml = buildAsOfContextHtml(todayView);
        ok(todayHtml.includes('Today — partial day'));
        ok(todayHtml.includes('partial day'));
    });
});

// ── Truncated history must not look like zero activity ──────────────────────

describe('truncated responses are shown as unavailable, not as zero', () => {
    const fetchedAt = new Date('2026-12-20T17:00:00Z');

    it('a truncated empty response reports both views as unavailable', () => {
        const view = buildAsOfViews([], {
            asOf: '2026-12-10',
            timeZone: 'UTC',
            fetchedAt,
            today: TODAY,
            truncated: true,
            oldestEventDate: '2026-12-18'
        });
        strictEqual(getViewAvailability(view, 'day'), 'unavailable');
        strictEqual(getViewAvailability(view, 'period'), 'unavailable');

        const html = buildAsOfResultHtml(view);
        ok(html.includes('Incomplete history:'));
        ok(html.includes('oldest event returned is from 2026-12-18'));
        ok(html.includes('Activity for this day is unavailable from this feed.'));
        ok(html.includes('Pay-period activity is unavailable from this feed.'));
        ok(!html.includes('No public activity was returned'));
        ok(!html.includes('stat-value'), 'must not render zero-valued stat cards');
    });

    it('a truncated feed with some period events still flags the empty day as unknown', () => {
        const view = buildAsOfViews([event('PushEvent', '2026-12-09T12:00:00Z')], {
            asOf: '2026-12-10',
            timeZone: 'UTC',
            fetchedAt,
            today: TODAY,
            truncated: true
        });
        strictEqual(getViewAvailability(view, 'day'), 'unavailable');
        strictEqual(getViewAvailability(view, 'period'), 'active');

        const html = buildAsOfResultHtml(view);
        ok(html.includes('Incomplete history:'));
        ok(html.includes('Activity for this day is unavailable from this feed.'));
        ok(!html.includes('id="selected-day-summary"'));
        ok(html.includes('id="pay-period-summary"'));
    });

    it('a complete empty response is reported as no activity', () => {
        const view = buildAsOfViews([], {
            asOf: '2026-12-10', timeZone: 'UTC', fetchedAt, today: TODAY
        });
        strictEqual(getViewAvailability(view, 'day'), 'empty');
        strictEqual(getViewAvailability(view, 'period'), 'empty');
        strictEqual(view.truncated, false);
        const html = buildAsOfResultHtml(view);
        ok(html.includes('No public activity was returned for this day.'));
        ok(!html.includes('Incomplete history:'));
    });
});

// ── The two labelled views ──────────────────────────────────────────────────

describe('buildAsOfResultHtml', () => {
    const view = buildAsOfViews([
        event('PushEvent', '2026-12-10T12:00:00Z'),
        event('IssuesEvent', '2026-12-09T12:00:00Z')
    ], {
        asOf: '2026-12-10',
        username: 'alice',
        timeZone: 'America/Toronto',
        fetchedAt: FETCHED_AT,
        today: TODAY
    });

    it('uses the two required labels', () => {
        const html = buildAsOfResultHtml(view);
        ok(html.includes('>Activity on selected day</h4>'));
        ok(html.includes('>Pay-period activity through selected day</h4>'));
    });

    it('shows the selected dates, time zone, cutoff and fetch time', () => {
        const html = buildAsOfResultHtml(view);
        ok(html.includes('View as of:'));
        ok(html.includes('Thursday, 10 December 2026'));
        ok(html.includes('1–15 December 2026'));
        ok(html.includes('This view covers 1–10 December 2026'));
        ok(html.includes('Effective time zone:'));
        ok(html.includes('America/Toronto (EST, UTC-05:00)'));
        ok(html.includes('Day cutoff:'));
        ok(html.includes('Data fetched:'));
    });

    it('creates chart containers for the active views', () => {
        const html = buildAsOfResultHtml(view);
        ok(html.includes('id="selected-day-summary"'));
        ok(html.includes('id="selected-day-type-chart"'));
        ok(html.includes('id="pay-period-summary"'));
        ok(html.includes('id="pay-period-daily-timeline"'));
    });

    it('formats compact date ranges', () => {
        strictEqual(formatDateRange('2026-12-01', '2026-12-15'), '1–15 December 2026');
        strictEqual(formatDateRange('2026-12-16', '2026-12-16'), '16 December 2026');
        strictEqual(formatDateRange('2026-12-16', '2027-01-15'), '16 December 2026 – 15 January 2027');
    });
});

// ── Saved query includes the as-of date, old entries still load ──────────────

function makeStorage() {
    const values = new Map();
    return {
        getItem: (key) => (values.has(key) ? values.get(key) : null),
        setItem: (key, value) => values.set(key, String(value)),
        removeItem: (key) => values.delete(key)
    };
}

describe('saved query with an as-of date', () => {
    it('round-trips username, range and asOf', () => {
        const storage = makeStorage();
        strictEqual(saveLastQuery(' alice ', '2026-12-01', '2026-12-10', '2026-12-10', storage), true);
        deepStrictEqual(readLastQuery(storage), {
            username: 'alice',
            from: '2026-12-01',
            to: '2026-12-10',
            asOf: '2026-12-10'
        });
        strictEqual(clearLastQuery(storage), true);
        strictEqual(readLastQuery(storage), null);
    });

    it('still accepts a saved query written before asOf existed', () => {
        const storage = makeStorage();
        strictEqual(saveLastQuery('alice', '2026-12-01', '2026-12-15', '', storage), true);
        deepStrictEqual(readLastQuery(storage), {
            username: 'alice',
            from: '2026-12-01',
            to: '2026-12-15'
        });
        strictEqual(isValidLastQuery({ username: 'alice', from: '2026-12-01', to: '2026-12-15' }), true);
    });

    it('rejects an invalid asOf value', () => {
        strictEqual(isValidLastQuery({
            username: 'alice', from: '2026-12-01', to: '2026-12-10', asOf: '2026-02-30'
        }), false);
        strictEqual(isValidLastQuery({
            username: 'alice', from: '2026-12-01', to: '2026-12-10', asOf: 'tomorrow'
        }), false);
        strictEqual(isValidLastQuery({
            username: 'alice', from: '2026-12-01', to: '2026-12-10', asOf: null
        }), false);
    });

    it('returns null instead of throwing when storage is blocked', () => {
        const blocked = {
            getItem() { throw new Error('blocked'); },
            setItem() { throw new Error('blocked'); },
            removeItem() { throw new Error('blocked'); }
        };
        strictEqual(readLastQuery(blocked), null);
        strictEqual(saveLastQuery('alice', '', '', '', blocked), false);
        strictEqual(clearLastQuery(blocked), false);
    });
});

// small local helper so the first suite does not depend on node's notEqual import
function notEqual(actual, expected) {
    ok(actual !== expected, `expected ${actual} to differ from ${expected}`);
}
