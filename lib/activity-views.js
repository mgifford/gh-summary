// Shared activity helpers used by app.js and the Node tests.
//
// This module is deliberately DOM-free so the tests exercise the same pure
// code that the page runs. app.js is loaded as an ES module and imports from
// here.

const DAY_MS = 24 * 60 * 60 * 1000;
export const LAST_QUERY_STORAGE_KEY = 'gh-summary:last-query:v1';

const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
];

// ── Dates, time zones and half-month periods ────────────────────────────────

// Parse a YYYY-MM-DD string as local midnight to avoid the off-by-one timezone
// issue that occurs when new Date('YYYY-MM-DD') is treated as UTC midnight and
// then displayed with toLocaleDateString() in a negative-offset timezone.
export function parseDateLocal(dateStr) {
    if (!dateStr || typeof dateStr !== 'string') return null;
    const parts = dateStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(isNaN)) return null;
    const [year, month, day] = parts;
    return new Date(year, month - 1, day);
}

// Format a Date object as a YYYY-MM-DD string using the local timezone.
export function formatLocalDate(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// A real calendar date: 2026-02-30 must not pass even though Date would
// normalise it to 2026-03-02.
export function isValidDateString(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date = parseDateLocal(value);
    if (!date || Number.isNaN(date.getTime())) return false;
    return formatLocalDate(date) === value;
}

// The page has no time-zone picker: it groups and labels days in the
// browser's time zone, so the displayed zone is the effective one.
export function getEffectiveTimeZone() {
    try {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (zone) return zone;
    } catch {
        // fall through
    }
    return 'UTC';
}

// The YYYY-MM-DD date an instant falls on in the given time zone.
export function formatDateInTimeZone(date, timeZone = getEffectiveTimeZone()) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '';
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone, year: 'numeric', month: '2-digit', day: '2-digit'
        }).formatToParts(date);
        const value = (type) => parts.find((part) => part.type === type)?.value || '';
        return `${value('year')}-${value('month')}-${value('day')}`;
    } catch {
        return formatLocalDate(date);
    }
}

export function getTimeZoneAbbreviation(timeZone, date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone, timeZoneName: 'short'
        }).formatToParts(date);
        return parts.find((part) => part.type === 'timeZoneName')?.value || '';
    } catch {
        return '';
    }
}

function normaliseOffsetLabel(raw) {
    if (!raw) return '';
    if (raw === 'GMT' || raw === 'UTC') return 'UTC+00:00';
    const match = /^(?:GMT|UTC)([+-])(\d{1,2})(?::?(\d{2}))?$/.exec(raw);
    if (!match) return raw;
    return `UTC${match[1]}${match[2].padStart(2, '0')}:${match[3] || '00'}`;
}

export function getTimeZoneOffsetLabel(timeZone, date = new Date()) {
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone, timeZoneName: 'longOffset'
        }).formatToParts(date);
        const raw = parts.find((part) => part.type === 'timeZoneName')?.value || '';
        if (raw) return normaliseOffsetLabel(raw);
    } catch {
        // Older engines may not support longOffset; try shortOffset below.
    }
    try {
        const parts = new Intl.DateTimeFormat('en-US', {
            timeZone, timeZoneName: 'shortOffset'
        }).formatToParts(date);
        const raw = parts.find((part) => part.type === 'timeZoneName')?.value || '';
        if (raw) return normaliseOffsetLabel(raw);
    } catch {
        // fall through
    }
    return '';
}

export function getTimeZoneLabel(timeZone, date = new Date()) {
    const abbreviation = getTimeZoneAbbreviation(timeZone, date);
    const offset = getTimeZoneOffsetLabel(timeZone, date);
    const details = [abbreviation, offset].filter(Boolean);
    return details.length > 0 ? `${timeZone} (${details.join(', ')})` : timeZone;
}

