/**
 * Temporal inference helpers used by inferDataTypes.
 *
 * TODO: Support month names from other languages.
 */

// Framework dependencies.
import type { TemporalInferenceResult } from '@/dataTypes/inference/inferenceResult';
import type { ColumnReadingConfig, DateOrderId } from '@dpuse/dpuse-shared';

const FIRST_NON_ASCII_CHARACTER = '\u{80}';

// The characters a date or time can start with. Every format starts with a number or a month name, and 'Number' reads a
// number with a leading '+'. A time with an AM or PM is split on ':', 'T' and 'Z', so it can start with any of them.
const TEMPORAL_FIRST_CHARACTER_REGEX = /^[\d+:adfjmnostz]/i;

// Day and month order constants. Only these formats can read one value two ways, and a list holds both orders of each.
const DAY_FIRST_FORMAT_REGEX = /^dd([/-])MM\1/;
const MONTH_FIRST_FORMAT_REGEX = /^MM([/-])dd\1/;

// Date/time constants.
const DATE_TIME_FORMATS = [
    'yyyy-MM-ddTHH:mm:ss.SSSZ',
    'yyyy-MM-ddTHH:mm:ssZ',
    'yyyy/MM/dd HH:mm:ss.SSS z',
    'yyyy-MM-dd HH:mm:ss.SSS z',
    'MM/dd/yyyy HH:mm:ss.SSS z',
    'dd/MM/yyyy HH:mm:ss.SSS z',
    'yyyy/MM/dd HH:mm:ss z',
    'yyyy-MM-dd HH:mm:ss z',
    'MM/dd/yyyy HH:mm:ss z',
    'dd/MM/yyyy HH:mm:ss z',
    'yyyy/MM/dd HH:mm:ss.SSS',
    'yyyy-MM-dd HH:mm:ss.SSS',
    'MM/dd/yyyy HH:mm:ss.SSS',
    'dd/MM/yyyy HH:mm:ss.SSS',
    'dd MMM yyyy HH:mm:ss.SSS z',
    'MMM dd yyyy HH:mm:ss.SSS z',
    'dd MMM yyyy HH:mm:ss.SSS',
    'MMM dd yyyy HH:mm:ss.SSS',
    'yyyy/MM/dd HH:mm:ss',
    'yyyy-MM-dd HH:mm:ss',
    'MM/dd/yyyy HH:mm:ss',
    'dd/MM/yyyy HH:mm:ss',
    'dd MMM yyyy HH:mm:ss',
    'MMM dd yyyy HH:mm:ss',
    'dd-MMM-yyyy HH:mm:ss',
    'MMM-dd-yyyy HH:mm:ss',
    'yyyy/MM/dd HH:mm',
    'yyyy-MM-dd HH:mm',
    'MM/dd/yyyy HH:mm',
    'dd/MM/yyyy HH:mm',
    'dd MMM yyyy HH:mm',
    'MMM dd yyyy HH:mm'
];
const DATE_TIME_DELIMITER_CAPTURE_REGEX = /([\s/\-:.TZ]+)/;
const DATE_TIME_DELIMITER_ONLY_REGEX = /^[\s/\-:.T]+$/;
const NUMERIC_TIME_ZONE_REGEX = /^[+-]\d{2}(?::?\d{2})?$/;
const NUMERIC_TIME_ZONE_LENGTHS = [6, 5, 3]; // '+05:30', '+0530' and '+05'.
const DATE_TIME_FORMAT_CONFIGS = constructFormatConfigs(DATE_TIME_FORMATS, DATE_TIME_DELIMITER_CAPTURE_REGEX, DATE_TIME_DELIMITER_ONLY_REGEX);
const DAY_FIRST_DATE_TIME_FORMAT_CONFIGS = constructFormatConfigs(
    DATE_TIME_FORMATS.map((format) => swapDayAndMonth(format)),
    DATE_TIME_DELIMITER_CAPTURE_REGEX,
    DATE_TIME_DELIMITER_ONLY_REGEX
); // The first format that fits wins, so this order reads an ambiguous value day first.

// Date constants.
const DATE_DELIMITER_CAPTURE_REGEX = /([\s/\-.]+)/;
const DATE_DELIMITER_ONLY_REGEX = /^[\s/\-.]+$/;
const DATE_FORMATS = ['yyyy/MM/dd', 'yyyy-MM-dd', 'MM/dd/yyyy', 'dd/MM/yyyy', 'MM-dd-yyyy', 'dd-MM-yyyy', 'dd MMM yyyy', 'MMM dd yyyy', 'dd-MMM-yyyy', 'MMM-dd-yyyy'];
const DATE_FORMAT_CONFIGS = constructFormatConfigs(DATE_FORMATS, DATE_DELIMITER_CAPTURE_REGEX, DATE_DELIMITER_ONLY_REGEX);
const DAY_FIRST_DATE_FORMAT_CONFIGS = constructFormatConfigs(
    DATE_FORMATS.map((format) => swapDayAndMonth(format)),
    DATE_DELIMITER_CAPTURE_REGEX,
    DATE_DELIMITER_ONLY_REGEX
);

