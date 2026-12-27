// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The lowest and highest values seen, each with how often. A value only joins while it is beyond the furthest one kept,
// and that limit only moves inward, so a value that drops out can never come back and every count kept is exact.
export interface ValueEdges {
    highest: EdgeValue[]; // Highest first.
    highestLimit: SortValue | undefined; // The furthest value kept, once the list is full, so a value inside it is turned away with one comparison.
    lowest: EdgeValue[]; // Lowest first.
    lowestLimit: SortValue | undefined;
}

// What values are put in order by: a number or a time as it is, and text by its characters.
type SortValue = number | string;

// What a value is listed as among the lowest and highest: text as it is, and a number or a time by its digits.
export type ListedValue = bigint | number | string;

export interface EdgeValue {
    count: number;
    label: string; // The value as it is listed, which is also what makes two values the same one.
    sortValue: number | string;
}

// Counts of values on a grid of round steps, built as values arrive, so the whole column never has to be held. Numbers
// step by a power of ten, and dates and times by a calendar unit. The grid starts fine and coarsens whenever the values
// span too many steps, and each coarser step holds whole finer ones, so every count stays exact. The ranges shown are
// whole groups of steps, so their edges are round too. A sample of the values, kept at random, shows where most of them
// lie when a few far from the rest would stretch the ranges until nearly every value fell in one.
export interface ValueHistogram {
    counts: number[]; // By step, counted from zero or from 1970. The steps counted never span as many places as the list has, so a step's place is its last few bits, and no two steps share one.
    firstStep: number; // The lowest and highest steps counted, which the counts are read between.
    isTemporal: boolean;
    lastStep: number;
    level: number; // For numbers, the step's power of ten. For dates and times, an index into 'TEMPORAL_UNITS', then years, decades and so on.
    magnitudeCounts: MagnitudeCounts; // Every number counted by its power of ten, for a log scale. Few enough to keep exactly.
    maximum: number | undefined;
    minimum: number | undefined;
    randomState: number; // Seeded the same for every column, so an audit of the same values always keeps the same sample.
    sample: number[];
    valueCount: number;
}

// Values kept at random. A histogram keeps its own, except where two readings of a column share the counts of the
// values they read alike, when each reading keeps its sample apart.
export interface ValueSample {
    randomState: number;
    sample: number[];
    valueCount: number;
}

// The ranges, and when they leave out the values far from the rest, how many lie below and above them.
export interface HistogramBins {
    bins: { count: number; lowerValue: number; upperValue: number }[];
    outliers: { aboveCount: number; belowCount: number; isEstimated: boolean } | undefined;
    scaleId: 'linear' | 'log';
}

// How many numbers lie in each power of ten, keyed by its exponent: 1 to 9 under 0, 10 to 99 under 1.
interface MagnitudeCounts {
    negative: Map<number, number>; // By the exponent of the number's size, so -10 to -99 is under 1.
    positive: Map<number, number>;
    priorExponent: number; // The power of ten of the number counted last, where the search for the next one starts, because most of a column's numbers are of a similar size.
    zeroCount: number;
}

