// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── Local Framework
import {
    addEdgeValue,
    addHistogramValue,
    constructValueEdges,
    constructValueHistogram,
    listEdgeValues,
    listHistogramBins,
    type ValueHistogram
} from '@/dataTypes/valueDistribution';

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('value edges', () => {
    it('keeps the twenty lowest and highest values, each with an exact count', () => {
        const edges = constructValueEdges();
        const values = Array.from({ length: 100 }, (_, index) => index);
        for (const value of [...values.toReversed(), 0, 0, 99]) addEdgeValue(edges, String(value), value); // The repeats arrive last, after their values have been passed many times.

        const lowest = listEdgeValues(edges.lowest, (label) => label);
        const highest = listEdgeValues(edges.highest, (label) => label);

        expect(lowest).toHaveLength(20);
        expect(lowest.slice(0, 2)).toEqual([
            ['0', 3],
            ['1', 1]
        ]);
        expect(highest.slice(0, 2)).toEqual([
            ['99', 2],
            ['98', 1]
        ]);
        expect(lowest.at(-1)).toEqual(['19', 1]);
    });

    it('sorts text by code point', () => {
        const edges = constructValueEdges();
        for (const value of ['b', 'B', 'a']) addEdgeValue(edges, value, value);

        expect(listEdgeValues(edges.lowest, (label) => label).map(([label]) => label)).toEqual(['B', 'a', 'b']);
    });
});