// Compact constants. Written with no separators, any whole number of the right length could pass, so the year must
// fall in this range.
const COMPACT_DATE_FORMAT = 'yyyyMMdd';
const COMPACT_MAX_YEAR = 2099;
const COMPACT_MIN_YEAR = 1900;

// Time constants.
const TIME_FORMATS = [
    'HH:mm:ss.SSSZ',
    'HH:mm:ssZ',
    'HH:mm:ss.SSS z',
    'HH:mm:ss z',
    'hh:mm:ss.SSS a',
    // 'hh:mm:ss.SSS A',
    'HH:mm:ss.SSS',
    'hh:mm:ss a',
    // 'hh:mm:ss A',
    'HH:mm:ss',
    'hh:mm a',
    // 'hh:mm A',
    'HH:mm'
];
const TIME_FORMAT_CONFIGS = TIME_FORMATS.map((format) => {
    const isTrailingZuluExpected = format.trimEnd().endsWith('Z');
    const formatParts = format
        .trim()
        .split(/[\s:.TZ]+/)
        .filter(Boolean);
    return { format, formatParts: isTrailingZuluExpected ? [...formatParts, 'Z'] : formatParts, isTrailingZuluExpected };
}); // Split once, not for every value.

/**
 * Attempts to infer date/time value from a string.
 */
function inferTemporalValue(trimmedValue: string, columnConfig: ColumnReadingConfig | undefined): TemporalInferenceResult | null {
    // Every format has a numeric part, so a value with no digit, such as most text, is not tried against them. Nor is a
    // value no date or time can start with, such as a web address or an email address.
    if (!TEMPORAL_FIRST_CHARACTER_REGEX.test(trimmedValue) || !/\d/.test(trimmedValue)) return null;
    const dateTimeResult = inferDateTimeValue(trimmedValue, columnConfig);
    if (dateTimeResult !== null) return dateTimeResult;

    const dateResult = inferDateValue(trimmedValue, columnConfig);
    return dateResult ?? inferTimeValue(trimmedValue, columnConfig);
}

/**
 * Reads an ambiguous date as day first, for a column that has not settled its date order yet.
 */
function readDayFirstTemporalValue(trimmedValue: string): TemporalInferenceResult | null {
    return tryParseDateTime(trimmedValue, 'dayFirst') ?? tryParseDate(trimmedValue, 'dayFirst');
}

// A format split into its parts and the delimiters between them, each flagged as a delimiter or not.
interface FormatConfig {
    delimiterFlags: boolean[];
    format: string;
    segments: string[];
}

// Result of applying a single format token to its matching input part.
type FormatPartOutcome = 'invalid' | 'matched' | 'unmatched';
interface FormatPartResult {
    outcome: FormatPartOutcome;
    timezoneOffset?: number;
}

//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//#region: Date/Time...
//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Every date and time format holds a ':' except the compact ones, so a value without one is only tried against those.
function inferDateTimeValue(stringValue: string, columnConfig: ColumnReadingConfig | undefined): TemporalInferenceResult | null {
    if (stringValue.length < 8) return null;
    return stringValue.includes(':') ? tryParseDateTime(stringValue, columnConfig?.dateOrderId) : tryParseCompactDateTime(stringValue);
}

// The value is split once and compared with each format's segments, because splitting it again for every format made
// the audit of a large file take minutes. Which of its segments are delimiters is also found once, when a format first
// has as many segments.
function tryParseDateTime(stringValue: string, dateOrderId: DateOrderId | undefined): TemporalInferenceResult | null {
    const inputSegments = splitDateTimeSegments(stringValue);
    const formatConfigs = dateOrderId === 'dayFirst' ? DAY_FIRST_DATE_TIME_FORMAT_CONFIGS : DATE_TIME_FORMAT_CONFIGS;
    let inputDelimiterFlags: boolean[] | undefined;
    for (const formatConfig of formatConfigs) {
        if (formatConfig.segments.length !== inputSegments.length) continue;
        inputDelimiterFlags ??= inputSegments.map((segment) => DATE_TIME_DELIMITER_ONLY_REGEX.test(segment));
        const inferResult = parseWithDateTimeFormat(stringValue, formatConfig, inputSegments, inputDelimiterFlags);
        if (inferResult !== null) return inferResult;
    }
    return null;
}