// A range of round width: a number of steps of one grid level.
interface BinWidth {
    level: number;
    stepCount: number;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

export const DAY_MILLISECONDS = 86_400_000;
const EDGE_VALUE_COUNT = 20; // Values kept at each end.
const STEP_PLACE_COUNT = 1024; // Places for the counts of steps, more than 'MAX_STEP_SPAN' and a power of two, so a step's place is its last ten bits.
const STEP_PLACE_MASK = STEP_PLACE_COUNT - 1;
const MAX_STEP_SPAN = 1000; // The most steps the values may span before the grid coarsens, which bounds the counts kept.
const FIRST_LEVEL_DIGITS = 12; // How much finer than the first value the first numeric steps are.
const SNAP_TOLERANCE = 8 * Number.EPSILON; // A value this close to a step's edge is on it, so rounding error cannot move it into the step below.
const MAX_BIN_COUNT = 20; // The most ranges an audit reports.
const MAX_LEVEL_COUNT = 400; // More powers of ten than a number can span, so the search for a width always ends.
const NICE_MULTIPLES = [1, 2, 5]; // Round widths are these times a power of ten.
const SAMPLE_SIZE = 4000; // Values kept at random: enough to place the middle of a column closely, and few enough to hold for every column.
const SAMPLE_SEED = 0x9e_37_79_b9;
const OUTLIER_SHARE = 0.01; // The share of values at each end that can be set apart from the ranges.
const OUTLIER_SPAN_RATIO = 10; // How many times wider than the middle 98% the whole spread must be before its far values are set apart.
const LOG_SCALE_CROWDED_SHARE = 0.8; // The share of the values in the fullest of the equal ranges above which they say too little.
const LOG_SCALE_MIN_POWER_COUNT = 4; // The fewest powers of ten the values must span before a log scale says more than equal ranges.
const MIN_POWER_OF_TEN = -324; // The power at which ten to it first comes to zero, below every number.
const MAX_POWER_OF_TEN = 309; // The power at which ten to it first comes to infinity, above every number.
const POWERS_OF_TEN = Array.from({ length: MAX_POWER_OF_TEN - MIN_POWER_OF_TEN + 1 }, (_, index) => 10 ** (index + MIN_POWER_OF_TEN));
const DAYS_FROM_YEAR_ZERO_MARCH = 719_468; // Days from 1 March of year 0 to 1 January 1970.
const DAYS_PER_ERA = 146_097; // Days in 400 years, after which the calendar repeats.
const YEAR_LEVEL = 6; // The level of years, after the units in 'TEMPORAL_UNITS'. Each level above is ten times the one below.
const YEAR_MILLISECONDS = 365.2425 * DAY_MILLISECONDS; // On average, for choosing a width.
const TEMPORAL_UNITS = [
    { milliseconds: 1, multiples: [1, 2, 5, 10, 20, 50, 100, 200, 500] },
    { milliseconds: 1000, multiples: [1, 2, 5, 10, 15, 30] },
    { milliseconds: 60_000, multiples: [1, 2, 5, 10, 15, 30] },
    { milliseconds: 3_600_000, multiples: [1, 2, 3, 6, 12] },
    { milliseconds: DAY_MILLISECONDS, multiples: [1, 2] },
    { milliseconds: YEAR_MILLISECONDS / 12, multiples: [1, 2, 3, 6] } // Months, by their average length.
] as const;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function constructValueEdges(): ValueEdges {
    return { highest: [], highestLimit: undefined, lowest: [], lowestLimit: undefined };
}

// A value's label is only made once the value is known to lie at an end, because writing a number as text costs more
// than everything else here, and most values lie between the ends.
export function addEdgeValue(edges: ValueEdges, value: ListedValue, sortValue: number | string): void {
    if (typeof sortValue === 'number') addNumberEdgeValue(edges, value, sortValue);
    else addTextEdgeValue(edges, value, sortValue);
}

// Numbers and text are compared in functions of their own, because a comparison that only ever meets one type runs
// several times faster than one that meets both, and every value of a file is compared here.
function addNumberEdgeValue(edges: ValueEdges, value: ListedValue, sortValue: number): void {
    const { highestLimit, lowestLimit } = edges;
    if (typeof lowestLimit !== 'number' || lowestLimit >= sortValue) edges.lowestLimit = addToEdge(edges.lowest, value, sortValue, isLower);
    if (typeof highestLimit !== 'number' || highestLimit <= sortValue) edges.highestLimit = addToEdge(edges.highest, value, sortValue, isHigher);
}

function addTextEdgeValue(edges: ValueEdges, value: ListedValue, sortValue: string): void {
    const { highestLimit, lowestLimit } = edges;
    if (typeof lowestLimit !== 'string' || lowestLimit >= sortValue) edges.lowestLimit = addToEdge(edges.lowest, value, sortValue, isLower);
    if (typeof highestLimit !== 'string' || highestLimit <= sortValue) edges.highestLimit = addToEdge(edges.highest, value, sortValue, isHigher);
}

export function listEdgeValues(values: EdgeValue[], formatLabel: (label: string) => string): [string, number][] {
    return values.map(({ count, label }) => [formatLabel(label), count]);
}

export function constructValueHistogram(isTemporal: boolean): ValueHistogram {
    return {
        counts: Array.from({ length: STEP_PLACE_COUNT }, () => 0),
        firstStep: Infinity,
        isTemporal,
        lastStep: -Infinity,
        level: 0,
        magnitudeCounts: { negative: new Map(), positive: new Map(), priorExponent: 0, zeroCount: 0 },
        maximum: undefined,
        minimum: undefined,
        randomState: SAMPLE_SEED,
        sample: [],
        valueCount: 0
    };
}

export function constructValueSample(): ValueSample {
    return { randomState: SAMPLE_SEED, sample: [], valueCount: 0 };
}

export function addSampledValue(valueSample: ValueSample, value: number): void {
    if (!Number.isFinite(value)) return;
    valueSample.valueCount++;
    addSampleValue(valueSample, value);
}

export function addHistogramValue(histogram: ValueHistogram, value: number): void {
    if (!Number.isFinite(value)) return;
    addCountedValue(histogram, value);
    addSampleValue(histogram, value);
}

// Counts a value without sampling it, for a histogram whose sample is kept apart.
export function addCountedValue(histogram: ValueHistogram, value: number): void {
    if (!Number.isFinite(value)) return;
    if (histogram.minimum === undefined || histogram.maximum === undefined) {
        histogram.level = histogram.isTemporal ? 0 : determineFirstNumericLevel(value);
        histogram.minimum = value;
        histogram.maximum = value;
    } else if (value < histogram.minimum || value > histogram.maximum) {
        histogram.minimum = Math.min(histogram.minimum, value);
        histogram.maximum = Math.max(histogram.maximum, value);
        while (keyStep(histogram, histogram.maximum, histogram.level) - keyStep(histogram, histogram.minimum, histogram.level) >= MAX_STEP_SPAN) coarsenHistogram(histogram);
    }
    histogram.valueCount++;
    addStepCount(histogram, keyStep(histogram, value, histogram.level), 1);
    if (!histogram.isTemporal) addMagnitudeValue(histogram.magnitudeCounts, value);
}

// Joins the lowest and highest values of two sets of values into those of both. Each list holds the furthest values of
// its own set with exact counts, so the furthest of both are among them, and a value in both lists has its counts added.
export function mergeValueEdges(left: ValueEdges | undefined, right: ValueEdges | undefined): ValueEdges {
    return {
        highest: mergeEdgeValues(left?.highest ?? [], right?.highest ?? [], isHigher),
        highestLimit: undefined,
        lowest: mergeEdgeValues(left?.lowest ?? [], right?.lowest ?? [], isLower),
        lowestLimit: undefined
    };
}

// Joins the counts of two sets of values into the histogram one reading of a column would have built from them all:
// the values its readings read alike, counted once, and the values only this reading reads its way. The grid's level
// depends only on the first value counted and on the lowest and highest, so it is found again from those, and each
// set's counts are coarsened to it and added. 'firstValue' is the first number the reading counted, and is not needed
// for dates and times, whose grid always starts at its finest. The sample is the reading's own.
export function mergeValueHistograms(
    left: ValueHistogram | undefined,
    right: ValueHistogram | undefined,
    valueSample: ValueSample,
    firstValue: number | undefined
): ValueHistogram {
    const parts = [left, right].filter((part) => part !== undefined);
    const histogram = constructValueHistogram(parts.some((part) => part.isTemporal));
    histogram.randomState = valueSample.randomState;
    histogram.sample = valueSample.sample;
    const minimums = parts.map((part) => part.minimum).filter((minimum) => minimum !== undefined);
    const maximums = parts.map((part) => part.maximum).filter((maximum) => maximum !== undefined);
    if (minimums.length === 0 || maximums.length === 0) return histogram;
    histogram.minimum = Math.min(...minimums);
    histogram.maximum = Math.max(...maximums);

    histogram.level = firstValue === undefined || histogram.isTemporal ? 0 : determineFirstNumericLevel(firstValue);
    while (keyStep(histogram, histogram.maximum, histogram.level) - keyStep(histogram, histogram.minimum, histogram.level) >= MAX_STEP_SPAN) histogram.level++;
    histogram.level = Math.max(histogram.level, ...parts.map((part) => part.level)); // A set's counts cannot be made finer.
    for (const part of parts) {
        const coarsePart = { ...part };
        while (coarsePart.level < histogram.level) coarsenHistogram(coarsePart);
        for (let step = coarsePart.firstStep; step <= coarsePart.lastStep; step++) addStepCount(histogram, step, coarsePart.counts[step & STEP_PLACE_MASK] ?? 0);
        addCounts(histogram.magnitudeCounts.negative, part.magnitudeCounts.negative);
        addCounts(histogram.magnitudeCounts.positive, part.magnitudeCounts.positive);
        histogram.magnitudeCounts.zeroCount += part.magnitudeCounts.zeroCount;
        histogram.valueCount += part.valueCount;
    }
    return histogram;
}

// About as many ranges as Sturges' rule gives for the number of values, each of a round width no narrower than
// 'minimumWidth', such as one for whole numbers or a day for dates. Ranges between the values that hold none are kept,
// because a gap is part of the shape. When every value is the same, there is one range that starts and ends at it. When
// a few values lie far beyond the rest, the ranges cover only the middle of them, and the others are counted apart.
// Numbers that span many powers of ten, and crowd into one of the equal ranges anyway, get a log scale instead.
export function listHistogramBins(histogram: ValueHistogram, minimumWidth = 0): HistogramBins {
    const { maximum, minimum, valueCount } = histogram;
    if (minimum === undefined || maximum === undefined) return { bins: [], outliers: undefined, scaleId: 'linear' };
    if (minimum === maximum) return { bins: [{ count: valueCount, lowerValue: minimum, upperValue: maximum }], outliers: undefined, scaleId: 'linear' };
    const targetCount = Math.min(MAX_BIN_COUNT, Math.ceil(Math.log2(valueCount)) + 1);
    const middleRange = findMiddleRange(histogram, minimum, maximum);
    const middleBins = middleRange === undefined ? undefined : listMiddleBins(histogram, middleRange, targetCount, minimumWidth);
    const linearBins = middleBins ?? { bins: listGridBins(histogram, minimum, maximum, targetCount, minimumWidth), outliers: undefined, scaleId: 'linear' as const };
    return !histogram.isTemporal && isLogScaleClearer(histogram.magnitudeCounts, linearBins.bins) ? listLogBins(histogram.magnitudeCounts) : linearBins;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Every value, counted exactly from the grid.
function listGridBins(histogram: ValueHistogram, minimum: number, maximum: number, targetCount: number, minimumWidth: number): HistogramBins['bins'] {
    const { counts, firstStep, lastStep } = histogram;
    const goalWidth = Math.max((maximum - minimum) / targetCount, minimumWidth);
    const binWidths = histogram.isTemporal ? listTemporalBinWidths(histogram.level, goalWidth) : listNumericBinWidths(histogram.level, goalWidth);
    for (const width of binWidths) {
        const firstBin = assignBin(histogram, firstStep, width);
        const lastBin = assignBin(histogram, lastStep, width);
        if (lastBin - firstBin + 1 > MAX_BIN_COUNT) continue;
        const binCounts = Array.from({ length: lastBin - firstBin + 1 }, () => 0);
        for (let step = firstStep; step <= lastStep; step++) {
            const index = assignBin(histogram, step, width) - firstBin;
            binCounts[index] = (binCounts[index] ?? 0) + (counts[step & STEP_PLACE_MASK] ?? 0);
        }
        return binCounts.map((count, index) => ({
            count,
            lowerValue: startBin(histogram, firstBin + index, width),
            upperValue: startBin(histogram, firstBin + index + 1, width)
        }));
    }
    return [];
}

// The middle 98% of the values, judged from the sample, when the whole spread is many times wider. Undefined when the
// values are spread evenly enough for every one to share the ranges, as a short column's always are.
function findMiddleRange({ sample }: ValueHistogram, minimum: number, maximum: number): { lower: number; upper: number } | undefined {
    const sortedSample = sample.toSorted((left, right) => left - right);
    const lower = sortedSample[Math.floor((sortedSample.length - 1) * OUTLIER_SHARE)];
    const upper = sortedSample[Math.ceil((sortedSample.length - 1) * (1 - OUTLIER_SHARE))];
    if (lower === undefined || upper === undefined || upper <= lower) return undefined;
    return maximum - minimum > OUTLIER_SPAN_RATIO * (upper - lower) ? { lower, upper } : undefined;
}

// Ranges of round width over the middle values, counted from the sample, with the values beyond them counted apart. The
// sample holds every value of a short column, so its counts are exact. A long column's are scaled up from the sample.
function listMiddleBins(histogram: ValueHistogram, { lower, upper }: { lower: number; upper: number }, targetCount: number, minimumWidth: number): HistogramBins | undefined {
    const { maximum, minimum, sample, valueCount } = histogram;
    const goalWidth = Math.max((upper - lower) / targetCount, minimumWidth);
    const binWidths = histogram.isTemporal ? listTemporalBinWidths(0, goalWidth) : listNumericBinWidths(Math.floor(Math.log10(goalWidth)) - 1, goalWidth);
    const isEstimated = valueCount > sample.length;
    const scaleCount = (count: number): number => (isEstimated ? Math.round((count * valueCount) / sample.length) : count);
    for (const width of binWidths) {
        const firstBin = assignValueBin(histogram, lower, width);
        const lastBin = assignValueBin(histogram, upper, width);
        if (lastBin - firstBin + 1 > MAX_BIN_COUNT) continue;
        const { aboveCount, belowCount, binCounts } = countSampleBins(histogram, width, firstBin, lastBin);
        const lowerEdge = startValueBin(histogram, firstBin, width);
        const upperEdge = startValueBin(histogram, lastBin + 1, width);
        return {
            bins: binCounts.map((count, index) => ({
                count: scaleCount(count),
                lowerValue: startValueBin(histogram, firstBin + index, width),
                upperValue: startValueBin(histogram, firstBin + index + 1, width)
            })),
            scaleId: 'linear',
            outliers: {
                aboveCount: Math.max(scaleCount(aboveCount), maximum !== undefined && maximum >= upperEdge ? 1 : 0), // A sample can miss the furthest values, but the maximum shows there is at least one.
                belowCount: Math.max(scaleCount(belowCount), minimum !== undefined && minimum < lowerEdge ? 1 : 0),
                isEstimated
            }
        };
    }
    return undefined;
}

// Equal ranges say little when most values fall in one of them, as when a column mixes small rates with national totals.
// A log scale then shows how many values are in the units, the thousands, the billions and so on.
function isLogScaleClearer({ negative, positive }: MagnitudeCounts, bins: HistogramBins['bins']): boolean {
    if (negative.size + positive.size < LOG_SCALE_MIN_POWER_COUNT) return false;
    const totalCount = bins.reduce((total, bin) => total + bin.count, 0);
    const fullestCount = Math.max(0, ...bins.map((bin) => bin.count));
    return totalCount > 0 && fullestCount / totalCount > LOG_SCALE_CROWDED_SHARE;
}

// One range for each power of ten, or a few together when there are too many to show. The ranges cover the middle 98%
// of the values by size, so a few far larger or far smaller than the rest do not stretch the scale. Larger ones are
// counted apart, positive above the ranges and negative below. Smaller ones join zero in one range around it, such as
// -0.01 to 0.01. Every count is exact. Groups start at a power that is a multiple of their size, such as 1 to 10,000
// then 10,000 to 100 million, so negative and positive numbers share the same edges. Negative numbers come first,
// largest in size first, then the range around zero, then positive numbers. Powers of ten between the values that hold
// none are kept, because a gap is part of the shape.
function listLogBins({ negative, positive, zeroCount }: MagnitudeCounts): HistogramBins {
    const { highestExponent, lowestExponent } = findMiddleExponents(negative, positive);
    const hasSmallerValues = zeroCount > 0 || [...negative.keys(), ...positive.keys()].some((exponent) => exponent < lowestExponent);
    const maximumGroupCount = MAX_BIN_COUNT - (hasSmallerValues ? 1 : 0);
    const highestNegativeExponent = findHighestExponent(negative, highestExponent);
    const highestPositiveExponent = findHighestExponent(positive, highestExponent);
    let powersPerBin = 1;
    while (countGroups(lowestExponent, highestNegativeExponent, powersPerBin) + countGroups(lowestExponent, highestPositiveExponent, powersPerBin) > maximumGroupCount)
        powersPerBin++;
    const firstGroup = Math.floor(lowestExponent / powersPerBin);
    const negativeRanges = countPowerRanges(negative, firstGroup, highestNegativeExponent, powersPerBin);
    const positiveRanges = countPowerRanges(positive, firstGroup, highestPositiveExponent, powersPerBin);
    const smallestEdge = 10 ** (firstGroup * powersPerBin);
    const smallerCount = zeroCount + negativeRanges.smallerCount + positiveRanges.smallerCount;
    const smallerBins =
        smallerCount > 0
            ? [{ count: smallerCount, lowerValue: negativeRanges.smallerCount > 0 ? -smallestEdge : 0, upperValue: positiveRanges.smallerCount > 0 ? smallestEdge : 0 }]
            : [];
    const negativeBins = negativeRanges.bins.map(({ count, lowerValue, upperValue }) => ({ count, lowerValue: -upperValue, upperValue: -lowerValue }));
    const outliers =
        negativeRanges.largerCount + positiveRanges.largerCount > 0
            ? { aboveCount: positiveRanges.largerCount, belowCount: negativeRanges.largerCount, isEstimated: false }
            : undefined;
    return { bins: [...negativeBins.toReversed(), ...smallerBins, ...positiveRanges.bins], outliers, scaleId: 'log' };
}

// The powers of ten that hold the middle 98% of the values by size, counted exactly. An end is left where it is when the
// sizes beyond it reach no more than one power further, because then they stretch the scale too little to set apart.
function findMiddleExponents(negative: Map<number, number>, positive: Map<number, number>): { highestExponent: number; lowestExponent: number } {
    const counts = new Map(negative);
    for (const [exponent, count] of positive) counts.set(exponent, (counts.get(exponent) ?? 0) + count);
    const exponents = counts
        .keys()
        .toArray()
        .toSorted((left, right) => left - right);
    const totalCount = exponents.reduce((total, exponent) => total + (counts.get(exponent) ?? 0), 0);
    let runningCount = 0;
    let lowestExponent: number | undefined;
    let highestExponent: number | undefined;
    for (const exponent of exponents) {
        runningCount += counts.get(exponent) ?? 0;
        if (lowestExponent === undefined && runningCount > totalCount * OUTLIER_SHARE) lowestExponent = exponent;
        if (highestExponent === undefined && runningCount >= totalCount * (1 - OUTLIER_SHARE)) highestExponent = exponent;
    }
    const firstExponent = exponents[0] ?? 0;
    const lastExponent = exponents.at(-1) ?? 0;
    return {
        highestExponent: lastExponent - (highestExponent ?? lastExponent) <= 1 ? lastExponent : (highestExponent ?? lastExponent),
        lowestExponent: (lowestExponent ?? firstExponent) - firstExponent <= 1 ? firstExponent : (lowestExponent ?? firstExponent)
    };
}

// The highest power of one sign's values within the middle, or undefined when none of them reach it.
function findHighestExponent(counts: Map<number, number>, highestExponent: number): number | undefined {
    const exponents = counts
        .keys()
        .filter((exponent) => exponent <= highestExponent)
        .toArray();
    return exponents.length === 0 ? undefined : Math.max(...exponents);
}

function countGroups(lowestExponent: number, highestExponent: number | undefined, powersPerBin: number): number {
    return highestExponent === undefined ? 0 : Math.floor(highestExponent / powersPerBin) - Math.floor(lowestExponent / powersPerBin) + 1;
}

// One sign's ranges of sizes, smallest first, each 'powersPerBin' powers of ten wide, from the shared first group to the
// group of its highest power in the middle. Sizes below the first group and above the last are counted apart.
function countPowerRanges(
    counts: Map<number, number>,
    firstGroup: number,
    highestExponent: number | undefined,
    powersPerBin: number
): { bins: HistogramBins['bins']; largerCount: number; smallerCount: number } {
    const groupCount = highestExponent === undefined ? 0 : Math.floor(highestExponent / powersPerBin) - firstGroup + 1;
    const binCounts = Array.from({ length: groupCount }, () => 0);
    let largerCount = 0;
    let smallerCount = 0;
    for (const [exponent, count] of counts) {
        const index = Math.floor(exponent / powersPerBin) - firstGroup;
        if (index < 0) smallerCount += count;
        else if (index >= groupCount) largerCount += count;
        else binCounts[index] = (binCounts[index] ?? 0) + count;
    }
    const bins = binCounts.map((count, index) => ({
        count,
        lowerValue: 10 ** ((firstGroup + index) * powersPerBin),
        upperValue: 10 ** ((firstGroup + index + 1) * powersPerBin)
    }));
    return { bins, largerCount, smallerCount };
}

function addMagnitudeValue(magnitudeCounts: MagnitudeCounts, value: number): void {
    if (value === 0) {
        magnitudeCounts.zeroCount++;
        return;
    }
    const counts = value < 0 ? magnitudeCounts.negative : magnitudeCounts.positive;
    const exponent = determineExponent(Math.abs(value), magnitudeCounts.priorExponent);
    magnitudeCounts.priorExponent = exponent;
    counts.set(exponent, (counts.get(exponent) ?? 0) + 1);
}

// The power of ten a size lies in: the one it is at least, while less than the next. Found by stepping from
// 'startExponent' through the powers themselves, which is exact where a logarithm can land just off a whole number,
// and takes a step or two when the start is close.
function determineExponent(size: number, startExponent: number): number {
    let exponent = startExponent;
    while (size < (POWERS_OF_TEN[exponent - MIN_POWER_OF_TEN] ?? 0)) exponent--;
    while (size >= (POWERS_OF_TEN[exponent + 1 - MIN_POWER_OF_TEN] ?? Infinity)) exponent++;
    return exponent;
}

// How many of the sample's values fall in each range, and below and above them all.
function countSampleBins(histogram: ValueHistogram, width: BinWidth, firstBin: number, lastBin: number): { aboveCount: number; belowCount: number; binCounts: number[] } {
    const binCounts = Array.from({ length: lastBin - firstBin + 1 }, () => 0);
    let belowCount = 0;
    let aboveCount = 0;
    for (const value of histogram.sample) {
        const bin = assignValueBin(histogram, value, width);
        if (bin < firstBin) belowCount++;
        else if (bin > lastBin) aboveCount++;
        else binCounts[bin - firstBin] = (binCounts[bin - firstBin] ?? 0) + 1;
    }
    return { aboveCount, belowCount, binCounts };
}

// Keeps every value until the sample is full, then each new one in place of a random kept one, at a chance that falls
// as the column grows, so every value is equally likely to be in the sample however long the column is.
function addSampleValue(histogram: ValueSample, value: number): void {
    if (histogram.sample.length < SAMPLE_SIZE) {
        histogram.sample.push(value);
        return;
    }
    const index = Math.floor(nextRandom(histogram) * histogram.valueCount);
    if (index < SAMPLE_SIZE) histogram.sample[index] = value;
}

// A small, fast generator (Mulberry32), seeded, so the sample is the same on every audit of the same values.
function nextRandom(histogram: ValueSample): number {
    histogram.randomState = (histogram.randomState + 0x6d_2b_79_f5) >>> 0;
    let state = histogram.randomState;
    state = Math.imul(state ^ (state >>> 15), state | 1);
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    return ((state ^ (state >>> 14)) >>> 0) / 4_294_967_296;
}

// The range of a round width that holds a value, counted from zero or from 1970.
function assignValueBin(histogram: ValueHistogram, value: number, { level, stepCount }: BinWidth): number {
    if (histogram.isTemporal) return Math.floor(keyStep(histogram, value, level) / stepCount);
    return snapFloor(level < 0 ? (value * 10 ** -level) / stepCount : value / (stepCount * 10 ** level));
}

function startValueBin(histogram: ValueHistogram, bin: number, { level, stepCount }: BinWidth): number {
    if (histogram.isTemporal) return startStep(histogram, bin * stepCount, level);
    return level < 0 ? (bin * stepCount) / 10 ** -level : bin * stepCount * 10 ** level;
}

function addCounts(counts: Map<number, number>, otherCounts: Map<number, number>): void {
    for (const [key, count] of otherCounts) counts.set(key, (counts.get(key) ?? 0) + count);
}

// A value takes its place among those already listed as one arriving later would: after any it ties with.
function mergeEdgeValues(left: EdgeValue[], right: EdgeValue[], isBeyond: (left: number | string, right: number | string) => boolean): EdgeValue[] {
    const values = left.map((edgeValue) => ({ ...edgeValue }));
    for (const rightValue of right) {
        const keptValue = values.find((edgeValue) => edgeValue.label === rightValue.label);
        if (keptValue === undefined) {
            const index = values.findIndex((edgeValue) => isBeyond(rightValue.sortValue, edgeValue.sortValue));
            values.splice(index === -1 ? values.length : index, 0, { ...rightValue });
        } else {
            keptValue.count += rightValue.count;
        }
    }
    return values.slice(0, EDGE_VALUE_COUNT);
}

function isLower(left: number | string, right: number | string): boolean {
    return left < right;
}

function isHigher(left: number | string, right: number | string): boolean {
    return left > right;
}

// 'isBeyond' says whether one value lies further toward this end than another.
// A value inside the limit of a full list never comes here, because it is neither listed nor ever to be. Gives the
// list's limit once the value is in.
function addToEdge(
    values: EdgeValue[],
    value: ListedValue,
    sortValue: number | string,
    isBeyond: (left: number | string, right: number | string) => boolean
): SortValue | undefined {
    const label = typeof value === 'string' ? value : String(value);
    const keptValue = values.find((edgeValue) => edgeValue.label === label);
    if (keptValue !== undefined) {
        keptValue.count++;
        return values.length >= EDGE_VALUE_COUNT ? values.at(-1)?.sortValue : undefined;
    }
    const index = values.findIndex((edgeValue) => isBeyond(sortValue, edgeValue.sortValue));
    values.splice(index === -1 ? values.length : index, 0, { count: 1, label, sortValue });
    if (values.length > EDGE_VALUE_COUNT) values.pop();
    return values.length >= EDGE_VALUE_COUNT ? values.at(-1)?.sortValue : undefined;
}

function determineFirstNumericLevel(value: number): number {
    return value === 0 ? -FIRST_LEVEL_DIGITS : Math.floor(Math.log10(Math.abs(value))) - FIRST_LEVEL_DIGITS;
}

// Moves the grid up one level, merging the counts of the steps that now share one.
function coarsenHistogram(histogram: ValueHistogram): void {
    const { counts, firstStep, lastStep, level } = histogram;
    histogram.counts = Array.from({ length: STEP_PLACE_COUNT }, () => 0);
    histogram.firstStep = Infinity;
    histogram.lastStep = -Infinity;
    for (let step = firstStep; step <= lastStep; step++) {
        const count = counts[step & STEP_PLACE_MASK] ?? 0;
        if (count === 0) continue;
        const coarserStep = histogram.isTemporal ? keyStep(histogram, startStep(histogram, step, level), level + 1) : Math.floor(step / 10);
        addStepCount(histogram, coarserStep, count);
    }
    histogram.level++;
}

function addStepCount(histogram: ValueHistogram, step: number, count: number): void {
    if (count === 0) return;
    const place = step & STEP_PLACE_MASK;
    histogram.counts[place] = (histogram.counts[place] ?? 0) + count;
    if (step < histogram.firstStep) histogram.firstStep = step;
    if (step > histogram.lastStep) histogram.lastStep = step;
}

// The step that holds a value, at a level of the grid.
function keyStep({ isTemporal }: ValueHistogram, value: number, level: number): number {
    if (!isTemporal) return snapFloor(level < 0 ? value * 10 ** -level : value / 10 ** level);
    if (level < YEAR_LEVEL - 1) return Math.floor(value / (TEMPORAL_UNITS[level]?.milliseconds ?? 1)); // Fixed lengths, from milliseconds to days.
    const monthCount = countMonths(value);
    return level === YEAR_LEVEL - 1 ? monthCount : Math.floor(Math.floor(monthCount / 12) / 10 ** (level - YEAR_LEVEL));
}

// The months from the start of year 0 to a time's month, in UTC, worked out from its day number with whole-number
// arithmetic (Howard Hinnant's civil calendar algorithm), because making a date of every value to ask its year and
// month costs far more. The calendar is counted from 1 March, so a leap day falls at the end of its year.
function countMonths(milliseconds: number): number {
    const dayNumber = Math.floor(milliseconds / DAY_MILLISECONDS) + DAYS_FROM_YEAR_ZERO_MARCH;
    const era = Math.floor(dayNumber / DAYS_PER_ERA);
    const dayOfEra = dayNumber - era * DAYS_PER_ERA;
    const yearOfEra = Math.floor((dayOfEra - Math.floor(dayOfEra / 1460) + Math.floor(dayOfEra / 36_524) - Math.floor(dayOfEra / 146_096)) / 365);
    const dayOfYear = dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
    const monthFromMarch = Math.floor((5 * dayOfYear + 2) / 153);
    const month = monthFromMarch < 10 ? monthFromMarch + 2 : monthFromMarch - 10; // January is 0.
    const year = yearOfEra + era * 400 + (month <= 1 ? 1 : 0);
    return year * 12 + month;
}

// Where a step starts.
function startStep({ isTemporal }: ValueHistogram, step: number, level: number): number {
    if (!isTemporal) return level < 0 ? step / 10 ** -level : step * 10 ** level;
    if (level < YEAR_LEVEL - 1) return step * (TEMPORAL_UNITS[level]?.milliseconds ?? 1);
    return level === YEAR_LEVEL - 1 ? startMonth(Math.floor(step / 12), step - Math.floor(step / 12) * 12) : startMonth(step * 10 ** (level - YEAR_LEVEL), 0);
}

// 'setUTCFullYear', because 'Date.UTC' reads the years 0 to 99 as 1900 to 1999.
function startMonth(year: number, month: number): number {
    const date = new Date(0);
    date.setUTCFullYear(year, month, 1);
    return date.getTime();
}

// The round widths a range can take, narrowest first, from the first at least 'goalWidth' wide. Each is whole steps of
// the grid, so a range never splits a step.
function* listNumericBinWidths(gridLevel: number, goalWidth: number): Generator<BinWidth> {
    for (let level = Math.max(gridLevel, Math.floor(Math.log10(goalWidth)) - 1); level < gridLevel + MAX_LEVEL_COUNT; level++) {
        for (const multiple of NICE_MULTIPLES) if (multiple * 10 ** level >= goalWidth) yield { level, stepCount: multiple };
    }
}

// Calendar units first, then years in round numbers that are whole steps of a grid already counting decades or more.
function* listTemporalBinWidths(gridLevel: number, goalWidth: number): Generator<BinWidth> {
    const unitWidths = TEMPORAL_UNITS.flatMap(({ milliseconds, multiples }, level) =>
        multiples.map((multiple) => ({ level, milliseconds: milliseconds * multiple, stepCount: multiple }))
    );
    for (const { level, milliseconds, stepCount } of unitWidths) if (level >= gridLevel && milliseconds >= goalWidth) yield { level, stepCount };
    const gridYears = 10 ** Math.max(gridLevel - YEAR_LEVEL, 0);
    const yearWidths = listNumericBinWidths(0, goalWidth / YEAR_MILLISECONDS);
    for (const { level, stepCount } of yearWidths) {
        const years = stepCount * 10 ** level;
        if (years % gridYears === 0) yield { level: YEAR_LEVEL, stepCount: years };
    }
}

// The range, counted from zero or from 1970, that holds a step of the grid.
function assignBin(histogram: ValueHistogram, step: number, { level, stepCount }: BinWidth): number {
    return Math.floor(
        histogram.isTemporal ? keyStep(histogram, startStep(histogram, step, histogram.level), level) / stepCount : step / (stepCount * 10 ** (level - histogram.level))
    );
}

function startBin(histogram: ValueHistogram, bin: number, { level, stepCount }: BinWidth): number {
    return histogram.isTemporal ? startStep(histogram, bin * stepCount, level) : startStep(histogram, bin * stepCount * 10 ** (level - histogram.level), histogram.level);
}

// Rounds down, except that a value a rounding error short of a whole number is taken as that number.
function snapFloor(scaledValue: number): number {
    const nearest = Math.round(scaledValue);
    return Math.abs(scaledValue - nearest) <= SNAP_TOLERANCE * Math.max(1, Math.abs(scaledValue)) ? nearest : Math.floor(scaledValue);
}
