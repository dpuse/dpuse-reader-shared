/**
 * Unit tests.
 */

/* eslint-disable @typescript-eslint/no-confusing-void-expression -- The one-line tests return the 'expect' call from an arrow function. */

// Vendor dependencies.
import { describe, expect, it } from 'vitest';

// Framework dependencies.
import { constructDefaultColumnAuditConfig, infer } from '@/dataTypes/inference';
import type { NumericInferenceResult, TemporalInferenceResult } from '@/dataTypes/inference/inferenceResult';
import { testNumber, testTemporal } from '~/tests/support/inference';

// Constants.
const MINUS_SIGN = '\u{2212}';

// Tests.
describe('inferValue', () => {
    // Missing and empty value tests.

    // it('throws error when input is null', () => {
    //     expect(() => infer(null)).to.throw('Value cannot be null or undefined.');
    // });

    // it('throws error when input is undefined', () => {
    //     expect(() => infer(undefined)).to.throw('Value cannot be null or undefined.');
    // });

    // Positive date tests: ISO format.

    it("infers date from string '2023-12-31'", () => testTemporal('2023-12-31', 'date'));
    it("infers date from string '2028-02-29'", () => testTemporal('2028-02-29', 'date'));

    // Positive date tests: locale-style numeric formats.

    it("infers date from string '31/12/2023'", () => testTemporal('31/12/2023', 'date'));
    it("infers date from string '12/31/2023'", () => testTemporal('12/31/2023', 'date'));
    it("infers date from string '02/29/2028'", () => testTemporal('02/29/2028', 'date'));
    it("infers date from string '2/29/2028'", () => testTemporal('2/29/2028', 'date'));
    it("infers date from string '31-12-2023'", () => testTemporal('31-12-2023', 'date'));
    it("infers date from string '12-31-2023'", () => testTemporal('12-31-2023', 'date'));
    it("infers date from string '29-02-2028'", () => testTemporal('29-02-2028', 'date'));
    it("infers date from string '29-2-2028'", () => testTemporal('29-2-2028', 'date'));

    // Positive date tests: alphabetic month name formats.

    it("infers date from string '15 Jan 2023'", () => testTemporal('15 Jan 2023', 'date'));
    it("infers date from string 'Jan 15 2023'", () => testTemporal('Jan 15 2023', 'date'));
    it("infers date from string '15-Feb-2024'", () => testTemporal('15-Feb-2024', 'date'));
    it("infers date from string 'Mar-01-2025'", () => testTemporal('Mar-01-2025', 'date'));

    // Positive date/time tests: ISO format.

    it.each(['2023-12-31T23:59:59Z', '2023-12-31 23:59:59 UTC'])("infers date from string '%s'", (value) => {
        const inferredResult = infer(value, constructDefaultColumnAuditConfig()) as TemporalInferenceResult;
        expect(inferredResult.dataTypeId).toBe('temporal');
        expect(inferredResult.dataSubtypeId).toBe('dateTime');
        expect(inferredResult.inferredValue.toISOString()).toBe('2023-12-31T23:59:59.000Z');
    });

    // Positive date/time tests: locale-style numeric formats.

    it("infers string from mismatched separators '31/12/2023T23:59:59Z'", () =>
        expect(infer('31/12/2023T23:59:59Z', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from mismatched separators '12/31/2023T23:59:59Z'", () =>
        expect(infer('12/31/2023T23:59:59Z', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));

    it("infers date from string '15 Jan 2023 09:15:00'", () => testTemporal('15 Jan 2023 09:15:00', 'dateTime'));
    it("infers date from string 'Jan 15 2023 09:15:00'", () => testTemporal('Jan 15 2023 09:15:00', 'dateTime'));

    // Negative date tests.
    it("infers string from non-date string '2023-13-32'", () => expect(infer('2023-13-32', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from non-date string '32/13/2023'", () => expect(infer('32/13/2023', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from non-date string 'not-a-date'", () => expect(infer('not-a-date', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from non-date string '2027-02-29'", () => expect(infer('2027-02-29', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));

    // Positive time tests.

    it("infers time from string '14:30:45Z'", () => {
        const inferredResult = infer('14:30:45Z', constructDefaultColumnAuditConfig()) as TemporalInferenceResult;
        expect(inferredResult.dataTypeId).toBe('temporal');
        expect(inferredResult.dataSubtypeId).toBe('time');
        expect(inferredResult.inferredValue.toISOString()).toBe('1970-01-01T14:30:45.000Z');
    });
    it("infers time from string '14:30:45 UTC'", () => {
        const inferredResult = infer('14:30:45 UTC', constructDefaultColumnAuditConfig()) as TemporalInferenceResult;
        expect(inferredResult.dataTypeId).toBe('temporal');
        expect(inferredResult.dataSubtypeId).toBe('time');
        expect(inferredResult.inferredValue.toISOString()).toBe('1970-01-01T14:30:45.000Z');
    });

    // Positive number tests.

    it("infers integer-formatted number from non-boolean string '10'", () => testNumber('10', 'integer'));
    it("infers integer-formatted number from non-boolean string '01'", () => testNumber('01', 'integer'));
    it("infers integer-formatted number from non-boolean string '1'", () => testNumber('1', 'integer'));
    it("infers integer-formatted number from non-boolean string '0'", () => testNumber('0', 'integer'));
    it("infers string from non-boolean string '+'", () => expect(infer('+', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from non-boolean string '-'", () => expect(infer('-', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));

    // it('infers bigint from number 42n', () => {
    //     const inferredResult = infer(42n) as NumericInferenceResult;
    //     expect(inferredResult.dataTypeId).toBe('numeric');
    //     expect(inferredResult.dataSubtypeId).toBe('bigint');
    // });
    // it('infers bigint from number -50n', () => {
    //     const inferredResult = infer(-50n) as NumericInferenceResult;
    //     expect(inferredResult.dataTypeId).toBe('numeric');
    //     expect(inferredResult.dataSubtypeId).toBe('bigint');
    // });

    // it('infers integer-formatted number from number MIN_SAFE_INTEGER', () => testNumber(Number.MIN_SAFE_INTEGER, 'integer'));
    // it('infers integer-formatted number from number MAX_SAFE_INTEGER', () => testNumber(Number.MAX_SAFE_INTEGER, 'integer'));
    // it('infers decimal-formatted number from number MIN_VALUE', () => testNumber(Number.MIN_VALUE, 'decimal'));
    // it('infers integer-formatted number from number MAX_VALUE', () => testNumber(Number.MAX_VALUE, 'integer'));
    it("infers bigint from string '9,007,199,254,740,992'", () => {
        const inferredResult = infer('9,007,199,254,740,992', constructDefaultColumnAuditConfig()) as NumericInferenceResult;
        expect(inferredResult.dataTypeId).toBe('numeric');
        expect(inferredResult.dataSubtypeId).toBe('bigint');
        expect(inferredResult.inferredValue).toBe(9_007_199_254_740_992n);
    });
    it("infers bigint from string '-9 007 199 254 740 992'", () => {
        const inferredResult = infer('-9 007 199 254 740 992', constructDefaultColumnAuditConfig()) as NumericInferenceResult;
        expect(inferredResult.dataTypeId).toBe('numeric');
        expect(inferredResult.dataSubtypeId).toBe('bigint');
        expect(inferredResult.inferredValue).toBe(-9_007_199_254_740_992n);
    });
    it("infers decimal-formatted number from locale string '1,234.56'", () => testNumber('1,234.56', 'decimal'));
    it("infers decimal-formatted number from locale string '1.234,56'", () => testNumber('1.234,56', 'decimal'));
    it("infers decimal-formatted number from locale string '1 234,56'", () => testNumber('1 234,56', 'decimal'));
    it("infers decimal-formatted number from locale string '1'234.56'", () => testNumber("1'234.56", 'decimal'));
    it("infers decimal-formatted number from locale string '12,34,567.89'", () => testNumber('12,34,567.89', 'decimal'));
    it("infers decimal-formatted number from locale string '0,75'", () => testNumber('0,75', 'decimal'));
    it("infers decimal-formatted number from locale string '1٫25'", () => testNumber('1٫25', 'decimal'));
    it("infers integer-formatted number from Arabic-Indic digits '١٢٣٤٥'", () => {
        const result = testNumber('١٢٣٤٥', 'integer');
        expect(result.inferredValue).toBe(12_345);
    });
    it("infers decimal-formatted number from Devanagari digits '१२३.४५'", () => {
        const result = testNumber('१२३.४५', 'decimal');
        expect(result.inferredValue).toBeCloseTo(123.45);
    });
    it('infers decimal-formatted number from unicode minus locale string', () => testNumber(`${MINUS_SIGN}1 234,56`, 'decimal'));
    it("infers currency-decorated number from locale string '€1.234,56'", () => testNumber('€1.234,56', 'decimal', 'currency', '€'));
    it("infers currency-decorated number from locale string '1.234,56 €'", () => testNumber('1.234,56 €', 'decimal', 'currency', '€'));
    it("infers currency-decorated number from locale string '₹1,23,456.78'", () => testNumber('₹1,23,456.78', 'decimal', 'currency', '₹'));
    it("infers currency bigint from locale string '$9,007,199,254,740,992'", () => testNumber('$9,007,199,254,740,992', 'bigint', 'currency', '$'));
    it("infers percentage-decorated number from locale string '12,5%'", () => testNumber('12,5%', 'decimal', 'percentage'));
    it("infers percentage-decorated number from locale string '-0,75 %'", () => testNumber('-0,75 %', 'decimal', 'percentage'));
    it("infers percentage-decorated number from locale string '12٫5%'", () => testNumber('12٫5%', 'decimal', 'percentage'));
    it("infers decimal-formatted number from scientific notation '1.2e3'", () => {
        const result = testNumber('1.2e3', 'decimal');
        expect(result.inferredValue).toBe(1200);
    });
    it("infers integer-formatted number from scientific notation '1e6'", () => {
        const result = testNumber('1e6', 'integer');
        expect(result.inferredValue).toBe(1_000_000);
    });
    it("infers decimal-formatted number from locale scientific notation '1,2E-3'", () => {
        const result = testNumber('1,2E-3', 'decimal');
        expect(result.inferredValue).toBeCloseTo(0.0012);
    });
    it("infers accounting negative currency from string '($1,234.00)'", () => {
        const result = testNumber('($1,234.00)', 'decimal', 'currency', '$');
        expect(result.inferredValue).toBe(-1234);
    });
    it("infers accounting trailing minus from string '1,234,567-'", () => {
        const result = testNumber('1,234,567-', 'integer', 'plain', undefined, 'negative', 0);
        expect(result.inferredValue).toBe(-1_234_567);
    });
    it("infers accounting negative percentage from string '(12,5%)'", () => {
        const result = testNumber('(12,5%)', 'decimal', 'percentage');
        expect(result.inferredValue).toBe(-0.125);
    });
    it('captures sign and precision metadata for decimal inputs', () => {
        const result = testNumber('123.4500', 'decimal', 'plain', undefined, 'positive', 4);
        expect(result.decimalPlaces).toBe(4);
    });
    it('captures zero sign metadata for negative zero inputs', () => {
        const result = testNumber('-0,000', 'decimal', 'plain', undefined, 'zero', 3);
        expect(result.signId).toBe('zero');
    });
    // it('captures metadata for primitive number inputs', () => {
    //     const result = testNumber(-0.5, 'decimal', 'plain', undefined, 'negative', 1);
    //     expect(result.decimalPlaces).toBe(1);
    // });
    it('captures digit format metadata for normalized decimal inputs', () => {
        const result = testNumber('1,234.56', 'decimal', 'plain', undefined, 'positive', 2, '0000.00');
        expect(result.format).toBe('0000.00');
    });
    it('captures digit format metadata for scientific notation inputs', () => {
        const result = testNumber('1.2e+3', 'decimal', 'plain', undefined, 'positive', 0, '0.0e+0');
        expect(result.format).toBe('0.0e+0');
    });
    // it('captures digit format metadata for primitive bigint inputs', () => {
    //     const result = testNumber(12345678901234567890n, 'bigint', 'plain', undefined, 'positive', 0, 'nnnnnnnnnnnnnnnnnnnn');
    //     expect(result.format).toBe('nnnnnnnnnnnnnnnnnnnn');
    // });

    // String tests.

    it("infers string from non-boolean string ''", () => expect(infer('', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it("infers string from non-boolean string ' '", () => expect(infer(' ', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));

    it('infers string from empty input', () => expect(infer('', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it('infers string from whitespace-only input', () => expect(infer(' '.repeat(3), constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
    it('infers string from single-character input', () => expect(infer('a', constructDefaultColumnAuditConfig()).dataTypeId).toBe('string'));
});

/* eslint-enable @typescript-eslint/no-confusing-void-expression -- The one-line tests return the 'expect' call from an arrow function. */