describe('value histogram', () => {
    it('counts every value exactly, however far the grid coarsens', () => {
        const values = [500, 3, -250, 1e6, 42, 42, 0.5, -1e5];

        const { bins } = listHistogramBins(buildHistogram(values));

        expect(bins.reduce((total, bin) => total + bin.count, 0)).toBe(values.length);
        expect(bins.length).toBeLessThanOrEqual(20);
        expect(bins[0]?.lowerValue).toBeLessThanOrEqual(-1e5);
        expect(bins.at(-1)?.upperValue).toBeGreaterThan(1e6);
    });

    it('puts each value in the range that holds it', () => {
        const values = Array.from({ length: 100 }, (_, index) => index + 1);

        const { bins } = listHistogramBins(buildHistogram(values));
        for (const { count, lowerValue, upperValue } of bins) {
            expect(count).toBe(values.filter((value) => value >= lowerValue && value < upperValue).length);
        }
    });

    it('gives about as many ranges as there are doublings in the count, with round edges', () => {
        const values = [50, 54.9, 56.5, 58.1, 59.7, 61.3, 67.8, 71, 72.4, 74.6, 79.2, 83.3, 85.6, 86.1, 91.4, 94.2, 95.8, 98.4];

        const { bins } = listHistogramBins(buildHistogram(values), 0.1);

        expect(bins.map(({ lowerValue }) => lowerValue)).toEqual([50, 60, 70, 80, 90]);
        expect(bins.map(({ count }) => count)).toEqual([5, 2, 4, 3, 4]);
    });

    it('keeps the ranges no narrower than the values can differ by', () => {
        const { bins } = listHistogramBins(buildHistogram(Array.from({ length: 1000 }, (_, index) => index % 4)), 1);

        expect(bins.map(({ lowerValue, upperValue }) => upperValue - lowerValue)).toEqual([1, 1, 1, 1]);
    });

    it('keeps a range with no values between two that have them', () => {
        const values = [...Array.from({ length: 8 }, () => 1), ...Array.from({ length: 8 }, () => 9)];

        expect(listHistogramBins(buildHistogram(values), 1).bins.map(({ count }) => count)).toEqual([8, 0, 0, 0, 8]);
    });

    it('lists one range that starts and ends at the value when every value is the same', () => {
        expect(listHistogramBins(buildHistogram([7.5, 7.5, 7.5]))).toEqual({ bins: [{ count: 3, lowerValue: 7.5, upperValue: 7.5 }], outliers: undefined, scaleId: 'linear' });
    });

    it('starts each range of dates on a calendar boundary', () => {
        const values = ['2024-01-15', '2024-02-03', '2024-04-20', '2024-07-09', '2024-11-30', '2025-03-01'].map((date) => Date.parse(date));

        const { bins } = listHistogramBins(buildHistogram(values, true), 86_400_000);

        expect(bins.map(({ lowerValue }) => new Date(lowerValue).toISOString().slice(0, 10))).toEqual(['2024-01-01', '2024-07-01', '2025-01-01']);
        expect(bins.map(({ count }) => count)).toEqual([3, 2, 1]);
    });

    it('groups dates that span centuries into round numbers of years', () => {
        const values = [1503, 1620, 1777, 1850, 1999, 2024].map((year) => Date.UTC(year, 5, 1));

        const { bins } = listHistogramBins(buildHistogram(values, true), 86_400_000);

        expect(bins.map(({ lowerValue }) => new Date(lowerValue).getUTCFullYear())).toEqual([1400, 1600, 1800, 2000]);
        expect(bins.map(({ count }) => count)).toEqual([1, 2, 2, 1]);
    });

    it('sets apart a few values far beyond the rest, so the ranges show where most of them lie', () => {
        const values = [...Array.from({ length: 1000 }, (_, index) => index + 1), 1e9];

        const { bins, outliers } = listHistogramBins(buildHistogram(values), 1);

        expect(bins.map(({ lowerValue }) => lowerValue)).toEqual([0, 100, 200, 300, 400, 500, 600, 700, 800, 900]);
        expect(bins.map(({ count }) => count)).toEqual([99, 100, 100, 100, 100, 100, 100, 100, 100, 100]);
        expect(outliers).toEqual({ aboveCount: 2, belowCount: 0, isEstimated: false });
    });

    it('estimates the counts from a sample when the column is longer than the sample, and keeps it the same every time', () => {
        const values = [-1e12, ...Array.from({ length: 10_000 }, (_, index) => index)];

        const first = listHistogramBins(buildHistogram(values), 1);
        const second = listHistogramBins(buildHistogram(values), 1);

        expect(first.outliers?.isEstimated).toBe(true);
        expect(first.outliers?.belowCount).toBeGreaterThanOrEqual(1);
        expect(first.bins.every(({ lowerValue }) => lowerValue % 100 === 0)).toBe(true);
        expect(first).toEqual(second);
    });

    it('uses a log scale when the values span many powers of ten and crowd into one of the equal ranges', () => {
        const values = [...repeat(-50, 5), ...repeat(0, 3), ...repeat(5, 500), ...repeat(50, 200), ...repeat(5000, 100), ...repeat(5e6, 50), ...repeat(5e9, 10)];

        const { bins, outliers, scaleId } = listHistogramBins(buildHistogram(values));

        expect(scaleId).toBe('log');
        expect(outliers).toBeUndefined();
        expect(bins.slice(0, 4)).toEqual([
            { count: 5, lowerValue: -100, upperValue: -10 },
            { count: 0, lowerValue: -10, upperValue: -1 }, // Negative and positive ranges start at the same power of ten.
            { count: 3, lowerValue: 0, upperValue: 0 },
            { count: 500, lowerValue: 1, upperValue: 10 }
        ]);
        expect(bins.slice(3).map(({ count }) => count)).toEqual([500, 200, 0, 100, 0, 0, 50, 0, 0, 10]); // Empty powers of ten between values are kept.
    });

    it('covers the middle of the values by size, counting far larger ones apart and far smaller ones with zero', () => {
        const values = [...repeat(5, 900), ...repeat(5e6, 100), 1e12, 1e12, -1e15, 1e-12];

        const { bins, outliers, scaleId } = listHistogramBins(buildHistogram(values));

        expect(scaleId).toBe('log');
        expect(bins[0]).toEqual({ count: 1, lowerValue: 0, upperValue: 1 }); // 1e-12, with zero's range, as there is no zero.
        expect(bins.slice(1).map(({ count }) => count)).toEqual([900, 0, 0, 0, 0, 0, 100]);
        expect(bins.at(-1)).toEqual({ count: 100, lowerValue: 1e6, upperValue: 1e7 });
        expect(outliers).toEqual({ aboveCount: 2, belowCount: 1, isEstimated: false });
    });

    it('puts a power of ten in the range it starts, and groups powers when there are too many to show', () => {
        const values = Array.from({ length: 31 }, (_, index) => 10 ** (index - 10)); // 1e-10 to 1e20, one of each.

        const { bins, scaleId } = listHistogramBins(buildHistogram(values));

        expect(scaleId).toBe('log');
        expect(bins).toHaveLength(16);
        expect(bins[0]).toEqual({ count: 2, lowerValue: 10 ** -10, upperValue: 10 ** -8 });
        expect(bins.map(({ count }) => count)).toEqual([...Array.from({ length: 15 }, () => 2), 1]);
    });

    it('keeps equal ranges for values spread across them, however many powers of ten they span', () => {
        const values = Array.from({ length: 1000 }, (_, index) => index + 0.001);

        expect(listHistogramBins(buildHistogram(values)).scaleId).toBe('linear');
    });

    it('lists no ranges before any value', () => {
        expect(listHistogramBins(constructValueHistogram(false))).toEqual({ bins: [], outliers: undefined, scaleId: 'linear' });
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function buildHistogram(values: number[], isTemporal = false): ValueHistogram {
    const histogram = constructValueHistogram(isTemporal);
    for (const value of values) addHistogramValue(histogram, value);
    return histogram;
}

function repeat(value: number, count: number): number[] {
    return Array.from({ length: count }, () => value);
}