export function formatDateWithDayOfWeek(dateStr) {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return new Intl.DateTimeFormat('en-GB', {
        weekday: 'long',
        day: '2-digit',
        month: 'long',
        year: 'numeric'
    }).format(date);
}

// "1–15 December 2026" when both dates are in one month, otherwise a longer
// range. Both dates are inclusive.
export function formatDateRange(fromDate, toDate) {
    if (!isValidDateString(fromDate) || !isValidDateString(toDate)) {
        return `${fromDate} – ${toDate}`;
    }
    const [fromYear, fromMonth, fromDay] = fromDate.split('-').map(Number);
    const [toYear, toMonth, toDay] = toDate.split('-').map(Number);
    if (fromYear === toYear && fromMonth === toMonth) {
        if (fromDay === toDay) return `${fromDay} ${MONTH_NAMES[fromMonth - 1]} ${fromYear}`;
        return `${fromDay}–${toDay} ${MONTH_NAMES[fromMonth - 1]} ${fromYear}`;
    }
    return `${fromDay} ${MONTH_NAMES[fromMonth - 1]} ${fromYear} – ` +
        `${toDay} ${MONTH_NAMES[toMonth - 1]} ${toYear}`;
}

export function formatDateTime(date) {
    return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZoneName: 'short'
    }).format(date);
}

export function formatZonedDateTime(date, timeZone = getEffectiveTimeZone()) {
    const value = date instanceof Date ? date : new Date(date);
    try {
        return new Intl.DateTimeFormat('en-US', {
            timeZone,
            year: 'numeric',
            month: 'long',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            timeZoneName: 'short'
        }).format(value);
    } catch {
        return formatDateTime(value);
    }
}

// Inclusive dates for one half of a month: 1st–15th or 16th–last day.
export function getHalfMonthRange(year, month, half) {
    const mm = String(month).padStart(2, '0');
    if (half === 1) {
        return { from: `${year}-${mm}-01`, to: `${year}-${mm}-15` };
    }
    const lastDay = new Date(year, month, 0).getDate();
    return { from: `${year}-${mm}-16`, to: `${year}-${mm}-${String(lastDay).padStart(2, '0')}` };
}

// The half-month period containing `date`, in the visitor's local time.
export function getHalfMonthPeriod(date) {
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const half = date.getDate() <= 15 ? 1 : 2;
    return { year, month, half, ...getHalfMonthRange(year, month, half) };
}

// The half-month period a "View as of" date belongs to, with the query
// limited to the period start through that date (inclusive).
export function getAsOfPeriod(asOfDate) {
    if (!isValidDateString(asOfDate)) return null;
    const period = getHalfMonthPeriod(parseDateLocal(asOfDate));
    return {
        asOf: asOfDate,
        periodFrom: period.from,
        periodEnd: period.to,
        half: period.half,
        year: period.year,
        month: period.month
    };
}

// Number of calendar days from fromDate through toDate, inclusive.
export function daysInclusive(fromDate, toDate) {
    const from = parseDateLocal(fromDate);
    const to = parseDateLocal(toDate);
    if (!from || !to) return 0;
    const utcFrom = Date.UTC(from.getFullYear(), from.getMonth(), from.getDate());
    const utcTo = Date.UTC(to.getFullYear(), to.getMonth(), to.getDate());
    return Math.round((utcTo - utcFrom) / DAY_MS) + 1;
}

// ── Event classification and summarising ────────────────────────────────────

// Classify event types
export function classifyEvent(e) {
    switch (e.type) {
        case 'PushEvent': return 'commit';
        case 'IssuesEvent': return 'issue';
        case 'IssueCommentEvent': return 'issue comment';
        case 'PullRequestEvent': return 'pull request';
        case 'PullRequestReviewEvent': return 'pr review';
        case 'PullRequestReviewCommentEvent': return 'pr review comment';
        case 'CommitCommentEvent': return 'commit comment';
        case 'DiscussionEvent': return 'discussion';
        case 'DiscussionCommentEvent': return 'discussion comment';
        case 'GollumEvent': return 'wiki';
        case 'CreateEvent': return 'create';
        case 'DeleteEvent': return 'delete';
        case 'ReleaseEvent': return 'release';
        default: return e.type.replace(/Event$/, '').toLowerCase();
    }
}