// A numeric time zone, such as '+05:30', holds a ':' and can start with a '-', which are both delimiters. It is taken
// off the end before the value is split, so it stays one segment. The text before it is not trimmed, because a space
// before the time zone is a delimiter the format must have too.
function splitDateTimeSegments(stringValue: string): string[] {
    const trimmedValue = stringValue.trim();
    const timeZone = findNumericTimeZone(trimmedValue);
    if (timeZone === undefined) return normalizeTimezoneNameSegments(splitSegments(trimmedValue, DATE_TIME_DELIMITER_CAPTURE_REGEX));
    const segments = trimmedValue
        .slice(0, -timeZone.length)
        .split(DATE_TIME_DELIMITER_CAPTURE_REGEX)
        .filter((segment) => segment.length > 0);
    return [...segments, timeZone];
}

// Only the characters where a sign can be are looked at first, because most values have no time zone and the audit
// reads every one.
function findNumericTimeZone(trimmedValue: string): string | undefined {
    for (const length of NUMERIC_TIME_ZONE_LENGTHS) {
        const sign = trimmedValue.charAt(trimmedValue.length - length);
        if (sign !== '+' && sign !== '-') continue;
        const timeZone = trimmedValue.slice(-length);
        if (NUMERIC_TIME_ZONE_REGEX.test(timeZone)) return timeZone;
    }
    return undefined;
}

function parseWithDateTimeFormat(stringValue: string, formatConfig: FormatConfig, inputSegments: string[], inputDelimiterFlags: boolean[]): TemporalInferenceResult | null {
    const { delimiterFlags: formatDelimiterFlags, format, segments: formatSegments } = formatConfig;
    const inputParts: string[] = [];
    const formatParts: string[] = [];

    for (const [index, formatSegment] of formatSegments.entries()) {
        const inputSegment = inputSegments[index];
        if (inputSegment == null) return null;

        const isFormatDelimiter = formatDelimiterFlags[index];
        const isInputDelimiter = inputDelimiterFlags[index];
        if (isFormatDelimiter !== isInputDelimiter) return null;

        if (isFormatDelimiter) {
            if (formatSegment !== inputSegment) return null;
        } else {
            formatParts.push(formatSegment);
            inputParts.push(inputSegment);
        }
    }

    const dateValues: { year?: number; month?: number; day?: number; hour?: number; minute?: number; second?: number; millisecond?: number } = {};
    let timezoneOffset: number | null = null;
    let partIndex = 0;

    for (const formatPart of formatParts) {
        const part = inputParts[partIndex];
        if (part == null) return null;

        const result = applyDateTimeFormatPart(formatPart, part, dateValues);
        if (result.outcome === 'invalid') return null;
        if (result.outcome !== 'matched') {
            continue;
        }

        partIndex++;
        if (result.timezoneOffset !== undefined) timezoneOffset = result.timezoneOffset;
    }

    if (dateValues.year === undefined || dateValues.month === undefined || dateValues.day === undefined) return null;

    // A value with no time zone is taken as UTC, so the same text is the same value whichever browser reads it.
    const baseUtcMillis = Date.UTC(
        dateValues.year,
        dateValues.month,
        dateValues.day,
        dateValues.hour ?? 0,
        dateValues.minute ?? 0,
        dateValues.second ?? 0,
        dateValues.millisecond ?? 0
    );
    const validationDate = new Date(baseUtcMillis);
    if (validationDate.getUTCFullYear() !== dateValues.year || validationDate.getUTCMonth() !== dateValues.month || validationDate.getUTCDate() !== dateValues.day) return null;

    const date = new Date(baseUtcMillis - (timezoneOffset ?? 0) * 60_000);
    const dateTimeResult: TemporalInferenceResult = {
        dataTypeId: 'temporal',
        format,
        inputValue: stringValue,

        inferredValue: date,
        dataSubtypeId: 'dateTime'
    };
    return dateTimeResult;
}

function applyDateTimeFormatPart(
    formatPart: string,
    part: string,
    dateValues: { year?: number; month?: number; day?: number; hour?: number; minute?: number; second?: number; millisecond?: number }
): FormatPartResult {
    switch (formatPart) {
        case 'yyyy': {
            const year = Math.trunc(Number(part));
            if (Number.isNaN(year) || part.length !== 4) return { outcome: 'invalid' };
            dateValues.year = year;
            return { outcome: 'matched' };
        }
        case 'MM': {
            const month = Math.trunc(Number(part));
            if (Number.isNaN(month) || month < 1 || month > 12) return { outcome: 'invalid' };
            dateValues.month = month - 1;
            return { outcome: 'matched' };
        }
        case 'MMM': {
            const month = parseMonthName(part);
            if (month === null) return { outcome: 'invalid' };
            dateValues.month = month;
            return { outcome: 'matched' };
        }
        case 'dd': {
            const day = Math.trunc(Number(part));
            if (Number.isNaN(day) || day < 1 || day > 31) return { outcome: 'invalid' };
            dateValues.day = day;
            return { outcome: 'matched' };
        }
        case 'HH': {
            const hour = Math.trunc(Number(part));
            if (Number.isNaN(hour) || hour < 0 || hour > 23) return { outcome: 'invalid' };
            dateValues.hour = hour;
            return { outcome: 'matched' };
        }
        case 'mm': {
            const minute = Math.trunc(Number(part));
            if (Number.isNaN(minute) || minute < 0 || minute > 59) return { outcome: 'invalid' };
            dateValues.minute = minute;
            return { outcome: 'matched' };
        }
        case 'ss': {
            const second = Math.trunc(Number(part));
            if (Number.isNaN(second) || second < 0 || second > 59) return { outcome: 'invalid' };
            dateValues.second = second;
            return { outcome: 'matched' };
        }
        case 'SSS': {
            const ms = readMilliseconds(part);
            if (ms === null) return { outcome: 'invalid' };
            dateValues.millisecond = ms;
            return { outcome: 'matched' };
        }
        case 'z':
        case 'Z': {
            const timezoneOffset = parseTimezoneOffset(part);
            return timezoneOffset === null ? { outcome: 'invalid' } : { outcome: 'matched', timezoneOffset };
        }
        default:
            return { outcome: 'unmatched' };
    }
}

