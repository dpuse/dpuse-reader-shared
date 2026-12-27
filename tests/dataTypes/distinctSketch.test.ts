// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── Local Framework
import { addSketchValue, constructDistinctSketch, estimateDistinctCount } from '@/dataTypes/distinctSketch';

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const MAX_ERROR_SHARE = 0.05; // The method's error is about 2% for most columns, so this leaves room for an unlucky one.

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('estimateDistinctCount', () => {
    it.each([1, 10, 1000, 5000, 20_000, 100_000, 1_000_000])('estimates %i distinct values closely', (distinctCount) => {
        const sketch = constructDistinctSketch();
        for (let index = 0; index < distinctCount; index++) addSketchValue(sketch, `value ${String(index)}`);

        expect(Math.abs(estimateDistinctCount([sketch]) - distinctCount)).toBeLessThanOrEqual(Math.max(1, distinctCount * MAX_ERROR_SHARE));
    });

    it.each([
        ['whole numbers', (index: number): string => String(index * 7)],
        ['long decimals', (index: number): string => String(Math.sin(index) * 1000)],
        ['dates', (index: number): string => new Date(index * 86_400_000).toISOString().slice(0, 10)],
        ['codes', (index: number): string => `ORD-${String(index).padStart(7, '0')}`]
    ])('estimates 50,000 distinct %s closely', (_, constructValue) => {
        const sketch = constructDistinctSketch();
        for (let index = 0; index < 50_000; index++) addSketchValue(sketch, constructValue(index));

        expect(Math.abs(estimateDistinctCount([sketch]) - 50_000)).toBeLessThanOrEqual(50_000 * MAX_ERROR_SHARE);
    });

    it('is not changed by a value seen again', () => {
        const sketch = constructDistinctSketch();
        for (let index = 0; index < 3000; index++) addSketchValue(sketch, String(index));
        const estimate = estimateDistinctCount([sketch]);
        for (let index = 0; index < 3000; index++) addSketchValue(sketch, String(index));

        expect(estimateDistinctCount([sketch])).toBe(estimate);
    });

    it('counts a value in two sketches once when they are joined', () => {
        const leftSketch = constructDistinctSketch();
        const rightSketch = constructDistinctSketch();
        const bothSketch = constructDistinctSketch();
        for (let index = 0; index < 6000; index++) {
            if (index < 4000) addSketchValue(leftSketch, String(index));
            if (index >= 2000) addSketchValue(rightSketch, String(index));
            addSketchValue(bothSketch, String(index));
        }

        expect(estimateDistinctCount([leftSketch, rightSketch])).toBe(estimateDistinctCount([bothSketch]));
    });

    it('gives none for no sketches or no values', () => {
        expect(estimateDistinctCount([])).toBe(0);
        expect(estimateDistinctCount([constructDistinctSketch()])).toBe(0);
    });
});