// Process events for display. The optional timeZone keeps the grouping and
// the displayed time zone identical (the caller passes getEffectiveTimeZone()).
export function processEventsForDisplay(events, username, days, timeZone = getEffectiveTimeZone()) {
    const repoStats = new Map();
    const typeStats = new Map();
    const dailyMap = new Map();

    for (const e of events) {
        const type = classifyEvent(e);
        const repo = e.repo?.name || 'unknown';
        const eventDate = new Date(e.created_at);
        const date = formatDateInTimeZone(eventDate, timeZone);

        repoStats.set(repo, (repoStats.get(repo) || 0) + 1);
        typeStats.set(type, (typeStats.get(type) || 0) + 1);

        if (!dailyMap.has(date)) {
            dailyMap.set(date, { date, total: 0, byType: {}, byRepo: {} });
        }
        const dayEntry = dailyMap.get(date);
        dayEntry.total++;
        dayEntry.byType[type] = (dayEntry.byType[type] || 0) + 1;
        dayEntry.byRepo[repo] = (dayEntry.byRepo[repo] || 0) + 1;
    }

    const topRepos = Array.from(repoStats.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([repo, count]) => ({ repo, count }));

    const topTypes = Array.from(typeStats.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([type, count]) => ({ type, count }));

    // Sort daily activity newest-first
    const dailyActivity = Array.from(dailyMap.values())
        .sort((a, b) => b.date.localeCompare(a.date));

    return {
        user: username,
        dailyActivity,
        summary: {
            totalEvents: events.length,
            totalDaysWithActivity: dailyMap.size,
            averagePerDay: (events.length / days).toFixed(1),
            topRepositories: topRepos,
            activityByType: topTypes
        }
    };
}

// ── "View as of" partitioning and view model ────────────────────────────────

// Split the fetched events into the selected day and the half-month period
// that starts on the 1st or the 16th and ends on the selected date.
export function partitionEventsForAsOf(events, asOfDate, timeZone = getEffectiveTimeZone()) {
    const period = getAsOfPeriod(asOfDate);
    const dayEvents = [];
    const periodEvents = [];
    if (!period) return { dayEvents, periodEvents };

    for (const event of events || []) {
        const created = event?.created_at;
        if (!created) continue;
        const date = new Date(created);
        if (Number.isNaN(date.getTime())) continue;
        const dateStr = formatDateInTimeZone(date, timeZone);
        if (dateStr < period.periodFrom || dateStr > asOfDate) continue;
        periodEvents.push(event);
        if (dateStr === asOfDate) dayEvents.push(event);
    }

    return { dayEvents, periodEvents };
}

// Build both labelled views from ONE fetched event list. Events after the
// selected date are excluded even if the feed contains them. When the
// selected date is today, the day is partial: only events up to the fetch
// time are included.
export function buildAsOfViews(events, options = {}) {
    const {
        asOf,
        username = '',
        timeZone = getEffectiveTimeZone(),
        fetchedAt = new Date(),
        truncated = false,
        today = formatDateInTimeZone(new Date(), timeZone),
        oldestEventDate = null
    } = options;

    const period = getAsOfPeriod(asOf);
    if (!period) return null;

    const fetchedDate = fetchedAt instanceof Date ? fetchedAt : new Date(fetchedAt);
    const isToday = asOf === today;
    const isFuture = asOf > today;

    let candidates = Array.isArray(events) ? events : [];
    if (isToday) {
        const cutoff = fetchedDate.getTime();
        candidates = candidates.filter((event) => {
            const time = new Date(event?.created_at).getTime();
            return !Number.isNaN(time) && time <= cutoff;
        });
    }

    const { dayEvents, periodEvents } = partitionEventsForAsOf(candidates, asOf, timeZone);
    const dayCount = daysInclusive(period.periodFrom, asOf);

    const day = {
        ...processEventsForDisplay(dayEvents, username, 1, timeZone),
        events: dayEvents
    };
    const periodView = {
        ...processEventsForDisplay(periodEvents, username, dayCount, timeZone),
        events: periodEvents
    };

    return {
        ...period,
        username,
        timeZone,
        fetchedAt: fetchedDate,
        oldestEventDate: oldestEventDate || null,
        isToday,
        isFuture,
        truncated: Boolean(truncated),
        dayCount,
        day,
        period: periodView
    };
}