//#endregion ───────────────────────────────────────────────────────────────────────────────────────────────────────────

//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//#region: Date...
//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

function inferDateValue(stringValue: string, columnConfig: ColumnReadingConfig | undefined): TemporalInferenceResult | null {
    return stringValue.length < 8 ? null : (tryParseCompactDate(stringValue) ?? tryParseDate(stringValue, columnConfig?.dateOrderId));
}

// The value is split once and compared with each format's segments, as for a date and time.
function tryParseDate(stringValue: string, dateOrderId: DateOrderId | undefined): TemporalInferenceResult | null {
    const inputSegments = splitSegments(stringValue, DATE_DELIMITER_CAPTURE_REGEX);
    const formatConfigs = dateOrderId === 'dayFirst' ? DAY_FIRST_DATE_FORMAT_CONFIGS : DATE_FORMAT_CONFIGS;
    let inputDelimiterFlags: boolean[] | undefined;
    for (const formatConfig of formatConfigs) {
        if (formatConfig.segments.length !== inputSegments.length) continue;
        inputDelimiterFlags ??= inputSegments.map((segment) => DATE_DELIMITER_ONLY_REGEX.test(segment));
        const inferResult = parseWithDateFormat(stringValue, formatConfig, inputSegments, inputDelimiterFlags);
        if (inferResult !== null) return inferResult;
    }
    return null;
}

function parseWithDateFormat(stringValue: string, formatConfig: FormatConfig, inputSegments: string[], inputDelimiterFlags: boolean[]): TemporalInferenceResult | null {
    const { delimiterFlags: formatDelimiterFlags, format, segments: formatSegments } = formatConfig;
    const inputParts: string[] = [];
    const formatParts: string[] = [];

    for (const [index, formatSegment] of formatSegments.entries()) {
        const inputSegment = inputSegments[index];
        if (inputSegment == null) return null;

        const isFormatDelimiter = formatDelimiterFlags[index];
        const isInputDelimiter = inputDelimiterFlags[index];
        if (isFormatDelimiter !== isInputDelimiter) return null;

        if (isFormatDelimiter) {
            if (formatSegment !== inputSegment) return null;
        } else {
            formatParts.push(formatSegment);
            inputParts.push(inputSegment);
        }
    }

    const dateValues: { year?: number; month?: number; day?: number } = {};
    let partIndex = 0;

    for (const formatPart of formatParts) {
        const part = inputParts[partIndex];
        if (part == null) return null;

        const outcome = applyDateFormatPart(formatPart, part, dateValues);
        if (outcome === 'invalid') return null;
        if (outcome === 'matched') partIndex++;
    }

    if (dateValues.year === undefined || dateValues.month === undefined || dateValues.day === undefined) return null;

    const date = new Date(Date.UTC(dateValues.year, dateValues.month, dateValues.day)); // In UTC, so the same text is the same value whichever browser reads it.
    if (date.getUTCFullYear() !== dateValues.year || date.getUTCMonth() !== dateValues.month || date.getUTCDate() !== dateValues.day) return null;

    const dateResult: TemporalInferenceResult = {
        dataTypeId: 'temporal',
        format,
        inputValue: stringValue,

        inferredValue: date,
        dataSubtypeId: 'date'
    };
    return dateResult;
}

function applyDateFormatPart(formatPart: string, part: string, dateValues: { year?: number; month?: number; day?: number }): FormatPartOutcome {
    switch (formatPart) {
        case 'yyyy': {
            const year = Math.trunc(Number(part));
            if (Number.isNaN(year) || part.length !== 4) return 'invalid';
            dateValues.year = year;
            return 'matched';
        }
        case 'MM': {
            const month = Math.trunc(Number(part));
            if (Number.isNaN(month) || month < 1 || month > 12) return 'invalid';
            dateValues.month = month - 1;
            return 'matched';
        }
        case 'MMM': {
            const month = parseMonthName(part);
            if (month === null) return 'invalid';
            dateValues.month = month;
            return 'matched';
        }
        case 'dd': {
            const day = Math.trunc(Number(part));
            if (Number.isNaN(day) || day < 1 || day > 31) return 'invalid';
            dateValues.day = day;
            return 'matched';
        }
        default:
            return 'unmatched';
    }
}

