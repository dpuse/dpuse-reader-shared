// ── DPUse Framework
import type { DateOrderId, DecimalSeparatorId } from '@dpuse/dpuse-shared';
import type { NumericUnitsId, TemporalInferenceResult } from '@/dataTypes/inference/inferenceResult';

// ── Local Framework
import { findBooleanPairId } from '@/dataTypes/inference/booleanInference';
import { classifyNumericValue, type NumericMeasure } from '@/dataTypes/inference/numericInference';
import { DEFINITE_NULL_VALUE_STRINGS, NULL_VALUE_STRINGS } from '@/dataTypes';
import { describeTemporalFormat, determineDateOrderEvidence, inferTemporalValue, readCompactTemporalValue } from '@/dataTypes/inference/temporalInference';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface ValueClassification {
    ambiguousSeparatorId: DecimalSeparatorId | undefined; // The separator a number could read either way, for its column to settle.
    booleanPairId: string | undefined; // Such as 'yes/no', whatever the word's case.
    currencySymbolId: string | undefined;
    dateOrderId: DateOrderId | undefined; // The order the value proves.
    decimalSeparatorId: DecimalSeparatorId | undefined; // The separator the value proves is the decimal one.
    formatId: string | undefined;
    hasLeadingZero: boolean; // A whole number written with a leading zero, as an identifier such as '007' is.
    isAmbiguous: boolean; // The value could be read two ways, and only its column can settle which.
    isScientific: boolean;
    numericMeasure: NumericMeasure | undefined;
    temporalResult: TemporalInferenceResult | undefined; // Also on a whole number that reads as a compact date, such as '20260101', for its column to settle.
    typeKey: string;
    unitsId: NumericUnitsId | undefined;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const CAPITAL_A_CODE = 0x41;
const CAPITAL_Z_CODE = 0x5a;
const DIGIT_NINE_CODE = 0x39;
const DIGIT_ZERO_CODE = 0x30;
const FIRST_NON_ASCII_CODE = 0x80;
const LAST_SINGLE_UNIT_CODE_POINT = 0xff_ff;
const SMALL_A_CODE = 0x61;
const SMALL_Z_CODE = 0x7a;
const MAX_TEXT_FORMAT_LENGTH = 50;

// Fixed keys, not text built for each value, because a key is looked up several times for every value and a fixed one
// is found far faster.
const TEMPORAL_TYPE_KEYS: Record<TemporalInferenceResult['dataSubtypeId'], string> = { date: 'temporal.date', dateTime: 'temporal.dateTime', time: 'temporal.time' };

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// No null word starts with a digit, so a value that does is turned away without being looked up, which most values of
// a file of numbers are.
export function isVoidValue(trimmedValue: string): boolean {
    const firstCode = trimmedValue.codePointAt(0);
    return firstCode === undefined || ((firstCode < DIGIT_ZERO_CODE || firstCode > DIGIT_NINE_CODE) && NULL_VALUE_STRINGS.has(trimmedValue));
}

// No value in any column, text included, such as 'NULL'.
export function isDefiniteNullValue(trimmedValue: string): boolean {
    return DEFINITE_NULL_VALUE_STRINGS.has(trimmedValue);
}

// Says what kind of value this is, for counting across a whole column, or undefined when the value is void. The rules
// are the same as for a full result, and this is what the audit runs once per value of a file.
export function classifyValue(value: string | null): ValueClassification | undefined {
    return value == null ? undefined : classifyTrimmedValue(value.trim());
}

// For a caller that has trimmed the value already, so it is not trimmed again.
export function classifyTrimmedValue(trimmedValue: string): ValueClassification | undefined {
    if (isVoidValue(trimmedValue)) return undefined;

    const booleanPairId = findBooleanPairId(trimmedValue);
    if (booleanPairId !== undefined) return { ...constructClassification('boolean', trimmedValue), booleanPairId };

    const numericClassification = classifyNumericValue(trimmedValue);
    if (numericClassification !== null) {
        // Built field by field, because spreading the number's classification made every number noticeably slower.
        return {
            ambiguousSeparatorId: numericClassification.ambiguousSeparatorId,
            booleanPairId: undefined,
            currencySymbolId: numericClassification.currencySymbolId,
            dateOrderId: undefined,
            decimalSeparatorId: numericClassification.decimalSeparatorId,
            formatId: numericClassification.formatId,
            hasLeadingZero: numericClassification.hasLeadingZero,
            isAmbiguous: numericClassification.isAmbiguous,
            isScientific: numericClassification.isScientific,
            numericMeasure: numericClassification.numericMeasure,
            temporalResult: readCompactTemporalValue(trimmedValue) ?? undefined,
            typeKey: numericClassification.typeKey,
            unitsId: numericClassification.unitsId
        };
    }

    const temporalResult = inferTemporalValue(trimmedValue, undefined);
    if (temporalResult === null) return constructClassification('string.plain', buildTextFormatId(trimmedValue));

    const dateOrderEvidence = determineDateOrderEvidence(trimmedValue, temporalResult.format);
    return {
        ...constructClassification(TEMPORAL_TYPE_KEYS[temporalResult.dataSubtypeId], describeTemporalFormat(trimmedValue, temporalResult.format)),
        dateOrderId: dateOrderEvidence === 'ambiguous' ? undefined : dateOrderEvidence,
        isAmbiguous: dateOrderEvidence === 'ambiguous',
        temporalResult
    };
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function constructClassification(typeKey: string, formatId: string | undefined): ValueClassification {
    return {
        ambiguousSeparatorId: undefined,
        booleanPairId: undefined,
        currencySymbolId: undefined,
        dateOrderId: undefined,
        decimalSeparatorId: undefined,
        formatId,
        hasLeadingZero: false,
        isAmbiguous: false,
        isScientific: false,
        numericMeasure: undefined,
        temporalResult: undefined,
        typeKey,
        unitsId: undefined
    };
}

// Describes how text is written: a capital letter is an 'X', a small letter an 'x', a digit a '9', and everything else
// stays as it is. So 'AB-1234' and 'CD-5678' share 'XX-9999'. Longer text, such as a note, has no shape worth counting.
export function buildTextFormatId(trimmedValue: string): string | undefined {
    if (trimmedValue.length > MAX_TEXT_FORMAT_LENGTH) return undefined;
    let formatId = '';
    for (let index = 0; index < trimmedValue.length; index++) {
        const codePoint = trimmedValue.codePointAt(index) ?? 0;
        if (codePoint < FIRST_NON_ASCII_CODE) {
            formatId += describeAsciiCharacter(codePoint, trimmedValue, index);
            continue;
        }
        formatId += describeOtherCharacter(String.fromCodePoint(codePoint));
        if (codePoint > LAST_SINGLE_UNIT_CODE_POINT) index++; // The character takes two places in the text.
    }
    return formatId;
}

// Told apart by code point, which is several times faster than changing case or matching a pattern, and most text is
// ASCII.
function describeAsciiCharacter(codePoint: number, text: string, index: number): string {
    if (codePoint >= DIGIT_ZERO_CODE && codePoint <= DIGIT_NINE_CODE) return '9';
    if (codePoint >= CAPITAL_A_CODE && codePoint <= CAPITAL_Z_CODE) return 'X';
    if (codePoint >= SMALL_A_CODE && codePoint <= SMALL_Z_CODE) return 'x';
    return text.charAt(index);
}

// Letters with no case, such as Chinese characters, count as capitals.
function describeOtherCharacter(character: string): string {
    const upperCharacter = character.toUpperCase();
    if (upperCharacter !== character.toLowerCase()) return character === upperCharacter ? 'X' : 'x';
    if (/\p{Nd}/u.test(character)) return '9';
    return /\p{L}/u.test(character) ? 'X' : character;
}