// 'active' means there are events to show. 'unavailable' means the feed was
// truncated, so a zero count is not evidence of zero activity. 'future' is a
// date that has not happened yet. 'empty' is a complete response with no
// matching events.
export function getViewAvailability(view, part = 'period') {
    if (view.isFuture) return 'future';
    const summary = part === 'day' ? view.day.summary : view.period.summary;
    if (summary.totalEvents > 0) return 'active';
    return view.truncated ? 'unavailable' : 'empty';
}

// ── HTML for the two views ──────────────────────────────────────────────────

export function escapeHtml(text) {
    return String(text).replace(/[&<>"']/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function dateAtNoonUtc(dateStr) {
    const [year, month, day] = dateStr.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
}

export function buildAsOfContextHtml(view) {
    const dayLabel = formatDateWithDayOfWeek(view.asOf);
    const fullPeriodLabel = formatDateRange(view.periodFrom, view.periodEnd);
    const throughLabel = formatDateRange(view.periodFrom, view.asOf);
    const zoneDate = dateAtNoonUtc(view.asOf);
    const zoneLabel = getTimeZoneLabel(view.timeZone, zoneDate);
    const zoneAbbreviation = getTimeZoneAbbreviation(view.timeZone, zoneDate) || view.timeZone;
    const fetchedLabel = formatZonedDateTime(view.fetchedAt, view.timeZone);

    let cutoff;
    if (view.isFuture) {
        cutoff = 'The selected day is in the future, so no activity has been included.';
    } else if (view.isToday) {
        cutoff = 'Today is a partial day: this view includes activity up to the data fetch time below, not through the end of the day.';
    } else {
        cutoff = `End of ${dayLabel} at 11:59:59 PM ${zoneAbbreviation}. Activity after this cutoff is excluded.`;
    }

    const badges = `${view.isToday ? ' <span class="view-badge">Today — partial day</span>' : ''}` +
        `${view.isFuture ? ' <span class="view-badge">Future date</span>' : ''}`;

    const oldest = view.oldestEventDate
        ? ` The oldest event returned is from ${escapeHtml(view.oldestEventDate)}.`
        : '';
    const warning = view.truncated
        ? `
      <div class="limit-warning" role="note">
        <strong>Incomplete history:</strong> GitHub's public events API returns only its most recent public events (about 300).${oldest}
        Activity older than that is unavailable, so the counts below are lower bounds and an empty result is not proof of zero activity.
        Try a more recent date.
      </div>`
        : '';

    return `
    <div class="as-of-context">
      <p><strong>View as of:</strong> <time datetime="${escapeHtml(view.asOf)}">${escapeHtml(dayLabel)}</time>${badges}</p>
      <p><strong>Pay period:</strong> ${escapeHtml(fullPeriodLabel)} (half-month). This view covers ${escapeHtml(throughLabel)}.</p>
      <p><strong>Effective time zone:</strong> ${escapeHtml(zoneLabel)}</p>
      <p><strong>Day cutoff:</strong> ${escapeHtml(cutoff)}</p>
      <p><strong>Data fetched:</strong> <time datetime="${escapeHtml(view.fetchedAt.toISOString())}">${escapeHtml(fetchedLabel)}</time></p>
      ${warning}
    </div>`;
}

export function buildAsOfDaySectionHtml(view) {
    const state = getViewAvailability(view, 'day');
    const dayLabel = formatDateWithDayOfWeek(view.asOf);
    const partial = view.isToday ? ' · <strong>today, partial day</strong>' : '';

    let body;
    if (state === 'future') {
        body = '<p class="no-data">This date is in the future. There is no activity to show yet.</p>';
    } else if (state === 'unavailable') {
        body = `
        <p class="incomplete-note"><strong>Activity for this day is unavailable from this feed.</strong>
        GitHub returned only the most recent public events, so this does not tell us whether there was activity.</p>`;
    } else if (state === 'empty') {
        body = '<p class="no-data">No public activity was returned for this day.</p>';
    } else {
        body = `
        <div id="selected-day-summary" class="stats-grid view-stats"></div>
        <div class="view-charts">
          <div class="chart-section">
            <h5>Activity by Type</h5>
            <div id="selected-day-type-chart" class="chart"></div>
          </div>
          <div class="chart-section">
            <h5>Top Repositories</h5>
            <div id="selected-day-repo-chart" class="chart"></div>
          </div>
        </div>`;
    }

    return `
    <section class="activity-view" aria-labelledby="selected-day-heading">
      <h4 id="selected-day-heading">Activity on selected day</h4>
      <p class="view-subtitle">${escapeHtml(dayLabel)}${partial} · ${escapeHtml(view.timeZone)}</p>
      ${body}
    </section>`;
}

export function buildAsOfPeriodSectionHtml(view) {
    const state = getViewAvailability(view, 'period');
    const periodLabel = formatDateRange(view.periodFrom, view.asOf);
    const dayWord = view.dayCount === 1 ? 'day' : 'days';
    const partial = view.isToday ? ' · <strong>today, partial day</strong>' : '';

    let body;
    if (state === 'future') {
        body = '<p class="no-data">This date is in the future. There is no activity to show yet.</p>';
    } else if (state === 'unavailable') {
        body = `
        <p class="incomplete-note"><strong>Pay-period activity is unavailable from this feed.</strong>
        GitHub returned only the most recent public events, so this does not tell us whether there was activity.</p>`;
    } else if (state === 'empty') {
        body = '<p class="no-data">No public activity was returned in this period through the selected day.</p>';
    } else {
        body = `
        <div id="pay-period-summary" class="stats-grid view-stats"></div>
        <div class="view-charts">
          <div class="chart-section">
            <h5>Activity by Type</h5>
            <div id="pay-period-type-chart" class="chart"></div>
          </div>
          <div class="chart-section">
            <h5>Top Repositories</h5>
            <div id="pay-period-repo-chart" class="chart"></div>
          </div>
        </div>
        <div class="daily-activity">
          <h5>Daily Activity</h5>
          <div id="pay-period-daily-timeline"></div>
        </div>
        <div id="pay-period-open-contributions" class="open-contributions hidden"></div>`;
    }

    return `
    <section class="activity-view" aria-labelledby="pay-period-heading">
      <h4 id="pay-period-heading">Pay-period activity through selected day</h4>
      <p class="view-subtitle">${escapeHtml(periodLabel)} · ${view.dayCount} ${dayWord} · ${escapeHtml(view.timeZone)}${partial}</p>
      ${body}
    </section>`;
}

export function buildAsOfResultHtml(view) {
    return `${buildAsOfContextHtml(view)}
${buildAsOfDaySectionHtml(view)}
${buildAsOfPeriodSectionHtml(view)}`;
}

// Plain date-range HTML for the existing From/To links and preset queries.
export function buildDetailsHtml(startDate, endDate, daysDiff, totalFetched, pagesUsed, matchedCount, isPartial, atLimit = false, context = {}) {
    const partialNote = isPartial ? ' <em>(loading more…)</em>' : '';
    const contextLines = [
        context.timeZone
            ? `<p><strong>Time zone:</strong> ${escapeHtml(context.timeZone)}</p>`
            : '',
        context.fetchedAt
            ? `<p><strong>Data fetched:</strong> ${escapeHtml(formatZonedDateTime(context.fetchedAt, context.timeZone))}</p>`
            : ''
    ].join('\n            ');
    const limitBanner = atLimit ? `
        <div class="limit-warning">
            <strong>⚠️ GitHub API limit reached:</strong> The GitHub public events API only returns your ~300 most recent public events.
            Results shown are <strong>incomplete</strong> — earlier activity within the requested date range could not be retrieved, not because nothing happened, but because older events are no longer available via this API.
            To see earlier activity, try a shorter or more recent date range.
        </div>` : '';
    return `
        <div class="date-range-info">
            <p><strong>Date Range:</strong> ${startDate.toLocaleDateString()} to ${endDate.toLocaleDateString()} (${daysDiff} days)</p>
            <p class="debug-info">Fetched ${totalFetched} event(s) across ${pagesUsed} page(s); ${matchedCount} matched the date range.${partialNote}</p>
            ${contextLines}
            ${limitBanner}
        </div>
        <div class="chart-section">
            <h4>Activity by Type</h4>
            <div id="query-type-chart" class="chart"></div>
        </div>
        <div class="chart-section">
            <h4>Top Repositories</h4>
            <div id="query-repo-chart" class="chart"></div>
        </div>
        <div class="daily-activity">
            <h4>Daily Activity</h4>
            <div id="query-daily-timeline"></div>
        </div>
        <div id="query-open-contributions" class="open-contributions hidden"></div>
    `;
}

// Only allow http/https URLs to prevent javascript: protocol injection
export function safeUrl(url) {
    try {
        const u = new URL(url);
        return (u.protocol === 'http:' || u.protocol === 'https:') ? url : '#';
    } catch {
        return '#';
    }
}

// ── Saved query storage (DOM-free; tests can pass a fake storage) ────────────

function resolveStorage(storage) {
    if (storage) return storage;
    try {
        return globalThis.localStorage || null;
    } catch {
        return null;
    }
}

export function isValidStoredDate(value) {
    return isValidDateString(value);
}

// Only use the small, known shape we write ourselves. `asOf` is optional so
// saved queries written before the as-of view existed still load.
export function isValidLastQuery(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    if (typeof value.username !== 'string' || !value.username.trim()) return false;
    if (typeof value.from !== 'string' || (value.from !== '' && !isValidStoredDate(value.from))) return false;
    if (typeof value.to !== 'string' || (value.to !== '' && !isValidStoredDate(value.to))) return false;
    if (value.asOf !== undefined) {
        if (typeof value.asOf !== 'string') return false;
        if (value.asOf !== '' && !isValidStoredDate(value.asOf)) return false;
    }
    if (value.from && value.to && value.from > value.to) return false;
    return true;
}

export function readLastQuery(storage = null) {
    try {
        const store = resolveStorage(storage);
        if (!store) return null;
        const raw = store.getItem(LAST_QUERY_STORAGE_KEY);
        if (!raw) return null;
        const saved = JSON.parse(raw);
        return isValidLastQuery(saved) ? { ...saved, username: saved.username.trim() } : null;
    } catch {
        return null;
    }
}

export function saveLastQuery(username, fromDate, toDate, asOf = '', storage = null) {
    try {
        const store = resolveStorage(storage);
        if (!store) return false;
        const record = {
            username: username.trim(),
            from: fromDate || '',
            to: toDate || ''
        };
        if (asOf) record.asOf = asOf;
        store.setItem(LAST_QUERY_STORAGE_KEY, JSON.stringify(record));
        return true;
    } catch {
        return false;
    }
}

export function clearLastQuery(storage = null) {
    try {
        const store = resolveStorage(storage);
        if (!store) return false;
        store.removeItem(LAST_QUERY_STORAGE_KEY);
        return true;
    } catch {
        return false;
    }
}