//#endregion ───────────────────────────────────────────────────────────────────────────────────────────────────────────

//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//#region: Compact...
//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Reads a whole number written as a compact date or date-time, such as '20260101'. Its column decides whether it is
 * one, because a column of identifiers or amounts can hold a few numbers that happen to be valid dates.
 */
function readCompactTemporalValue(trimmedValue: string): TemporalInferenceResult | null {
    return tryParseCompactDate(trimmedValue) ?? tryParseCompactDateTime(trimmedValue);
}

function tryParseCompactDate(stringValue: string): TemporalInferenceResult | null {
    if (stringValue.length !== COMPACT_DATE_FORMAT.length) return null;
    const date = constructCompactDate(stringValue, undefined);
    return date === null ? null : { dataTypeId: 'temporal', format: COMPACT_DATE_FORMAT, inputValue: stringValue, inferredValue: date, dataSubtypeId: 'date' };
}

// A value with no time zone is taken as UTC, as 'Z' says, so both read the same.
function tryParseCompactDateTime(stringValue: string): TemporalInferenceResult | null {
    const format = selectCompactDateTimeFormat(stringValue);
    const date = format === undefined ? null : constructCompactDate(stringValue, format.indexOf('H'));
    return format === undefined || date === null ? null : { dataTypeId: 'temporal', format, inputValue: stringValue, inferredValue: date, dataSubtypeId: 'dateTime' };
}

function selectCompactDateTimeFormat(stringValue: string): string | undefined {
    if (stringValue.length === 14) return 'yyyyMMddHHmmss';
    if (stringValue.charAt(8) !== 'T') return undefined;
    if (stringValue.length === 15) return 'yyyyMMddTHHmmss';
    return stringValue.length === 16 && stringValue.endsWith('Z') ? 'yyyyMMddTHHmmssZ' : undefined;
}

// Read digit by digit, because the audit tries every whole number of the right length.
function constructCompactDate(stringValue: string, timeIndex: number | undefined): Date | null {
    const year = readDigits(stringValue, 0, 4);
    const month = readDigits(stringValue, 4, 2);
    const day = readDigits(stringValue, 6, 2);
    if (year < COMPACT_MIN_YEAR || year > COMPACT_MAX_YEAR || month < 1 || month > 12 || day < 1) return null;

    const hour = timeIndex === undefined ? 0 : readDigits(stringValue, timeIndex, 2);
    const minute = timeIndex === undefined ? 0 : readDigits(stringValue, timeIndex + 2, 2);
    const second = timeIndex === undefined ? 0 : readDigits(stringValue, timeIndex + 4, 2);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
    const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
    return date.getUTCDate() === day ? date : null; // A day past the end of its month, such as '20260230', rolls into the next month.
}

// The number the digits make, or -1 when any character is not a digit.
function readDigits(text: string, startIndex: number, digitCount: number): number {
    let number = 0;
    for (let index = startIndex; index < startIndex + digitCount; index++) {
        const digit = (text.codePointAt(index) ?? 0) - 48;
        if (digit < 0 || digit > 9) return -1;
        number = number * 10 + digit;
    }
    return number;
}

//#endregion ───────────────────────────────────────────────────────────────────────────────────────────────────────────

//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//#region: Time...
//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Every time format holds a ':', so a value without one is not tried against them.
function inferTimeValue(stringValue: string, _columnConfig: ColumnReadingConfig | undefined): TemporalInferenceResult | null {
    return stringValue.length < 3 || !stringValue.includes(':') ? null : tryParseTime(stringValue);
}

// The value is split once, with and without a trailing 'Z', and compared with each format's parts.
function tryParseTime(stringValue: string): TemporalInferenceResult | null {
    const workingInput = stringValue.trim();
    const plainParts = splitTimeParts(workingInput);
    const timezoneLiteral = /Z$/i.test(workingInput) ? workingInput.at(-1) : undefined;
    const zuluParts = timezoneLiteral === undefined ? null : [...splitTimeParts(workingInput.slice(0, -1).trimEnd()), timezoneLiteral];

    for (const { format, formatParts, isTrailingZuluExpected } of TIME_FORMAT_CONFIGS) {
        const parts = isTrailingZuluExpected ? zuluParts : plainParts;
        if (parts === null || parts.length < 2 || parts.length > 5) continue;
        const inferredTimeResult = parseWithTimeFormat(stringValue, format, parts, formatParts);
        if (inferredTimeResult !== null) return inferredTimeResult;
    }
    return null;
}

