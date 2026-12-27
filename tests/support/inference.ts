/**
 * Test helpers.
 */

// Vendor dependencies.
import { expect } from 'vitest';
import { isEqual, parse } from 'date-fns';

// Framework dependencies.
import type {
    BooleanInferenceResult,
    NumericInferenceResult,
    NumericSignId,
    NumericUnitsId,
    StringInferenceResult,
    TemporalInferenceResult
} from '@/dataTypes/inference/inferenceResult';
import { constructDefaultColumnAuditConfig, infer } from '@/dataTypes/inference';
import type { NumericSubtypeId, TemporalSubtypeId } from '@dpuse/dpuse-shared';

/**
 *
 */
function testBoolean(value: string, isExpectedTrue: boolean): BooleanInferenceResult {
    const inferredResult = infer(value, constructDefaultColumnAuditConfig()) as BooleanInferenceResult;
    expect(inferredResult.dataTypeId).toBe('boolean');
    expect(inferredResult.inferredValue).toBe(isExpectedTrue);
    return inferredResult;
}

/**
 *
 */
function testNumber(
    value: string,
    expectedType: NumericSubtypeId,
    expectedSubtype: NumericUnitsId = 'plain',
    expectedCurrencySymbol?: string,
    expectedSign?: NumericSignId,
    expectedDecimalPlaces?: number,
    expectedDigitFormat?: string
): NumericInferenceResult {
    const inferredResult = infer(value, constructDefaultColumnAuditConfig()) as NumericInferenceResult;
    expect(inferredResult.dataTypeId).toBe('numeric');
    expect(inferredResult.dataSubtypeId).toBe(expectedType);
    expect(inferredResult.unitsId).toBe(expectedSubtype);

    if (expectedSubtype === 'currency') {
        expect(expectedCurrencySymbol).toBeDefined();
        expect(inferredResult.currencySymbolId).toBe(expectedCurrencySymbol);
    } else {
        expect(inferredResult.currencySymbolId).toBeUndefined();
    }

    if (expectedSign !== undefined) {
        expect(inferredResult.signId).toBe(expectedSign);
    }

    if (expectedDecimalPlaces !== undefined) {
        expect(inferredResult.decimalPlaces).toBe(expectedDecimalPlaces);
    }

    if (expectedDigitFormat !== undefined) {
        expect(inferredResult.format).toBe(expectedDigitFormat);
    }

    return inferredResult;
}

/**
 *
 */
function testString(value: string, expectedInferredValue: string): StringInferenceResult {
    const inferredResult = infer(value, constructDefaultColumnAuditConfig()) as StringInferenceResult;
    expect(inferredResult.dataTypeId).toBe('string');
    expect(inferredResult.inferredValue).toBe(expectedInferredValue);
    return inferredResult;
}

/**
 *
 */
function testTemporal(value: string, expectedTypeId: TemporalSubtypeId): TemporalInferenceResult {
    const inferredResult = infer(value, constructDefaultColumnAuditConfig()) as TemporalInferenceResult;
    expect(inferredResult.dataTypeId).toBe('temporal');
    expect(inferredResult.dataSubtypeId).toBe(expectedTypeId);
    const parsed = parse(inferredResult.inputValue, inferredResult.format, new Date());
    const expectedParsed = /z$/iu.test(inferredResult.format)
        ? parsed
        : new Date(Date.UTC(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), parsed.getHours(), parsed.getMinutes(), parsed.getSeconds(), parsed.getMilliseconds())); // A value with no time zone is taken as UTC.
    expect(isEqual(inferredResult.inferredValue, expectedParsed)).toBe(true);
    return inferredResult;
}

// Exposures.
export { testBoolean, testNumber, testString, testTemporal };
