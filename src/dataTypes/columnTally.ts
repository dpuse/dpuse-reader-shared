// ── DPUse Framework
import type { ColumnAuditConfig, DataTypeId, DateOrderId, DateReadingConfig } from '@dpuse/dpuse-shared';
import { DATA_TYPE_CONFIGS, type TemporalSubtypeId } from '@dpuse/dpuse-shared';
import type { DecimalSeparatorId, DeclaredColumnConfig, FormatIssueId, NumericReadingConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { buildTextFormatId, classifyTrimmedValue, isDefiniteNullValue, type ValueClassification } from '@/dataTypes/inference/classification';
import { type ColumnProfile, completeColumnProfile, constructColumnProfile } from '@/dataTypes/columnProfile';
import { constructNumericReading, constructValueDistribution, profileTextFormatValue } from '@/dataTypes/columnProfile';
import { DIGIT_TEXT_FORMAT_IDS, isTextFormatValue, TEXT_FORMAT_IDS, type TextFormatId } from '@/dataTypes/inference/textFormats';
import { findCountedValue, profileValue, selectNumericRange, selectSeparatorNumericRange } from '@/dataTypes/columnProfile';
import { readCompactTemporalValue, swapDayAndMonthParts } from '@/dataTypes/inference/temporalInference';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ColumnTally {
    blankValueCount: number; // Void values written as an empty quoted value or as only spaces. A null word is not one.
    ambiguousDateFormatCounts: Record<string, number>; // By month first format, until the column settles the order.
    ambiguousNumberFormats: Map<string, { count: number; separatorId: DecimalSeparatorId }>; // By format, until the column settles the separator.
    baseNumericSubtypeIds: Set<string>; // The subtypes of the numbers that read one way only, for the figures of each separator.
    booleanPairIds: Set<string>;
    compactTemporalFormats: Map<string, { count: number; typeKey: string }>; // Whole numbers that read as compact dates, such as '20260101', by format.
    dateOrderCounts: Record<DateOrderId, number>;
    decimalSeparatorCounts: Record<DecimalSeparatorId, number>;
    formatCounts: Map<string, Record<string, number>>; // By type key, until the column's type is known, so only its valid values' formats are kept.
    unitCounts: Map<string, number>; // By unit: a currency as written, such as 'USD' or '€', or '%'.
    leadingZeroValueCount: number;
    nullWordCounts: Map<string, number>; // By the value as written. Values only if the column is text.
    nullValueCount: number; // Words such as 'NULL', which are no value in any column. Null words join them once the column is known not to be text.
    percentageValueCount: number;
    plainNumberValueCount: number; // Numbers with no percent sign.
    profile: ColumnProfile;
    scientificValueCount: number;
    textFormatCounts: Map<TextFormatId, { matchCount: number; missCount: number }>; // The text subtypes the column could still take.
    valueCount: number; // Values that are not void.
}

// The decimal separator and the date order that settle a column whose values prove neither. Those of the format locale
// when not given.
export interface ColumnLocale {
    dateOrderId: DateOrderId;
    decimalSeparatorId: DecimalSeparatorId;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const MIN_INFERENCE_THRESHOLD = 0.7; // 70% of a column's values, void ones left out, must fit its type.
const MIN_TEXT_FORMAT_THRESHOLD = 0.95; // 95% of a column's values, void ones left out, must fit a text subtype.
const MIN_TEXT_FORMAT_MISS_COUNT = 100; // Values that must fail a text subtype before it is dropped, so a few early typos cannot rule it out.
const MAX_FORMAT_COUNT = 1000; // Formats kept per column, so text such as identifiers cannot fill memory.
const OTHER_FORMATS_ID = '…'; // Counts every value whose format came after the limit.
const CODE_TEXT_FORMAT_IDS = new Set<string>(['countryCode', 'currencyCode', 'languageCode']); // The text subtypes whose values come from a known list of codes, so the column holds categories.
const CATEGORY_NAME_PATTERN = /(?:category|class|code|flag|grade|group|level|state|status|type)$/iu; // How a column of categories is often named.
const MIN_CATEGORICAL_VALUE_COUNT = 20; // Fewer values than this say too little about a column.
const MAX_CATEGORY_DISTINCT_SHARE = 0.05; // A column of categories has no more distinct values than this share of its values.
const MAX_NAMED_CATEGORY_DISTINCT_SHARE = 0.2; // The same, for a column named as categories are.
const FORMAT_CHECKED_DATA_TYPE_IDS = new Set<DataTypeId>(['boolean', 'numeric', 'temporal']); // The types whose values can be written in ways that make the column's format unclear.

// A null word read as text, for profiling it in a text column.
const NULL_WORD_CLASSIFICATION: ValueClassification = {
    ambiguousSeparatorId: undefined,
    booleanPairId: undefined,
    currencySymbolId: undefined,
    dateOrderId: undefined,
    decimalSeparatorId: undefined,
    formatId: undefined,
    hasLeadingZero: false,
    isAmbiguous: false,
    isScientific: false,
    numericMeasure: undefined,
    temporalResult: undefined,
    typeKey: 'string.plain',
    unitsId: undefined
};

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const formatLocaleState: { id: string | undefined } = { id: undefined }; // The browser's language is used until the engine sets one.

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function constructColumnTally(): ColumnTally {
    return {
        blankValueCount: 0,
        ambiguousDateFormatCounts: {},
        ambiguousNumberFormats: new Map(),
        baseNumericSubtypeIds: new Set(),
        booleanPairIds: new Set(),
        compactTemporalFormats: new Map(),
        dateOrderCounts: { dayFirst: 0, monthFirst: 0 },
        decimalSeparatorCounts: { ',': 0, '.': 0 },
        formatCounts: new Map(),
        unitCounts: new Map(),
        leadingZeroValueCount: 0,
        nullWordCounts: new Map(),
        nullValueCount: 0,
        percentageValueCount: 0,
        plainNumberValueCount: 0,
        profile: constructColumnProfile(),
        scientificValueCount: 0,
        textFormatCounts: new Map(TEXT_FORMAT_IDS.map((textFormatId) => [textFormatId, { matchCount: 0, missCount: 0 }])),
        valueCount: 0
    };
}

// A value counted before takes the classification kept with its count, because classifying is most of the work.
export function tallyValue(tally: ColumnTally, columnConfig: ColumnAuditConfig, value: string | null): void {
    if (value == null) return;
    const trimmedValue = value.trim();
    const countedValue = findCountedValue(tally.profile, trimmedValue);
    const classification = countedValue?.classification ?? classifyTrimmedValue(trimmedValue);
    if (classification === undefined) {
        if (trimmedValue === '') tally.blankValueCount++;
        else tallyNullValue(tally, value, trimmedValue);
        return;
    }

    tally.valueCount++;
    profileValue(tally.profile, trimmedValue, classification, countedValue);
    if (classification.dateOrderId !== undefined) tally.dateOrderCounts[classification.dateOrderId]++;
    if (classification.decimalSeparatorId !== undefined) tally.decimalSeparatorCounts[classification.decimalSeparatorId]++;
    countCompactTemporalValue(tally, classification);
    tallyValueStyle(tally, classification);
    tallyTextFormats(tally, trimmedValue, classification.typeKey);

    const { ambiguousSeparatorId, formatId, isAmbiguous, typeKey } = classification;
    if (formatId === undefined || !isAmbiguous) {
        increaseCount(columnConfig.inferenceCounts, typeKey);
        if (formatId !== undefined) increaseFormatCount(tally, typeKey, formatId);
    } else if (ambiguousSeparatorId === undefined) {
        increaseCount(columnConfig.inferenceCounts, typeKey);
        increaseCount(tally.ambiguousDateFormatCounts, formatId);
    } else {
        // Whether it is whole or decimal depends on how its column reads its separator.
        const ambiguousFormat = tally.ambiguousNumberFormats.get(formatId);
        if (ambiguousFormat === undefined) tally.ambiguousNumberFormats.set(formatId, { count: 1, separatorId: ambiguousSeparatorId });
        else ambiguousFormat.count++;
    }
}

// Settles how the column reads ambiguous values, then chooses its type, or takes the type its source states.
export function completeColumn(
    tally: ColumnTally,
    columnConfig: ColumnAuditConfig,
    declaredColumnConfig: DeclaredColumnConfig | undefined,
    locale: ColumnLocale | undefined
): void {
    settleDecimalSeparator(tally, columnConfig, locale?.decimalSeparatorId);
    settleDateOrder(tally, columnConfig, locale?.dateOrderId);
    settleCompactTemporalValues(tally, columnConfig);
    const declaredDataTypeId = declaredColumnConfig?.dataTypeId;
    if (declaredDataTypeId == null) applyColumnType(tally, columnConfig);
    else applyDeclaredType(tally, columnConfig, declaredDataTypeId, declaredColumnConfig?.dataSubtypeId);
    if (FORMAT_CHECKED_DATA_TYPE_IDS.has(columnConfig.dataTypeId)) columnConfig.formatIssueIds ??= []; // Checked and clear, unlike a column whose format was not checked.
    if (columnConfig.dataTypeId === 'string') addNullWords(tally, columnConfig);
    else tally.nullValueCount += tally.nullWordCounts.values().reduce((total, count) => total + count, 0);
    settleFormats(tally, columnConfig);
    completeColumnProfile(tally.profile, tally.valueCount, columnConfig);
    const isCategorical = determineIsCategorical(columnConfig);
    if (isCategorical !== undefined) columnConfig.isCategorical = isCategorical;
    if (columnConfig.dataTypeId === 'numeric' && tally.ambiguousNumberFormats.size > 0) columnConfig.numericReadings = constructNumericReadings(tally, columnConfig);
    if (columnConfig.dataTypeId === 'temporal' && columnConfig.dateOrderId != null && Object.keys(tally.ambiguousDateFormatCounts).length > 0)
        columnConfig.dateReadings = constructDateReadings(tally, columnConfig);
}

// The figures for each date order, so choosing the other one shows its figures at once, with nothing read again. Only
// a column with dates that could be read either way has two sets. Their formats are moved to the order given, because
// the audit counted them in the order it settled on.
function constructDateReadings(tally: ColumnTally, columnConfig: ColumnAuditConfig): Record<DateOrderId, DateReadingConfig> {
    const orderFormatId = (formatId: string, dateOrderId: DateOrderId | undefined): string => (dateOrderId === 'dayFirst' ? swapDayAndMonthParts(formatId) : formatId);
    const constructReading = (dateOrderId: DateOrderId): DateReadingConfig => {
        const formats = new Map(Object.entries(columnConfig.validFormats));
        for (const [formatId, count] of Object.entries(tally.ambiguousDateFormatCounts)) {
            const settledFormatId = orderFormatId(formatId, columnConfig.dateOrderId);
            const orderedFormatId = orderFormatId(formatId, dateOrderId);
            const settledCount = formats.get(settledFormatId);
            if (settledFormatId === orderedFormatId || settledCount === undefined) continue; // A format past the limit is counted with the others.
            if (settledCount > count) formats.set(settledFormatId, settledCount - count);
            else formats.delete(settledFormatId);
            formats.set(orderedFormatId, (formats.get(orderedFormatId) ?? 0) + count);
        }
        return { ...constructValueDistribution(tally.profile, { ...columnConfig, dateOrderId }), validFormats: Object.fromEntries(formats) };
    };
    return { dayFirst: constructReading('dayFirst'), monthFirst: constructReading('monthFirst') };
}

// The figures for each decimal separator, so choosing the other one shows its figures at once, with nothing read again.
// Only a column with values that could be read either way has two sets, because otherwise they would be the same.
function constructNumericReadings(tally: ColumnTally, columnConfig: ColumnAuditConfig): Record<DecimalSeparatorId, NumericReadingConfig> {
    const ambiguousSeparatorIds = new Set(Array.from(tally.ambiguousNumberFormats.values(), ({ separatorId }) => separatorId));
    const constructReading = (decimalSeparatorId: DecimalSeparatorId): NumericReadingConfig => {
        const subtypeIds = new Set(tally.baseNumericSubtypeIds);
        if (ambiguousSeparatorIds.has(decimalSeparatorId)) subtypeIds.add('decimal'); // Its ambiguous values read as decimals.
        const hasFractionalValue = selectSeparatorNumericRange(tally.profile, decimalSeparatorId).hasFractionalValue;
        return constructNumericReading(tally.profile, columnConfig, decimalSeparatorId, hasFractionalValue ? 'decimal' : determineWidestNumericSubtype(subtypeIds));
    };
    return { ',': constructReading(','), '.': constructReading('.') };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// A column of categories is text that stands for one of a small set of things, not free text or a measurement: a
// status, a department, a country. It shows in one of two ways. Its values come from a known list of codes, such as
// country codes. Or it has few distinct values for its many records. A name such as 'status' or 'type' supports the
// second, by allowing more distinct values, but is never enough alone, because a column can be named anything. Values
// all written to one shape, such as 'AB-1234', are not categories: nearly every one is different, so they are
// identifiers. The answer is a guess the values support, never a proof. It is undefined for a text column with too few
// values to say anything either way, so the caller can tell "not shown to be categories" from "not enough to tell".
function determineIsCategorical(columnConfig: ColumnAuditConfig): boolean | undefined {
    const { dataSubtypeId, dataTypeId, validDistinctValueCount: distinctCount, validValueCount = 0 } = columnConfig;
    if (dataTypeId !== 'string') return false;
    if (dataSubtypeId !== undefined && CODE_TEXT_FORMAT_IDS.has(dataSubtypeId)) return true;
    if (validValueCount < MIN_CATEGORICAL_VALUE_COUNT) return undefined;
    if (distinctCount === undefined || dataSubtypeId !== 'plain' || distinctCount < 2) return false;

    const maxDistinctShare = CATEGORY_NAME_PATTERN.test(columnConfig.label.en ?? '') ? MAX_NAMED_CATEGORY_DISTINCT_SHARE : MAX_CATEGORY_DISTINCT_SHARE;
    return distinctCount <= validValueCount * maxDistinctShare;
}

// ',,' holds nothing, so it is empty, and a parser gives it as null. ',"",' and ', ,' were written as blank, so any text
// that is empty or only spaces is blank.
export function isBlankValue(value: string | null): boolean {
    return value?.trim() === '';
}

function increaseCount(counts: Record<string, number>, key: string, count = 1): void {
    counts[key] = (counts[key] ?? 0) + count;
}

function increaseFormatCount(tally: ColumnTally, typeKey: string, formatId: string, count = 1): void {
    let formats = tally.formatCounts.get(typeKey);
    if (formats === undefined) {
        formats = {};
        tally.formatCounts.set(typeKey, formats);
    }
    increaseLimitedFormatCount(formats, formatId, count);
}

function increaseLimitedFormatCount(formats: Record<string, number>, formatId: string, count: number): void {
    const isNewFormat = formats[formatId] === undefined;
    increaseCount(formats, isNewFormat && Object.keys(formats).length >= MAX_FORMAT_COUNT ? OTHER_FORMATS_ID : formatId, count);
}

// Only the formats of values of the column's type, because an invalid value's format is not one the column uses. A
// text column takes every value, so it keeps every format.
function settleFormats(tally: ColumnTally, columnConfig: ColumnAuditConfig): void {
    const { dataTypeId } = columnConfig;
    columnConfig.validFormats = {};
    for (const [typeKey, formats] of tally.formatCounts) {
        if (dataTypeId !== 'string' && typeKey !== dataTypeId && !typeKey.startsWith(`${dataTypeId}.`)) continue;
        for (const [formatId, count] of Object.entries(formats)) increaseLimitedFormatCount(columnConfig.validFormats, formatId, count);
    }
}

// A value counts against every text subtype it does not fit. A subtype drops out once too many values have failed it
// to reach the threshold, so a column of names stops being checked within its first values.
function tallyTextFormats(tally: ColumnTally, trimmedValue: string, typeKey: string): void {
    if (tally.textFormatCounts.size === 0) return;
    const isText = typeKey.startsWith('string.');
    const isNumber = typeKey.startsWith('numeric.');
    for (const [textFormatId, counts] of tally.textFormatCounts) {
        const isCheckable = isText || (isNumber && DIGIT_TEXT_FORMAT_IDS.has(textFormatId));
        if (isCheckable && isTextFormatValue(trimmedValue, textFormatId)) {
            counts.matchCount++;
            profileTextFormatValue(tally.profile, textFormatId, trimmedValue);
            continue;
        }
        counts.missCount++;
        if (counts.missCount > MIN_TEXT_FORMAT_MISS_COUNT && counts.missCount > tally.valueCount * (1 - MIN_TEXT_FORMAT_THRESHOLD)) tally.textFormatCounts.delete(textFormatId);
    }
}

// How a value is written, for the checks that call a column unclear.
function tallyValueStyle(tally: ColumnTally, classification: ValueClassification): void {
    if (classification.booleanPairId !== undefined) tally.booleanPairIds.add(classification.booleanPairId);
    if (classification.hasLeadingZero) tally.leadingZeroValueCount++;
    if (classification.isScientific) tally.scientificValueCount++;
    const unitId = classification.unitsId === 'percentage' ? '%' : classification.currencySymbolId;
    if (unitId !== undefined) tally.unitCounts.set(unitId, (tally.unitCounts.get(unitId) ?? 0) + 1);
    if (classification.unitsId === 'percentage') tally.percentageValueCount++;
    else if (classification.unitsId !== undefined) tally.plainNumberValueCount++;
}

// A word such as 'NULL' is no value even in text. An empty value is not counted here, because the records less every
// other kind of value gives it once the column is complete.
function tallyNullValue(tally: ColumnTally, value: string, trimmedValue: string): void {
    if (isDefiniteNullValue(trimmedValue)) tally.nullValueCount++;
    else if (trimmedValue !== '') countNullWord(tally, value);
}

// A null word means no value only in a number, date or boolean column. In a text column it is data, such as 'NA' for
// Namibia, so it is kept until the column's type is known.
function countNullWord(tally: ColumnTally, value: string): void {
    tally.nullWordCounts.set(value, (tally.nullWordCounts.get(value) ?? 0) + 1);
}

// Their count is kept, so the user can choose to read them as no value without the item being audited again.
function addNullWords(tally: ColumnTally, columnConfig: ColumnAuditConfig): void {
    columnConfig.nullWordValueCount = tally.nullWordCounts.values().reduce((total, count) => total + count, 0);
    for (const [value, count] of tally.nullWordCounts) {
        const trimmedValue = value.trim();
        for (let index = 0; index < count; index++) profileValue(tally.profile, trimmedValue, NULL_WORD_CLASSIFICATION, findCountedValue(tally.profile, trimmedValue));
        tally.valueCount += count;
        increaseCount(columnConfig.inferenceCounts, NULL_WORD_CLASSIFICATION.typeKey, count);
        const formatId = buildTextFormatId(trimmedValue);
        if (formatId !== undefined) increaseFormatCount(tally, NULL_WORD_CLASSIFICATION.typeKey, formatId, count);
    }
}

// The separator most of the column's values prove. With no proof either way, the locale's decides, which is the
// browser's unless the caller gave one. Either a tie or a column that proves both is reported, because some of its
// values are then being read by a guess.
function settleDecimalSeparator(tally: ColumnTally, columnConfig: ColumnAuditConfig, localeDecimalSeparatorId: DecimalSeparatorId | undefined): void {
    const { ',': commaCount, '.': pointCount } = tally.decimalSeparatorCounts;
    const ambiguousFormats = [...tally.ambiguousNumberFormats];
    if (commaCount === 0 && pointCount === 0 && ambiguousFormats.length === 0) return;
    for (const typeKey of Object.keys(columnConfig.inferenceCounts)) if (typeKey.startsWith('numeric.')) tally.baseNumericSubtypeIds.add(typeKey.slice('numeric.'.length)); // Before the ambiguous values are counted.

    let decimalSeparatorId = localeDecimalSeparatorId ?? determineLocaleDecimalSeparator();
    if (commaCount > pointCount) decimalSeparatorId = ',';
    else if (pointCount > commaCount) decimalSeparatorId = '.';
    columnConfig.decimalSeparatorId = decimalSeparatorId;

    // A few proving values can settle many ambiguous ones, so a single typo could change how the rest read.
    const hasNoProof = commaCount === 0 && pointCount === 0;
    const ambiguousValueCount = ambiguousFormats.reduce((total, [, { count }]) => total + count, 0);
    const hasWeakProof = ambiguousValueCount > Math.max(commaCount, pointCount);
    if (hasNoProof) addFormatIssue(columnConfig, 'decimalSeparatorUnproven');
    else if (hasWeakProof) addFormatIssue(columnConfig, 'decimalSeparatorWeaklyProven');
    if (commaCount > 0 && pointCount > 0) addFormatIssue(columnConfig, 'decimalSeparatorMixed');

    // The format is the value as written, so it stays the same whichever way the separator is read.
    for (const [formatId, { count, separatorId }] of ambiguousFormats) {
        const typeKey = separatorId === decimalSeparatorId ? 'numeric.decimal' : 'numeric.integer';
        increaseCount(columnConfig.inferenceCounts, typeKey, count);
        increaseFormatCount(tally, typeKey, formatId, count);
    }
}

function settleDateOrder(tally: ColumnTally, columnConfig: ColumnAuditConfig, localeDateOrderId: DateOrderId | undefined): void {
    const { dayFirst: dayFirstCount, monthFirst: monthFirstCount } = tally.dateOrderCounts;
    const ambiguousFormats = Object.entries(tally.ambiguousDateFormatCounts);
    if (dayFirstCount === 0 && monthFirstCount === 0 && ambiguousFormats.length === 0) return;

    let dateOrderId = localeDateOrderId ?? determineLocaleDateOrder();
    if (dayFirstCount > monthFirstCount) dateOrderId = 'dayFirst';
    else if (monthFirstCount > dayFirstCount) dateOrderId = 'monthFirst';
    columnConfig.dateOrderId = dateOrderId;

    const hasNoProof = dayFirstCount === 0 && monthFirstCount === 0;
    if (hasNoProof) addFormatIssue(columnConfig, 'dateOrderUnproven');
    else if (dayFirstCount > 0 && monthFirstCount > 0) addFormatIssue(columnConfig, 'dateOrderMixed');

    for (const [formatId, count] of ambiguousFormats) {
        const orderedFormatId = dateOrderId === 'dayFirst' ? swapDayAndMonthParts(formatId) : formatId;
        increaseFormatCount(tally, 'temporal', orderedFormatId, count); // Only a date can have a day and month to swap.
    }
}

// A number with a date is a compact date, such as '20260101'.
function countCompactTemporalValue(tally: ColumnTally, { numericMeasure, temporalResult }: ValueClassification): void {
    if (numericMeasure === undefined || temporalResult === undefined) return;
    const { dataSubtypeId, format } = temporalResult;
    const compactFormat = tally.compactTemporalFormats.get(format);
    if (compactFormat === undefined) tally.compactTemporalFormats.set(format, { count: 1, typeKey: `temporal.${dataSubtypeId}` });
    else compactFormat.count++;
}

// Whole numbers such as '20260101' are read as compact dates only when every value in the column is one, because a
// column of identifiers or amounts can hold a few numbers that happen to be valid dates. Every value was then counted
// as a number, so the counts, formats and samples are replaced.
function settleCompactTemporalValues(tally: ColumnTally, columnConfig: ColumnAuditConfig): void {
    const compactFormats = [...tally.compactTemporalFormats];
    const compactValueCount = compactFormats.reduce((total, [, { count }]) => total + count, 0);
    if (compactValueCount === 0 || compactValueCount !== tally.valueCount) return;

    columnConfig.inferenceCounts = {};
    tally.formatCounts.clear();
    for (const [formatId, { count, typeKey }] of compactFormats) {
        increaseCount(columnConfig.inferenceCounts, typeKey, count);
        increaseFormatCount(tally, typeKey, formatId, count);
    }

    const sampleValues = Object.values(tally.profile.samples).flatMap((typeSamples) => Object.keys(typeSamples));
    tally.profile.samples = {};
    tally.profile.fullSampleTypeKeys.clear();
    for (const sampleValue of sampleValues) {
        const typeKey = `temporal.${readCompactTemporalValue(sampleValue)?.dataSubtypeId ?? 'date'}`;
        const typeSamples = (tally.profile.samples[typeKey] ??= {});
        typeSamples[sampleValue] = typeKey;
    }
    for (const [value, countedValue] of tally.profile.valueCounts) countedValue.typeKey = `temporal.${readCompactTemporalValue(value)?.dataSubtypeId ?? 'date'}`; // Read as numbers, but every value in the column is a compact date.
}

// The locale the user reads dates and numbers in, such as 'en-GB'. The engine sets it, because this module runs in the
// engine's worker, which cannot read the region the user chose in the app.
export function setFormatLocale(formatLocaleId: string): void {
    formatLocaleState.id = formatLocaleId;
}

export function determineLocaleDecimalSeparator(): DecimalSeparatorId {
    const decimalPart = new Intl.NumberFormat(formatLocaleState.id ?? navigator.language).formatToParts(1.5).find((part) => part.type === 'decimal');
    return decimalPart?.value === ',' ? ',' : '.';
}

export function determineLocaleDateOrder(): DateOrderId {
    const partTypes = new Intl.DateTimeFormat(formatLocaleState.id ?? navigator.language, { day: 'numeric', month: 'numeric' })
        .formatToParts(new Date(2000, 0, 2))
        .map((part) => part.type);
    return partTypes.indexOf('day') < partTypes.indexOf('month') ? 'dayFirst' : 'monthFirst';
}

// A column takes the main type enough of its values have, and the widest subtype present, so every value that fits the
// main type fits the column. Otherwise it is text, which fits every value, so nothing is lost when it is loaded. A
// number with a leading zero also makes its column text, because reading '007' as 7 would lose part of an identifier.
function applyColumnType(tally: ColumnTally, columnConfig: ColumnAuditConfig): void {
    const { valueCount } = tally;
    if (valueCount === 0) return; // Every value is void, so the column stays 'unknown'.
    const textFormatId = selectTextFormatId(tally);
    if (textFormatId !== undefined) {
        applyTextFormat(tally, columnConfig, textFormatId);
        return;
    }

    const mainTypeCounts: Record<string, number> = {};
    const subtypeIds = new Set<string>();
    for (const [typeKey, count] of Object.entries(columnConfig.inferenceCounts)) {
        const [dataTypeId = '', dataSubtypeId] = typeKey.split('.', 2);
        increaseCount(mainTypeCounts, dataTypeId, count);
        if (dataSubtypeId !== undefined) subtypeIds.add(dataSubtypeId);
    }
    const [topDataTypeId = 'string', topCount = 0] = Object.entries(mainTypeCounts).toSorted((left, right) => right[1] - left[1])[0] ?? [];

    const isIdentifierColumn = topDataTypeId === 'numeric' && tally.leadingZeroValueCount > 0;
    if (topDataTypeId === 'string' || isIdentifierColumn || topCount < Math.ceil(valueCount * MIN_INFERENCE_THRESHOLD)) {
        columnConfig.dataTypeId = 'string';
        columnConfig.dataSubtypeId = 'plain';
        columnConfig.invalidValueCount = 0;
        return;
    }

    columnConfig.dataTypeId = topDataTypeId as DataTypeId;
    columnConfig.invalidValueCount = valueCount - topCount;
    if (topDataTypeId === 'numeric') addNumberFormatIssues(tally, columnConfig, valueCount);
    if (topDataTypeId === 'boolean' && tally.booleanPairIds.size > 1) addFormatIssue(columnConfig, 'booleanPairMixed'); // Such as 'true' with 'no', often two sources merged.
    if (topDataTypeId === 'numeric')
        columnConfig.dataSubtypeId = selectNumericRange(tally.profile, columnConfig).hasFractionalValue ? 'decimal' : determineWidestNumericSubtype(subtypeIds);
    else if (topDataTypeId === 'temporal') columnConfig.dataSubtypeId = determineWidestTemporalSubtype(subtypeIds);
}

// A source such as a database states a column's type, so the column takes it however its values read. Values that do
// not read as that type are invalid, as in an inferred column. Text fits every value. A column with no values still
// takes the type, because the source says what it holds.
function applyDeclaredType(
    tally: ColumnTally,
    columnConfig: ColumnAuditConfig,
    dataTypeId: Exclude<DataTypeId, 'unknown'>,
    dataSubtypeId: DeclaredColumnConfig['dataSubtypeId']
): void {
    columnConfig.dataTypeId = dataTypeId;
    columnConfig.dataSubtypeId = dataSubtypeId ?? DATA_TYPE_CONFIGS.find(({ id }) => id === dataTypeId)?.defaultSubtypeId;
    columnConfig.isTypeDeclared = true;
    if (dataTypeId !== 'numeric') columnConfig.decimalSeparatorId = undefined;
    if (dataTypeId !== 'temporal') columnConfig.dateOrderId = undefined;
    if (dataTypeId === 'string') {
        columnConfig.formatIssueIds = undefined;
        columnConfig.invalidValueCount = 0;
        return;
    }
    const fitCount = Object.entries(columnConfig.inferenceCounts)
        .filter(([typeKey]) => typeKey === dataTypeId || typeKey.startsWith(`${dataTypeId}.`))
        .reduce((total, [, count]) => total + count, 0);
    columnConfig.invalidValueCount = tally.valueCount - fitCount;
}

// Scientific values among mostly plain numbers may be codes such as '12E4'. Several currencies cannot be added up, and
// percentages beside plain numbers may be on different scales, such as '50%' and '50'.
function addNumberFormatIssues(tally: ColumnTally, columnConfig: ColumnAuditConfig, valueCount: number): void {
    const hasScientificMinority = tally.scientificValueCount > 0 && tally.scientificValueCount * 2 < valueCount;
    const hasMixedScale = tally.percentageValueCount > 0 && tally.plainNumberValueCount > 0;
    const currencyCount = tally.unitCounts
        .keys()
        .filter((unitId) => unitId !== '%')
        .toArray().length;
    if (hasScientificMinority) addFormatIssue(columnConfig, 'scientificNotationMixed');
    if (hasMixedScale) addFormatIssue(columnConfig, 'percentageMixed');
    if (currencyCount > 1) addFormatIssue(columnConfig, 'currencyMixed');
}

function determineWidestNumericSubtype(subtypeIds: Set<string>): 'bigint' | 'decimal' | 'integer' {
    if (subtypeIds.has('decimal')) return 'decimal';
    return subtypeIds.has('bigint') ? 'bigint' : 'integer';
}

// Dates and times share a column by being stored as date-times.
function determineWidestTemporalSubtype(subtypeIds: Set<string>): TemporalSubtypeId {
    if (subtypeIds.has('dateTime') || (subtypeIds.has('date') && subtypeIds.has('time'))) return 'dateTime';
    return subtypeIds.has('date') ? 'date' : 'time';
}

// A column whose values nearly all fit a text subtype is text of that subtype, whatever type its values read as one by
// one, because a card number or an ISBN written as digits is not a quantity. The values that do not fit are counted
// as plain text and are invalid.
function applyTextFormat(tally: ColumnTally, columnConfig: ColumnAuditConfig, textFormatId: TextFormatId): void {
    const matchCount = tally.textFormatCounts.get(textFormatId)?.matchCount ?? 0;
    const missCount = tally.valueCount - matchCount;
    columnConfig.dataTypeId = 'string';
    columnConfig.dataSubtypeId = textFormatId;
    columnConfig.dateOrderId = undefined;
    columnConfig.decimalSeparatorId = undefined;
    columnConfig.formatIssueIds = undefined;
    columnConfig.inferenceCounts = { [`string.${textFormatId}`]: matchCount, ...(missCount > 0 && { 'string.plain': missCount }) };
    columnConfig.invalidValueCount = missCount;
}

// The first text subtype, in order of preference, that enough of the column's values fit.
function selectTextFormatId(tally: ColumnTally): TextFormatId | undefined {
    const minMatchCount = Math.ceil(tally.valueCount * MIN_TEXT_FORMAT_THRESHOLD);
    return TEXT_FORMAT_IDS.find((textFormatId) => (tally.textFormatCounts.get(textFormatId)?.matchCount ?? 0) >= minMatchCount);
}

function addFormatIssue(columnConfig: ColumnAuditConfig, formatIssueId: FormatIssueId): void {
    columnConfig.formatIssueIds ??= [];
    columnConfig.formatIssueIds.push(formatIssueId);
}