function splitTimeParts(workingInput: string): string[] {
    const segments = workingInput.split(' ');
    if (segments.length === 1) return splitSeconds(segments[0]?.split(':') ?? []);
    if (segments.length !== 2) return [];

    const timeComponents = splitSeconds(
        segments[0]
            ?.trim()
            .split(/[\s:TZ]+/)
            .filter(Boolean) ?? []
    );
    const secondSegment = segments[1];
    return secondSegment == null ? timeComponents : [...timeComponents, secondSegment];
}

// Seconds with milliseconds, such as '12.123', are one part after the split on ':', and the formats hold them as two.
function splitSeconds(timeComponents: string[]): string[] {
    const seconds = timeComponents.length === 3 ? timeComponents[2] : undefined;
    return seconds?.includes('.') === true ? [...timeComponents.slice(0, 2), ...seconds.split('.')] : timeComponents;
}

function parseWithTimeFormat(stringValue: string, format: string, parts: string[], formatParts: string[]): TemporalInferenceResult | null {
    const timeValues: { hour?: number; minute?: number; second?: number; millisecond?: number; ampm?: string } = {};
    let timezoneOffset: number | null = null;
    let partIndex = 0;

    for (let index = 0; index < formatParts.length && partIndex < parts.length; index++) {
        const formatPart = formatParts[index];
        const part = parts[partIndex];
        if (part == null) return null;

        const result = applyTimeFormatPart(formatPart, part, timeValues);
        if (result.outcome === 'invalid') return null;
        if (result.outcome !== 'matched') {
            continue;
        }

        partIndex++;
        if (result.timezoneOffset !== undefined) timezoneOffset = result.timezoneOffset;
    }

    if (timeValues.hour === undefined || timeValues.minute === undefined || partIndex !== parts.length || partIndex !== formatParts.length) return null; // A format with parts left over is not the value's format.

    let hour = timeValues.hour;
    if (timeValues.ampm != null) {
        if (timeValues.ampm.toUpperCase() === 'AM') {
            if (hour === 12) hour = 0;
        } else if (hour !== 12 && timeValues.ampm.toUpperCase() === 'PM') {
            hour += 12;
        }
    }

    // A value with no time zone is taken as UTC, so the same text is the same value whichever browser reads it.
    const baseUtcMillis = Date.UTC(1970, 0, 1, hour, timeValues.minute ?? 0, timeValues.second ?? 0, timeValues.millisecond ?? 0);
    const validationDate = new Date(baseUtcMillis);
    if (validationDate.getUTCHours() !== hour || validationDate.getUTCMinutes() !== (timeValues.minute ?? 0) || validationDate.getUTCSeconds() !== (timeValues.second ?? 0))
        return null;

    const time = new Date(baseUtcMillis - (timezoneOffset ?? 0) * 60_000);

    const timeResult: TemporalInferenceResult = {
        dataTypeId: 'temporal',
        format,
        inputValue: stringValue,

        inferredValue: time,
        dataSubtypeId: 'time'
    };
    return timeResult;
}

function applyTimeFormatPart(
    formatPart: string | undefined,
    part: string,
    timeValues: { hour?: number; minute?: number; second?: number; millisecond?: number; ampm?: string }
): FormatPartResult {
    switch (formatPart) {
        case 'HH': {
            if (!/^\d{1,2}$/.test(part)) return { outcome: 'invalid' };
            const hour = Math.trunc(Number(part));
            if (Number.isNaN(hour) || hour < 0 || hour > 23) return { outcome: 'invalid' };
            timeValues.hour = hour;
            return { outcome: 'matched' };
        }
        case 'hh': {
            if (!/^\d{1,2}$/.test(part)) return { outcome: 'invalid' };
            const hour = Math.trunc(Number(part));
            if (Number.isNaN(hour) || hour < 1 || hour > 12) return { outcome: 'invalid' };
            timeValues.hour = hour;
            return { outcome: 'matched' };
        }
        case 'mm': {
            if (!/^[0-5]\d$/.test(part)) return { outcome: 'invalid' };
            const minute = Math.trunc(Number(part));
            if (Number.isNaN(minute) || minute < 0 || minute > 59) return { outcome: 'invalid' };
            timeValues.minute = minute;
            return { outcome: 'matched' };
        }
        case 'ss': {
            if (!/^\d{1,2}$/.test(part)) return { outcome: 'invalid' };
            const second = Math.trunc(Number(part));
            if (Number.isNaN(second) || second < 0 || second > 59) return { outcome: 'invalid' };
            timeValues.second = second;
            return { outcome: 'matched' };
        }
        case 'SSS': {
            const ms = readMilliseconds(part);
            if (ms === null) return { outcome: 'invalid' };
            timeValues.millisecond = ms;
            return { outcome: 'matched' };
        }
        case 'a':
        case 'A': {
            const ampm = parseAMPM(part);
            if (ampm == null) return { outcome: 'invalid' };
            timeValues.ampm = ampm;
            return { outcome: 'matched' };
        }
        case 'z':
        case 'Z': {
            const timezoneOffset = parseTimezoneOffset(part);
            return timezoneOffset === null ? { outcome: 'invalid' } : { outcome: 'matched', timezoneOffset };
        }
        default:
            return { outcome: 'unmatched' };
    }
}

