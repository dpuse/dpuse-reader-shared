// ── DPUse Framework
import { DECIMAL_SEPARATOR_IDS } from '@dpuse/dpuse-shared';
import type { TemporalInferenceResult } from '@/dataTypes/inference/inferenceResult';
import type { ColumnAuditConfig, DateOrderId, DecimalSeparatorId, NumericReadingConfig, NumericSubtypeId, ValueDistributionConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { classifyValue } from '@/dataTypes/inference/classification';
import { readDayFirstTemporalValue } from '@/dataTypes/inference/temporalInference';
import type { ValueClassification } from '@/dataTypes/inference/classification';
import {
    addCountedValue,
    addEdgeValue,
    addHistogramValue,
    addSampledValue,
    constructValueEdges,
    constructValueHistogram,
    constructValueSample,
    DAY_MILLISECONDS,
    listEdgeValues,
    type ListedValue,
    listHistogramBins,
    mergeValueEdges,
    mergeValueHistograms,
    type ValueEdges,
    type ValueHistogram,
    type ValueSample
} from '@/dataTypes/valueDistribution';
import { addSketchValue, constructDistinctSketch, type DistinctSketch, estimateDistinctCount } from '@/dataTypes/distinctSketch';
import { isTextFormatId, isTextFormatValue } from '@/dataTypes/inference/textFormats';
import { measureNumericValue, type NumericMeasure } from '@/dataTypes/inference/numericInference';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ColumnProfile {
    fullSampleTypeKeys: Set<string>; // The type keys with all the samples they take, so their later values are not checked against the samples.
    repeatedTypeKeys: Set<string>; // The type keys of values seen twice, so the valid values are known not to be unique even after the counts are dropped.
    distinctSketches: Map<string, DistinctSketch>; // By type key, past the limit, for an estimate of the distinct values that fit the column's type once it is known.
    foundValueCount: number; // Past the limit, how many of the values looked up since the last check had been kept.
    hasTooManyValues: boolean; // Set once the column passes the limit, from when its distinct values are also estimated and its lookups checked.
    hasUnkeptValue: boolean; // Set once a value is not kept, or kept values are dropped. The counts are then partial, so they are reported as estimates.
    isAddingValues: boolean; // Cleared once the column is found to repeat too few values for keeping more of them to pay. The values that stand out are still kept.
    isKeepingValues: boolean; // Cleared once no value is kept any longer.
    keptValueLengths: number; // A bit for each length the kept values have, once no more are added, with every length of 31 or more under the last bit.
    profiledValueCount: number;
    lookedUpValueCount: number; // Past the limit, how many values have been looked up since the last check.
    firstNumbers: Record<DecimalSeparatorId, number | undefined>; // The first number each separator read, which sets how fine its histogram starts.
    mergedReadings: Map<ValueReadingId, ValueReading | undefined>; // The readings joined so far, as the column completes.
    priorCountedValue: CountedValue | undefined; // How the value in 'priorValue' reads.
    priorValue: string | undefined; // The last value that was not kept, which the next value is compared with.
    numericRanges: Record<DecimalSeparatorId, NumericRange>; // By separator, of the numbers that read two ways, until the column settles its decimal separator.
    readingSamples: Partial<Record<ValueReadingId, ValueSample[]>>; // The samples each reading of numbers and dates adds its values to.
    sharedNumericRange: NumericRange; // Of the numbers that read one way only.
    samples: Record<string, Record<string, string>>; // By type key, then value.
    sizeRanges: Map<string, ValueRange<number>>; // By type key, so only the sizes of values that fit the column's type are kept.
    textFormatSizeRanges: Map<string, ValueRange<number>>; // By text subtype, of the values written its way, because a column of emails, say, has no type key of its own.
    valueCounts: Map<string, CountedValue>; // By the value, or by its hash when it is long.
    valueReadings: Map<ValueReadingId, ValueReading>; // Kept for every value, however many there are, so they are exact past the limit too.
}

// A distinct value of a column. How it was classified and read is kept, so a value seen again is not classified or read
// again, which is most of an audit's work.
export interface CountedValue {
    classification: ValueClassification;
    count: number;
    readingValues: ReadingValue[] | undefined; // Undefined until the value is seen again.
    typeKey: string; // The type key the value was read as, so its count can be put with the valid or invalid values. A column of compact dates changes it from number to date.
}

// The ways a value is read: as text, as a number with each decimal separator, as a date in each order, or as a time. A
// column settles on one, and only then are its edges and ranges known, so each reading keeps its own until then. Most
// numbers and dates read the same whichever the separator or order, so those are counted once, under 'number' and
// 'date', and only a value that reads two ways is counted under each of its readings. A reading's figures are the two
// joined, once the column is complete.
type ValueReadingId = 'date' | 'date:dayFirst' | 'date:monthFirst' | 'number' | 'number:,' | 'number:.' | 'text' | 'time';

interface ValueReading {
    edges: ValueEdges;
    histogram: ValueHistogram; // Empty for text, which has no spread to divide.
}

// A value as one reading has it.
interface ReadingValue {
    listedValue: ListedValue;
    valueSamples: ValueSample[] | undefined; // The samples of the readings the value belongs to, where they are kept apart from the reading's counts.
    reading: ValueReading;
    sortValue: number | string;
}

export interface NumericRange {
    decimals: ValueRange<number>;
    hasFractionalValue: boolean; // A value with no decimal mark can still have a fraction, as '123,456e-1' does when its comma is a thousands separator.
    wholeDigits: ValueRange<number>;
}

// The parts of a column's value distribution: how many of each value, and how the values spread from lowest to highest.
type ValidValueCountConfig = Pick<
    ValueDistributionConfig,
    'validCountsAreEstimated' | 'validDistinctValueCount' | 'validFrequentValues' | 'validIsUnique' | 'validLeastFrequentValues' | 'validSingleValueCount'
>;
type ValueRangeConfig = Pick<ValueDistributionConfig, 'validHighestValues' | 'validLowestValues' | 'validValueBinOutliers' | 'validValueBinScaleId' | 'validValueBins'>;

interface ValueRange<T> {
    max: T | undefined;
    min: T | undefined;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const LISTED_VALUE_COUNT = 10; // Values in each of the most and least frequent lists.
const MAX_COUNTED_VALUE_COUNT = 1000; // Distinct values past which a column checks whether keeping its values still pays, and starts its estimate of them.
const MAX_KEPT_VALUE_COUNT = 4000; // Distinct values kept per column, so an audit never holds a whole column in memory. A column with no more than this has exact counts.
const KEPT_VALUE_CHECK_COUNT = 8192; // Lookups past the limit between checks of how many found a value.
const MIN_FREQUENT_VALUE_SHARE = 0.01; // The share of a column's values one value must be to stand out in a column that hardly repeats.
const MAX_LENGTH_BIT = 31;
const MIN_FOUND_VALUE_SHARE = 0.25; // The share of lookups that must find a value for keeping values to pay.
const MAX_COUNTED_VALUE_SIZE = 100; // Longer values are counted by a hash rather than kept, for the same reason.
const HASHED_VALUE_KEY_MARK = '\u{0}'; // Starts the key of a value counted by its hash, which no written value starts with.
const SAMPLE_VALUE_COUNT = 5; // Values kept for each type key.
const NUMBER_READING_IDS: Record<DecimalSeparatorId, ValueReadingId> = { ',': 'number:,', '.': 'number:.' };
const READING_SEPARATOR_IDS: Partial<Record<ValueReadingId, DecimalSeparatorId>> = { 'number:,': ',', 'number:.': '.' };
const SHARED_READING_IDS: Partial<Record<ValueReadingId, ValueReadingId>> = { 'date:dayFirst': 'date', 'date:monthFirst': 'date', 'number:,': 'number', 'number:.': 'number' };

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function constructColumnProfile(): ColumnProfile {
    return {
        fullSampleTypeKeys: new Set(),
        distinctSketches: new Map(),
        foundValueCount: 0,
        hasTooManyValues: false,
        hasUnkeptValue: false,
        isAddingValues: true,
        isKeepingValues: true,
        keptValueLengths: 0,
        profiledValueCount: 0,
        lookedUpValueCount: 0,
        firstNumbers: { ',': undefined, '.': undefined },
        mergedReadings: new Map(),
        numericRanges: { ',': constructNumericRange(), '.': constructNumericRange() },
        priorCountedValue: undefined,
        priorValue: undefined,
        readingSamples: constructReadingSamples(),
        repeatedTypeKeys: new Set(),
        samples: {},
        sizeRanges: new Map(),
        textFormatSizeRanges: new Map(),
        sharedNumericRange: constructNumericRange(),
        valueCounts: new Map(),
        valueReadings: new Map()
    };
}

// A long value is never found, because it is counted by its hash, and two long values with the same hash would then
// share a classification. Past the limit the values kept still save a repeated value from being classified again, but
// in a column whose values hardly repeat every lookup is wasted, so the lookups are checked now and then and the
// values dropped when too few are found.
export function findCountedValue(profile: ColumnProfile, trimmedValue: string): CountedValue | undefined {
    if (trimmedValue === profile.priorValue) return profile.priorCountedValue;
    if (!profile.isKeepingValues || trimmedValue.length > MAX_COUNTED_VALUE_SIZE) return undefined;
    // Once only the values that stand out are kept, a value of another length than any of them is not looked up.
    if (!profile.isAddingValues && (profile.keptValueLengths & (1 << Math.min(trimmedValue.length, MAX_LENGTH_BIT))) === 0) return undefined;
    const countedValue = profile.valueCounts.get(trimmedValue);
    if (!profile.hasTooManyValues) return countedValue;

    profile.lookedUpValueCount++;
    if (countedValue !== undefined) profile.foundValueCount++;
    if (profile.lookedUpValueCount >= KEPT_VALUE_CHECK_COUNT) {
        if (profile.foundValueCount < profile.lookedUpValueCount * MIN_FOUND_VALUE_SHARE) dropRareValues(profile);
        profile.foundValueCount = 0;
        profile.lookedUpValueCount = 0;
    }
    return countedValue;
}

// A value counted before already has its size and sample kept, and its numeric ranges cover it, so only its count, edges
// and histograms change. How it reads is kept the first time it is seen again, not when it is first counted, because
// most values of a column that hardly repeats are never seen again.
export function profileValue(profile: ColumnProfile, trimmedValue: string, classification: ValueClassification, countedValue: CountedValue | undefined): void {
    profile.profiledValueCount++;
    if (countedValue !== undefined) {
        countedValue.count++;
        profile.repeatedTypeKeys.add(countedValue.typeKey);
        if (countedValue.readingValues === undefined) countedValue.readingValues = addValueReadings(profile, [], trimmedValue, countedValue.classification);
        else addReadingValues(countedValue.readingValues);
        return;
    }
    extendRange(establishRange(profile.sizeRanges, classification.typeKey), trimmedValue.length);
    sampleValue(profile, trimmedValue, classification.typeKey);
    addValueReadings(profile, undefined, trimmedValue, classification);
    if (isValueKept(profile)) {
        countValue(profile, trimmedValue, classification);
    } else {
        profile.hasUnkeptValue = true;
        keepPriorValue(profile, trimmedValue, classification);
    }
    if (profile.hasTooManyValues) addDistinctValue(profile, trimmedValue, classification); // A value seen again was added when it was first seen.
}

// Counts a value written the way of a text subtype, such as an email address.
export function profileTextFormatValue(profile: ColumnProfile, textFormatId: string, trimmedValue: string): void {
    extendRange(establishRange(profile.textFormatSizeRanges, textFormatId), trimmedValue.length);
}

export function completeColumnProfile(profile: ColumnProfile, valueCount: number, columnConfig: ColumnAuditConfig): void {
    const sizeRange = selectValidSizeRange(profile, columnConfig);
    columnConfig.validMaxSize = sizeRange.max;
    columnConfig.validMinSize = sizeRange.min;
    columnConfig.validValueCount = valueCount - (columnConfig.invalidValueCount ?? 0);
    completeInvalidValueCounts(profile, columnConfig);
    Object.assign(columnConfig, constructValueDistribution(profile, columnConfig));
    completeSamples(profile, columnConfig);
    completeRanges(profile, columnConfig);
}

// What a column of numbers measures when read with one decimal separator, as completing its profile would set it.
export function constructNumericReading(
    profile: ColumnProfile,
    columnConfig: ColumnAuditConfig,
    decimalSeparatorId: DecimalSeparatorId,
    dataSubtypeId: NumericSubtypeId
): NumericReadingConfig {
    const { decimals, wholeDigits } = selectSeparatorNumericRange(profile, decimalSeparatorId);
    return {
        ...constructValueDistribution(profile, { ...columnConfig, dataSubtypeId, decimalSeparatorId }),
        dataSubtypeId,
        validMaxDecimals: decimals.max,
        validMaxWholeDigits: wholeDigits.max,
        validMinDecimals: decimals.min,
        validMinWholeDigits: wholeDigits.min
    };
}

export function selectNumericRange(profile: ColumnProfile, columnConfig: ColumnAuditConfig): NumericRange {
    return selectSeparatorNumericRange(profile, columnConfig.decimalSeparatorId ?? '.');
}

// The range of the numbers as one separator reads them: those that read one way only, and those only it reads its way.
export function selectSeparatorNumericRange(profile: ColumnProfile, decimalSeparatorId: DecimalSeparatorId): NumericRange {
    const numericRange = constructNumericRange();
    for (const { decimals, hasFractionalValue, wholeDigits } of [profile.sharedNumericRange, profile.numericRanges[decimalSeparatorId]]) {
        joinRange(numericRange.decimals, decimals);
        joinRange(numericRange.wholeDigits, wholeDigits);
        numericRange.hasFractionalValue ||= hasFractionalValue;
    }
    return numericRange;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Each reading of numbers and dates samples its own values, and a value that reads one way only is sampled by both
// readings of its kind, so each sample is drawn from every value of its reading in the order they came.
function constructReadingSamples(): Partial<Record<ValueReadingId, ValueSample[]>> {
    const dateSamples: Record<DateOrderId, ValueSample> = { dayFirst: constructValueSample(), monthFirst: constructValueSample() };
    const numberSamples: Record<DecimalSeparatorId, ValueSample> = { ',': constructValueSample(), '.': constructValueSample() };
    return {
        date: [dateSamples.dayFirst, dateSamples.monthFirst],
        'date:dayFirst': [dateSamples.dayFirst],
        'date:monthFirst': [dateSamples.monthFirst],
        number: [numberSamples[','], numberSamples['.']],
        'number:,': [numberSamples[',']],
        'number:.': [numberSamples['.']]
    };
}

function joinRange(range: ValueRange<number>, otherRange: ValueRange<number>): void {
    if (otherRange.min !== undefined) extendRange(range, otherRange.min);
    if (otherRange.max !== undefined) extendRange(range, otherRange.max);
}

function constructRange<T>(): ValueRange<T> {
    return { max: undefined, min: undefined };
}

function constructNumericRange(): NumericRange {
    return { decimals: constructRange(), hasFractionalValue: false, wholeDigits: constructRange() };
}

function establishRange(ranges: Map<string, ValueRange<number>>, key: string): ValueRange<number> {
    let range = ranges.get(key);
    if (range === undefined) {
        range = constructRange();
        ranges.set(key, range);
    }
    return range;
}

// The sizes of the values that fit the column's type. A text subtype fits only the values written its way, and plain
// text fits every value.
function selectValidSizeRange(profile: ColumnProfile, columnConfig: ColumnAuditConfig): ValueRange<number> {
    const { dataSubtypeId, dataTypeId } = columnConfig;
    if (dataTypeId === 'string' && isTextFormatId(dataSubtypeId)) return profile.textFormatSizeRanges.get(dataSubtypeId) ?? constructRange();
    const sizeRange = constructRange<number>();
    for (const [typeKey, range] of profile.sizeRanges) {
        if (!isFitTypeKey(typeKey, dataTypeId)) continue;
        if (range.min !== undefined) extendRange(sizeRange, range.min);
        if (range.max !== undefined) extendRange(sizeRange, range.max);
    }
    return sizeRange;
}

function extendRange<T extends bigint | number | string>(range: ValueRange<T>, value: T): void {
    if (range.max === undefined || value > range.max) range.max = value;
    if (range.min === undefined || value < range.min) range.min = value;
}

// A value is kept while the column still keeps values and has room. While every value has been kept the counts are
// exact, however many values there are. The first value not kept makes them partial, and they are then reported as
// estimates.
function isValueKept(profile: ColumnProfile): boolean {
    return profile.isKeepingValues && profile.isAddingValues && profile.valueCounts.size < MAX_KEPT_VALUE_COUNT;
}

// The column repeats too few of its values for keeping more to pay, but a few may still stand out, such as a zero
// that is a tenth of an otherwise varied column. Those are kept, so they can be listed as its most frequent, and the
// rest are dropped. When none stands out the column keeps nothing and looks nothing up.
function dropRareValues(profile: ColumnProfile): void {
    const minCount = Math.max(2, profile.profiledValueCount * MIN_FREQUENT_VALUE_SHARE);
    for (const [key, { count }] of profile.valueCounts) if (count < minCount) profile.valueCounts.delete(key);
    profile.hasUnkeptValue = true;
    profile.isAddingValues = false;
    profile.isKeepingValues = profile.valueCounts.size > 0;
    profile.keptValueLengths = 0;
    for (const key of profile.valueCounts.keys()) profile.keptValueLengths |= 1 << Math.min(key.length, MAX_LENGTH_BIT);
}

// A number or date is added by the value it stands for, as the exact counts take it, and anything else by its text. A
// number too large to be exact is added by its text, because its value as a number would be shared with its
// neighbours.
function addDistinctValue(profile: ColumnProfile, value: string, { numericMeasure, temporalResult, typeKey }: ValueClassification): void {
    let sketch = profile.distinctSketches.get(typeKey);
    if (sketch === undefined) {
        sketch = constructDistinctSketch();
        profile.distinctSketches.set(typeKey, sketch);
    }
    if (typeof numericMeasure?.numericValue === 'number') addSketchValue(sketch, numericMeasure.numericValue);
    else addSketchValue(sketch, numericMeasure === undefined && temporalResult !== undefined ? temporalResult.inferredValue.getTime() : value);
}

// Remembers a value that is not kept until the next one that is not, because a file in order of a column has each of
// its values many times running, and the column would otherwise classify every one of them. The same object is used
// each time, so remembering costs a column whose values are all different next to nothing.
function keepPriorValue(profile: ColumnProfile, trimmedValue: string, classification: ValueClassification): void {
    profile.priorValue = trimmedValue;
    if (profile.priorCountedValue === undefined) {
        profile.priorCountedValue = { classification, count: 1, readingValues: undefined, typeKey: classification.typeKey };
        return;
    }
    profile.priorCountedValue.classification = classification;
    profile.priorCountedValue.count = 1;
    profile.priorCountedValue.readingValues = undefined;
    profile.priorCountedValue.typeKey = classification.typeKey;
}

// Only a value that is to be kept and was not found by 'findCountedValue' comes here. A long value can still have been
// counted, under its hash. Past the limit the column also starts its estimate of the distinct values, in case it comes
// to hold more values than it keeps.
function countValue(profile: ColumnProfile, trimmedValue: string, classification: ValueClassification): void {
    const isHashed = trimmedValue.length > MAX_COUNTED_VALUE_SIZE;
    const key = isHashed ? `${HASHED_VALUE_KEY_MARK}${String(hashText(trimmedValue))}` : trimmedValue;
    const hashedValue = isHashed ? profile.valueCounts.get(key) : undefined;
    if (hashedValue !== undefined) {
        hashedValue.count++;
        profile.repeatedTypeKeys.add(hashedValue.typeKey);
        return;
    }
    if (!profile.hasTooManyValues && profile.valueCounts.size >= MAX_COUNTED_VALUE_COUNT) {
        profile.hasTooManyValues = true;
        for (const [keptKey, keptValue] of profile.valueCounts) addDistinctValue(profile, keptKey, keptValue.classification); // The estimate starts with the values counted so far.
    }
    profile.valueCounts.set(key, { classification, count: 1, readingValues: undefined, typeKey: classification.typeKey });
}

// Adds a value to every reading it has: as text, then as a number or a date. Gives 'readingValues' back, filled when
// it is a list.
function addValueReadings<T extends ReadingValue[] | undefined>(profile: ColumnProfile, readingValues: T, trimmedValue: string, classification: ValueClassification): T {
    addReadingValue(profile, readingValues, 'text', trimmedValue, trimmedValue);
    if (classification.numericMeasure !== undefined) addNumericReadingValues(profile, readingValues, trimmedValue, classification.numericMeasure, classification.isAmbiguous);
    if (classification.temporalResult !== undefined) addTemporalReadingValues(profile, readingValues, trimmedValue, classification.temporalResult, classification.isAmbiguous);
    return readingValues;
}

function addReadingValues(readingValues: ReadingValue[]): void {
    for (const { listedValue, reading, sortValue, valueSamples } of readingValues) addToReading(reading, listedValue, sortValue, valueSamples);
}

// A reading with samples kept apart shares its counts with another reading, and each of the two samples every value.
function addToReading(reading: ValueReading, listedValue: ListedValue, sortValue: number | string, valueSamples: ValueSample[] | undefined): void {
    addEdgeValue(reading.edges, listedValue, sortValue);
    if (typeof sortValue !== 'number') return;
    if (valueSamples === undefined) {
        addHistogramValue(reading.histogram, sortValue);
        return;
    }
    addCountedValue(reading.histogram, sortValue);
    for (const valueSample of valueSamples) addSampledValue(valueSample, sortValue);
}

// Adds a value to one of its column's readings, and to 'readingValues' when it is a list, so the value adds to the same
// reading when it is seen again.
function addReadingValue(profile: ColumnProfile, readingValues: ReadingValue[] | undefined, readingId: ValueReadingId, listedValue: ListedValue, sortValue: number | string): void {
    let reading = profile.valueReadings.get(readingId);
    if (reading === undefined) {
        reading = { edges: constructValueEdges(), histogram: constructValueHistogram(readingId.startsWith('date') || readingId === 'time') };
        profile.valueReadings.set(readingId, reading);
    }
    const valueSamples = profile.readingSamples[readingId];
    // A kept value is listed by its label from the start, because a column of few values lists every one of them, and
    // would otherwise write a number as text each time it is seen again.
    const keptListedValue = readingValues === undefined || typeof listedValue === 'string' ? listedValue : String(listedValue);
    readingValues?.push({ listedValue: keptListedValue, reading, sortValue, valueSamples });
    addToReading(reading, keptListedValue, sortValue, valueSamples);
}

// A 53-bit hash (cyrb53), so two different long values share a key about once in 10^15 pairs.
function hashText(text: string): number {
    let first = 0xde_ad_be_ef;
    let second = 0x41_c6_ce_57;
    for (let index = 0; index < text.length; index++) {
        const code = text.codePointAt(index) ?? 0;
        first = Math.imul(first ^ code, 2_654_435_761);
        second = Math.imul(second ^ code, 1_597_334_677);
    }
    first = Math.imul(first ^ (first >>> 16), 2_246_822_507) ^ Math.imul(second ^ (second >>> 13), 3_266_489_909);
    second = Math.imul(second ^ (second >>> 16), 2_246_822_507) ^ Math.imul(first ^ (first >>> 13), 3_266_489_909);
    return 4_294_967_296 * (2_097_151 & second) + (first >>> 0);
}

function sampleValue(profile: ColumnProfile, trimmedValue: string, typeKey: string): void {
    if (profile.fullSampleTypeKeys.has(typeKey)) return;
    const samples = (profile.samples[typeKey] ??= {});
    const sampleCount = Object.keys(samples).length;
    if (sampleCount >= SAMPLE_VALUE_COUNT) profile.fullSampleTypeKeys.add(typeKey);
    else if (trimmedValue.length <= MAX_COUNTED_VALUE_SIZE) samples[trimmedValue] = typeKey;
}

function extendNumericRange(range: NumericRange, measure: NumericMeasure): void {
    extendRange(range.decimals, measure.decimalPlaces);
    extendRange(range.wholeDigits, measure.wholeDigitCount);
    if (typeof measure.numericValue === 'number' && measure.numericValue % 1 !== 0) range.hasFractionalValue = true;
}

// A value with one reading is counted once, for both separators. An ambiguous one counts once for each way of reading
// it. The ranges are extended only for a value not counted before, because one seen again would leave them as they are.
function addNumericReadingValues(profile: ColumnProfile, readingValues: ReadingValue[] | undefined, trimmedValue: string, measure: NumericMeasure, isAmbiguous: boolean): void {
    if (!isAmbiguous) {
        const sortValue = Number(measure.numericValue);
        extendNumericRange(profile.sharedNumericRange, measure);
        profile.firstNumbers[','] ??= sortValue;
        profile.firstNumbers['.'] ??= sortValue;
        addReadingValue(profile, readingValues, 'number', measure.numericValue, sortValue);
        return;
    }
    for (const decimalSeparatorId of DECIMAL_SEPARATOR_IDS) {
        const separatorMeasure = measureNumericValue(trimmedValue, decimalSeparatorId);
        if (separatorMeasure === null) continue;
        const sortValue = Number(separatorMeasure.numericValue);
        extendNumericRange(profile.numericRanges[decimalSeparatorId], separatorMeasure);
        profile.firstNumbers[decimalSeparatorId] ??= sortValue;
        addReadingValue(profile, readingValues, NUMBER_READING_IDS[decimalSeparatorId], separatorMeasure.numericValue, sortValue);
    }
}

function addTemporalReadingValues(
    profile: ColumnProfile,
    readingValues: ReadingValue[] | undefined,
    trimmedValue: string,
    temporalResult: TemporalInferenceResult,
    isAmbiguous: boolean
): void {
    const milliseconds = temporalResult.inferredValue.getTime();
    if (temporalResult.dataSubtypeId === 'time') {
        addReadingValue(profile, readingValues, 'time', milliseconds, milliseconds);
        return;
    }
    if (!isAmbiguous) {
        addReadingValue(profile, readingValues, 'date', milliseconds, milliseconds);
        return;
    }
    const dayFirstResult = readDayFirstTemporalValue(trimmedValue);
    addReadingValue(profile, readingValues, 'date:monthFirst', milliseconds, milliseconds);
    if (dayFirstResult === null) return;
    const dayFirstMilliseconds = dayFirstResult.inferredValue.getTime();
    addReadingValue(profile, readingValues, 'date:dayFirst', dayFirstMilliseconds, dayFirstMilliseconds);
}

// Once a value has not been kept the counts are partial, so the list is empty. Until then, the values that do not fit
// are listed apart from the valid ones, so a value that does not fit is never shown as one that does.
function completeInvalidValueCounts({ hasUnkeptValue, valueCounts }: ColumnProfile, columnConfig: ColumnAuditConfig): void {
    if (hasUnkeptValue) {
        columnConfig.invalidFrequentValues = {};
        return;
    }
    const invalidCounts = valueCounts
        .entries()
        .filter(([key, { typeKey }]) => !isFitValue(key, typeKey, columnConfig))
        .map(([key, { count }]): [string, number] => [key, count])
        .toArray();
    columnConfig.invalidDistinctValueCount = invalidCounts.length;
    columnConfig.invalidFrequentValues = selectListedValues(invalidCounts.filter(([key]) => isShownValue(key))).frequentValues;
}

// Once a value has not been kept the counts are partial, so only what can still be proved is kept: a repeat of a valid
// value means not unique. A number or date is counted by the value it stands for, so '1' and '1.0' are one value, and
// '1,5' is 1.5 or 15 depending on the decimal separator.
function constructValidValueCounts(profile: ColumnProfile, columnConfig: ColumnAuditConfig): ValidValueCountConfig {
    const { hasUnkeptValue, repeatedTypeKeys, valueCounts } = profile;
    const validCounts = new Map<string, number>();
    for (const [key, { count, typeKey }] of valueCounts) {
        if (!isFitValue(key, typeKey, columnConfig)) continue;
        const valueLabel = readValueLabel(key, columnConfig) ?? key;
        validCounts.set(valueLabel, (validCounts.get(valueLabel) ?? 0) + count);
    }
    if (hasUnkeptValue) {
        // The values still kept have exact counts, but a value that came once the column kept no more is not among
        // them, so the most frequent of those kept may not be the most frequent of all.
        const repeatedCounts = validCounts
            .entries()
            .filter(([key, count]) => count > 1 && isShownValue(key))
            .toArray();
        const hasRepeatedValue = repeatedTypeKeys.values().some((typeKey) => isFitTypeKey(typeKey, columnConfig.dataTypeId));
        return {
            validCountsAreEstimated: true,
            validDistinctValueCount: estimateValidDistinctCount(profile, columnConfig),
            validFrequentValues: selectListedValues(repeatedCounts).frequentValues,
            validIsUnique: hasRepeatedValue ? false : undefined,
            validLeastFrequentValues: {},
            validSingleValueCount: undefined
        };
    }
    const listedValues = selectListedValues(
        validCounts
            .entries()
            .filter(([key]) => isShownValue(key))
            .toArray()
    );
    return {
        validDistinctValueCount: validCounts.size,
        validFrequentValues: listedValues.frequentValues,
        validIsUnique: validCounts.size > 0 && validCounts.values().every((count) => count === 1),
        validLeastFrequentValues: listedValues.leastFrequentValues,
        validSingleValueCount: validCounts
            .values()
            .filter((count) => count === 1)
            .toArray().length
    };
}

// The distinct values that fit the column's type. A column whose values were read as another type than it settled on,
// such as whole numbers that are all compact dates, takes every value.
function estimateValidDistinctCount({ distinctSketches }: ColumnProfile, { dataTypeId }: ColumnAuditConfig): number {
    const fitSketches = distinctSketches
        .entries()
        .filter(([typeKey]) => isFitTypeKey(typeKey, dataTypeId))
        .map(([, sketch]) => sketch)
        .toArray();
    return estimateDistinctCount(fitSketches.length > 0 ? fitSketches : distinctSketches.values().toArray());
}

// The value a number or date stands for, written one way, as the column reads it. Undefined for anything else.
function readValueLabel(trimmedValue: string, columnConfig: ColumnAuditConfig): string | undefined {
    const classification = classifyValue(trimmedValue);
    if (classification === undefined) return undefined;
    if (columnConfig.dataTypeId === 'numeric' && classification.numericMeasure !== undefined) {
        const measure = classification.isAmbiguous ? measureNumericValue(trimmedValue, columnConfig.decimalSeparatorId ?? '.') : classification.numericMeasure;
        return measure?.numericValue.toString();
    }
    if (columnConfig.dataTypeId === 'temporal' && classification.temporalResult !== undefined) {
        const isDayFirst = classification.isAmbiguous && columnConfig.dateOrderId === 'dayFirst' && classification.temporalResult.dataSubtypeId !== 'time';
        const temporalResult = isDayFirst ? readDayFirstTemporalValue(trimmedValue) : classification.temporalResult;
        return temporalResult === null ? undefined : formatTemporalValue(temporalResult.inferredValue.getTime(), columnConfig);
    }
    return undefined;
}

// The lowest and highest values, and for numbers, dates and times how many fall in each range, all from the reading
// the column settled on. Text edges can hold values that do not fit a text subtype, so those are left out.
// How the valid values spread, as the column reads them with its decimal separator or date order. The figures for a
// reading the user can choose are built the same way, so choosing it shows them without the item being read again.
export function constructValueDistribution(profile: ColumnProfile, columnConfig: ColumnAuditConfig): ValueDistributionConfig {
    const valueCounts = constructValidValueCounts(profile, columnConfig);
    const valueRange = constructValueRange(profile, columnConfig);
    const hasRepeatedEdgeValue = [...(valueRange.validLowestValues ?? []), ...(valueRange.validHighestValues ?? [])].some(([, count]) => count > 1);
    if (hasRepeatedEdgeValue && profile.hasUnkeptValue) valueCounts.validIsUnique = false; // With partial counts, a repeat at either end still proves the valid values are not unique.
    return { ...valueCounts, ...valueRange };
}

// The lowest and highest values, and for numbers, dates and times how many fall in each range.
function constructValueRange(profile: ColumnProfile, columnConfig: ColumnAuditConfig): ValueRangeConfig {
    const readingId = selectValueReadingId(columnConfig);
    const reading = resolveValueReading(profile, readingId);
    if (reading === undefined) return {};
    const isTemporal = columnConfig.dataTypeId === 'temporal';
    const formatLabel = (label: string): string => (isTemporal ? (formatTemporalValue(Number(label), columnConfig) ?? label) : label);
    const isKept = (label: string): boolean => readingId !== 'text' || isFitValue(label, classifyValue(label)?.typeKey ?? '', columnConfig);
    const edges = {
        validHighestValues: listEdgeValues(
            reading.edges.highest.filter((value) => isKept(value.label)),
            formatLabel
        ),
        validLowestValues: listEdgeValues(
            reading.edges.lowest.filter((value) => isKept(value.label)),
            formatLabel
        )
    };
    if (readingId === 'text') return edges;
    const formatBinValue = (value: number): string => (isTemporal ? (formatTemporalValue(Math.round(value), columnConfig) ?? String(value)) : String(value));
    const { bins, outliers, scaleId } = listHistogramBins(reading.histogram, determineMinimumBinWidth(profile, columnConfig));
    return {
        ...edges,
        validValueBinOutliers: outliers,
        validValueBins: bins.map(({ count, lowerValue, upperValue }) => ({ count, lowerValue: formatBinValue(lowerValue), upperValue: formatBinValue(upperValue) })),
        validValueBinScaleId: scaleId === 'log' ? 'log' : undefined // Absent for equal ranges, as in audits made before the log scale.
    };
}

// The figures of one reading. A reading of numbers or dates joins the values every reading reads alike with those only
// it reads its way, once, because the figures are asked for more than once as a column completes.
function resolveValueReading(profile: ColumnProfile, readingId: ValueReadingId): ValueReading | undefined {
    const sharedReadingId = SHARED_READING_IDS[readingId];
    const valueSample = profile.readingSamples[readingId]?.[0];
    if (sharedReadingId === undefined || valueSample === undefined) return profile.valueReadings.get(readingId);
    if (profile.mergedReadings.has(readingId)) return profile.mergedReadings.get(readingId);

    const sharedReading = profile.valueReadings.get(sharedReadingId);
    const ownReading = profile.valueReadings.get(readingId);
    const decimalSeparatorId = READING_SEPARATOR_IDS[readingId];
    const firstValue = decimalSeparatorId === undefined ? undefined : profile.firstNumbers[decimalSeparatorId];
    const reading =
        sharedReading === undefined && ownReading === undefined
            ? undefined
            : {
                  edges: mergeValueEdges(sharedReading?.edges, ownReading?.edges),
                  histogram: mergeValueHistograms(sharedReading?.histogram, ownReading?.histogram, valueSample, firstValue)
              };
    profile.mergedReadings.set(readingId, reading);
    return reading;
}

// No range is narrower than the values can differ by: one in the last decimal place of a number, or a day for a date.
function determineMinimumBinWidth(profile: ColumnProfile, columnConfig: ColumnAuditConfig): number {
    if (columnConfig.dataTypeId === 'temporal') return columnConfig.dataSubtypeId === 'date' ? DAY_MILLISECONDS : 0;
    const maxDecimals = selectNumericRange(profile, columnConfig).decimals.max;
    return maxDecimals === undefined ? 0 : 10 ** -maxDecimals;
}

function selectValueReadingId({ dataSubtypeId, dataTypeId, dateOrderId = 'monthFirst', decimalSeparatorId = '.' }: ColumnAuditConfig): ValueReadingId {
    if (dataTypeId === 'numeric') return `number:${decimalSeparatorId}`;
    if (dataTypeId === 'temporal') return dataSubtypeId === 'time' ? 'time' : `date:${dateOrderId}`;
    return 'text';
}

// Plain text fits every value. A text subtype, such as email, fits only the values written its way. Any other type fits
// the values read as that type.
// Plain text fits every value, so any type key fits a text column.
function isFitTypeKey(typeKey: string, dataTypeId: ColumnAuditConfig['dataTypeId']): boolean {
    return dataTypeId === 'string' || typeKey === dataTypeId || typeKey.startsWith(`${dataTypeId}.`);
}

function isFitValue(value: string, typeKey: string, { dataSubtypeId, dataTypeId }: ColumnAuditConfig): boolean {
    return dataTypeId === 'string' ? !isTextFormatId(dataSubtypeId) || isTextFormatValue(value, dataSubtypeId) : typeKey === dataTypeId || typeKey.startsWith(`${dataTypeId}.`);
}

// A value counted by its hash means nothing to the user, so it is left out of the lists.
function isShownValue(key: string): boolean {
    return !key.startsWith(HASHED_VALUE_KEY_MARK);
}

// The most frequent values, then the least frequent of the rest, so the two lists never share a value. Values with the
// same count are taken in sort order, so an audit picks the same ones every time.
export function selectListedValues(counts: [string, number][]): { frequentValues: Record<string, number>; leastFrequentValues: Record<string, number> } {
    const sortedCounts = counts.toSorted(([leftValue, leftCount], [rightValue, rightCount]) => rightCount - leftCount || compareValues(leftValue, rightValue));
    const leastSortedCounts = sortedCounts
        .slice(LISTED_VALUE_COUNT)
        .toSorted(([leftValue, leftCount], [rightValue, rightCount]) => leftCount - rightCount || compareValues(leftValue, rightValue));
    return {
        frequentValues: Object.fromEntries(sortedCounts.slice(0, LISTED_VALUE_COUNT)),
        leastFrequentValues: Object.fromEntries(leastSortedCounts.slice(0, LISTED_VALUE_COUNT))
    };
}

// By code point, not by language, so the choice does not depend on where the audit runs.
function compareValues(leftValue: string, rightValue: string): number {
    if (leftValue === rightValue) return 0;
    return leftValue < rightValue ? -1 : 1;
}

// Plain text fits every value, so a plain text column has no invalid samples. A text subtype, such as email, fits only
// the values written its way.
function completeSamples({ samples }: ColumnProfile, columnConfig: ColumnAuditConfig): void {
    const isTextColumn = columnConfig.dataTypeId === 'string';
    const { dataSubtypeId } = columnConfig;
    if (isTextColumn && isTextFormatId(dataSubtypeId)) {
        for (const typeSamples of Object.values(samples)) {
            for (const [sampleValue, typeKey] of Object.entries(typeSamples)) {
                if (!isTextFormatValue(sampleValue, dataSubtypeId)) columnConfig.invalidValues[sampleValue] = typeKey;
            }
        }
        return;
    }
    for (const [typeKey, typeSamples] of Object.entries(samples)) {
        const isFit = isTextColumn || typeKey === columnConfig.dataTypeId || typeKey.startsWith(`${columnConfig.dataTypeId}.`);
        if (!isFit) Object.assign(columnConfig.invalidValues, typeSamples);
    }
}

function completeRanges(profile: ColumnProfile, columnConfig: ColumnAuditConfig): void {
    if (columnConfig.dataTypeId !== 'numeric') return;
    const { decimals, wholeDigits } = selectNumericRange(profile, columnConfig);
    columnConfig.validMaxDecimals = decimals.max;
    columnConfig.validMaxWholeDigits = wholeDigits.max;
    columnConfig.validMinDecimals = decimals.min;
    columnConfig.validMinWholeDigits = wholeDigits.min;
}

function formatTemporalValue(milliseconds: number | undefined, { dataSubtypeId }: ColumnAuditConfig): string | undefined {
    if (milliseconds === undefined) return undefined;
    const isoText = new Date(milliseconds).toISOString();
    if (dataSubtypeId === 'date') return isoText.slice(0, 10);
    return dataSubtypeId === 'time' ? isoText.slice(11, 23) : isoText;
}