// The digits after the seconds are a fraction of a second, so '.5' is 500 milliseconds. Digits past the third are
// dropped, because a stored value holds whole milliseconds.
function readMilliseconds(part: string): number | null {
    return /^\d+$/.test(part) ? Number(part.slice(0, 3).padEnd(3, '0')) : null;
}

function parseAMPM(ampmString: string): string | null {
    const normalized = ampmString.toUpperCase();
    if (['AM', 'A', 'A.M.'].includes(normalized)) return 'AM';

    return ['PM', 'P', 'P.M.'].includes(normalized) ? 'PM' : null;
}

function parseMonthName(monthString: string): number | null {
    const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const normalized = monthString.toLowerCase().slice(0, 3);
    const monthIndex = monthNames.indexOf(normalized);
    return monthIndex === -1 ? null : monthIndex;
}

function parseTimezoneOffset(tzString: string): number | null {
    const trimmedTz = tzString.trim();
    if (trimmedTz === 'Z' || trimmedTz === 'z' || trimmedTz.toUpperCase() === 'UTC') return 0;
    const match = /^([+-])(\d{2}):?(\d{2})?$/.exec(trimmedTz);
    if (!match) return null;
    const sign = match[1] === '+' ? 1 : -1;
    const hours = Math.trunc(Number(match[2] ?? '00'));
    const minutes = Math.trunc(Number(match[3] ?? '00'));
    return sign * (hours * 60 + minutes);
}

// Splits text into its parts and the delimiters between them, both kept, leaving out empty strings.
function splitSegments(text: string, delimiterCaptureRegex: RegExp): string[] {
    return text
        .trim()
        .split(delimiterCaptureRegex)
        .filter((segment) => segment.length > 0);
}

function constructFormatConfigs(formats: string[], delimiterCaptureRegex: RegExp, delimiterOnlyRegex: RegExp): FormatConfig[] {
    return formats.map((format) => {
        const segments = splitSegments(format, delimiterCaptureRegex); // Split once, not for every value.
        return { delimiterFlags: segments.map((segment) => delimiterOnlyRegex.test(segment)), format, segments };
    });
}

/**
 * Turns a day first format into its month first twin, and the other way round. Any other format is left as it is.
 */
function swapDayAndMonth(format: string): string {
    const swappedOpening = MONTH_FIRST_FORMAT_REGEX.test(format) ? `dd${format.charAt(2)}MM` : `MM${format.charAt(2)}dd`;
    return MONTH_FIRST_FORMAT_REGEX.test(format) || DAY_FIRST_FORMAT_REGEX.test(format) ? `${swappedOpening}${format.slice(5)}` : format;
}

/**
 * Says what a value read with a format shows about its column's day and month order. Only a day first format can have
 * been reached with a first number above 12, because the month first format comes first in the list.
 */
function determineDateOrderEvidence(trimmedValue: string, format: string): DateOrderId | 'ambiguous' | undefined {
    if (DAY_FIRST_FORMAT_REGEX.test(format)) return 'dayFirst';
    if (!MONTH_FIRST_FORMAT_REGEX.test(format)) return undefined;
    const [, secondNumber] = trimmedValue.split(/[/-]/, 2);
    return Number(secondNumber) > 12 ? 'monthFirst' : 'ambiguous';
}

function normalizeTimezoneNameSegments(segments: string[]): string[] {
    const normalized: string[] = [];
    let index = 0;
    while (index < segments.length) {
        const segment = segments[index];
        if (segment?.length === 1 && segment.toUpperCase() === 'U') {
            const next = segments[index + 1];
            const third = segments[index + 2];
            if (next?.length === 1 && third?.length === 1 && next.toUpperCase() === 'T' && third.toUpperCase() === 'C') {
                normalized.push('UTC');
                index += 3;
                continue;
            }
        }
        if (segment != null) normalized.push(segment);
        index += 1;
    }
    return normalized;
}

//#endregion ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── Exact Formats ─ The pattern a value matched names its parts, but not how each was written. 'M' is a month
// written with one digit, 'MM' one with two, 'MMM' a short month name and 'MMMM' a long one. Days and hours follow the
// same rule. Each value is described as it is written, so a column of unpadded dates also lists 'MM/dd' for '12/25'.

// eslint-disable-next-line regexp/use-ignore-case -- Case matters, because 'MM' is a month and 'mm' a minute, and with the 'i' flag the repeat would match either.
const PATTERN_TOKEN_REGEX = /([A-Za-z])\1*/g;
const SHORT_MONTH_NAME_LENGTH = 3;
const SHRINKING_TOKEN_IDS = new Set(['MM', 'dd', 'HH', 'hh']); // Written with one digit when the value has one.

// Each pattern split once into its parts and the text between them, because describing a value runs once per date.
const PATTERN_PARTS_CACHE = new Map<string, { betweenTexts: string[]; tokenIds: string[] }>();

/**
 * Describes how a value is written, in the terms of the pattern it matched, so '1/5/2024' is 'M/d/yyyy' where it
 * matched 'MM/dd/yyyy'. A value whose parts do not line up with the pattern's keeps the pattern.
 */
function describeTemporalFormat(trimmedValue: string, format: string): string {
    const { betweenTexts, tokenIds } = splitPattern(format);
    const partLengths = measureValueParts(trimmedValue);
    if (partLengths.length !== tokenIds.length) return format;

    const describedTokenIds = tokenIds.map((tokenId, index) => describeToken(tokenId, partLengths[index] ?? 0));
    if (describedTokenIds.every((tokenId, index) => tokenId === tokenIds[index])) return format; // Most values are written as their pattern.

    let description = betweenTexts[0] ?? '';
    for (const [index, tokenId] of describedTokenIds.entries()) description += `${tokenId}${betweenTexts[index + 1] ?? ''}`;
    return description;
}

function splitPattern(format: string): { betweenTexts: string[]; tokenIds: string[] } {
    const cachedParts = PATTERN_PARTS_CACHE.get(format);
    if (cachedParts !== undefined) return cachedParts;
    const tokens = format.matchAll(PATTERN_TOKEN_REGEX).toArray();
    const betweenTexts = tokens.map((token, index) => format.slice(index === 0 ? 0 : (tokens[index - 1]?.index ?? 0) + (tokens[index - 1]?.[0].length ?? 0), token.index));
    const lastToken = tokens.at(-1);
    betweenTexts.push(lastToken === undefined ? format : format.slice(lastToken.index + lastToken[0].length));
    const patternParts = { betweenTexts, tokenIds: tokens.map((token) => token[0]) };
    PATTERN_PARTS_CACHE.set(format, patternParts);
    return patternParts;
}

// The length of each run of digits or letters in the value, in order. A loop, because a regular expression made every
// date noticeably slower to read.
function measureValueParts(trimmedValue: string): number[] {
    const partLengths: number[] = [];
    let runKind: 'digit' | 'letter' | undefined;
    let runLength = 0;
    for (const character of trimmedValue) {
        const characterKind = classifyCharacter(character);
        if (characterKind === runKind && characterKind !== undefined) {
            runLength++;
            continue;
        }
        if (runKind !== undefined) partLengths.push(runLength);
        runKind = characterKind;
        runLength = 1;
    }
    if (runKind !== undefined) partLengths.push(runLength);
    return partLengths;
}

// ASCII is told apart by comparing characters, which is faster than changing case.
function classifyCharacter(character: string): 'digit' | 'letter' | undefined {
    if (character >= '0' && character <= '9') return 'digit';
    if ((character >= 'A' && character <= 'Z') || (character >= 'a' && character <= 'z')) return 'letter';
    if (character < FIRST_NON_ASCII_CHARACTER) return undefined;
    return character.toUpperCase() === character.toLowerCase() ? undefined : 'letter';
}

function describeToken(tokenId: string, partLength: number): string {
    if (SHRINKING_TOKEN_IDS.has(tokenId)) return partLength === 1 ? tokenId.charAt(0) : tokenId;
    if (tokenId === 'MMM') return partLength > SHORT_MONTH_NAME_LENGTH ? 'MMMM' : 'MMM';
    return tokenId === 'SSS' ? 'S'.repeat(partLength) : tokenId;
}

/**
 * Turns an exact day first format into its month first twin, and the other way round, keeping how each part was
 * written: 'd/M/yyyy' and 'M/d/yyyy'. Any other format is left as it is.
 */
function swapDayAndMonthParts(formatId: string): string {
    return formatId.replace(/^(M{1,2}|d{1,2})([/-])(M{1,2}|d{1,2})(?=[/-])/, (whole, first: string, separator: string, second: string) => {
        if (first.startsWith(second.charAt(0))) return whole;
        return `${(first.startsWith('M') ? 'd' : 'M').repeat(first.length)}${separator}${(second.startsWith('M') ? 'd' : 'M').repeat(second.length)}`;
    });
}

// Exposures.
export { describeTemporalFormat, swapDayAndMonthParts };
export { determineDateOrderEvidence, inferDateValue, inferDateTimeValue, inferTemporalValue, inferTimeValue, readCompactTemporalValue, readDayFirstTemporalValue, swapDayAndMonth };
