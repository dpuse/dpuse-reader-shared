/**
 * Numeric inference. 'readNumber' reads a value in six steps, and everything else here is one of those steps or a thin
 * caller of it. Any other implementation of inference follows the same steps.
 *
 * TODO: Locale profiles: define a config structure (decimal separator set, grouping char set, digit script list, currency symbols,
 * negative formats) and let callers pass/choose one; your current logic becomes the “default profile” while making it easier to
 * bolt on locale-specific quirks later.
 *
 * TODO: Scientific/magnitude aliases: consider parsing engineering suffixes like 1.2k, 3bn, or basis-point units (10bp) if your
 * data sources emit them; you already have the normalization infrastructure, so adding a controlled suffix map would be straightforward.
 *
 * TODO: Do we need to handle strings with BigInt 'n' notation?
 */

// ── DPUse Framework
import type { ColumnReadingConfig, DecimalSeparatorId } from '@dpuse/dpuse-shared';
import type { NumericInferenceResult, NumericSignId, NumericUnitsId } from '@/dataTypes/inference/inferenceResult';

// ── Local Framework
import { CURRENCY_NAMES, CURRENCY_SYMBOLS, MAX_CURRENCY_NAME_LENGTH } from '@/dataTypes/inference/currencyNames';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// Everything known about a value read as a number, from how it is written to what it is worth.
interface NumberReading {
    currencySymbolId: string | undefined;
    decimalSeparator: string | undefined;
    fractionDigitCount: number;
    groupingCharacter: string | undefined;
    hasBrackets: boolean;
    hasFraction: boolean;
    hasTrailingMinus: boolean;
    isCurrencySuffix: boolean;
    isPercentagePrefix: boolean;
    isPlain: boolean; // Only digits, with at most a sign and a '.', so how it is written is known from its lengths.
    isScientific: boolean;
    isSeparatorAmbiguous: boolean; // A lone separator that could be either, as in '1,234'. Read as decimal unless the column says otherwise.
    normalizedNumber: string; // ASCII digits, an optional sign, a '.' as the decimal point, no grouping and an optional exponent.
    writtenNumber: string; // The number as written, without its sign or decoration, such as '1 234,5'.
    numericValue: bigint | number; // A percentage is stored as a fraction, so '50%' is 0.5.
    unitsId: NumericUnitsId;
}

// A value with its brackets, trailing minus, percent and currency taken off. A leading sign stays in the body.
interface NumberDecoration {
    body: string;
    currencySymbolId: string | undefined;
    hasBrackets: boolean;
    hasTrailingMinus: boolean;
    isCurrencySuffix: boolean;
    isPercentagePrefix: boolean;
    unitsId: NumericUnitsId;
}

// A currency name or symbol, and the text left around it.
type NumberCurrency = Pick<NumberDecoration, 'body' | 'currencySymbolId' | 'isCurrencySuffix'>;

// How the separators in a number's digits were read.
interface NumberSeparators {
    decimalSeparator: string | undefined;
    fractionDigitCount: number;
    groupingCharacter: string | undefined;
    hasFraction: boolean;
    isSeparatorAmbiguous: boolean;
    magnitude: string; // The digits alone, with a '.' as the decimal point.
}

interface NumericClassification {
    ambiguousSeparatorId: DecimalSeparatorId | undefined; // The separator that could be either, for a value its column must settle.
    currencySymbolId: string | undefined;
    decimalSeparatorId: DecimalSeparatorId | undefined; // The separator the value proves is the decimal one.
    formatId: string;
    hasLeadingZero: boolean; // A whole number written with a leading zero, as an identifier such as '007' is.
    isAmbiguous: boolean;
    isScientific: boolean;
    numericMeasure: NumericMeasure;
    typeKey: string;
    unitsId: NumericUnitsId;
}

export interface NumericMeasure {
    decimalPlaces: number;
    numericValue: bigint | number;
    wholeDigitCount: number;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const DECIMAL_SEPARATORS = ['.', ',', '٫'];
const GROUPING_CHARACTERS = ["'", '’', ',', '.', '٬'];

const MINUS_SIGN = '\u{2212}';
const FIGURE_DASH = '\u{2012}';
const EN_DASH = '\u{2013}';
const EM_DASH = '\u{2014}';
const SMALL_HYPHEN_MINUS = '\u{FE63}';
const FULLWIDTH_HYPHEN_MINUS = '\u{FF0D}';
const FULLWIDTH_PLUS = '\u{FF0B}';
const FULLWIDTH_COMMA = '\u{FF0C}';
const FULLWIDTH_FULL_STOP = '\u{FF0E}';
const FULLWIDTH_PERCENT = '\u{FF05}';
const ARABIC_PERCENT = '\u{066A}';
const FULLWIDTH_DOLLAR = '\u{FF04}';
const FULLWIDTH_YEN = '\u{FFE5}';
const FULLWIDTH_POUND = '\u{FFE1}';
const ARABIC_LETTER_MARK = '\u{061C}';
const LEFT_TO_RIGHT_MARK = '\u{200E}';
const RIGHT_TO_LEFT_MARK = '\u{200F}';
const LEFT_TO_RIGHT_EMBEDDING = '\u{202A}';
const RIGHT_TO_LEFT_EMBEDDING = '\u{202B}';
const POP_DIRECTIONAL_FORMATTING = '\u{202C}';
const LEFT_TO_RIGHT_OVERRIDE = '\u{202D}';
const RIGHT_TO_LEFT_OVERRIDE = '\u{202E}';
const LEFT_TO_RIGHT_ISOLATE = '\u{2066}';
const RIGHT_TO_LEFT_ISOLATE = '\u{2067}';
const FIRST_STRONG_ISOLATE = '\u{2068}';
const POP_DIRECTIONAL_ISOLATE = '\u{2069}';

// Characters that mean the same as an ASCII one, and direction marks, which are invisible and say nothing about a
// number.
const CHARACTER_REPLACEMENTS = new Map([
    [MINUS_SIGN, '-'],
    [FIGURE_DASH, '-'],
    [EN_DASH, '-'],
    [EM_DASH, '-'],
    [SMALL_HYPHEN_MINUS, '-'],
    [FULLWIDTH_HYPHEN_MINUS, '-'],
    [FULLWIDTH_PLUS, '+'],
    [FULLWIDTH_COMMA, ','],
    [FULLWIDTH_FULL_STOP, '.'],
    [FULLWIDTH_PERCENT, '%'],
    [ARABIC_PERCENT, '%'],
    [FULLWIDTH_DOLLAR, '$'],
    [FULLWIDTH_YEN, '¥'],
    [FULLWIDTH_POUND, '£'],
    [ARABIC_LETTER_MARK, ''],
    [LEFT_TO_RIGHT_MARK, ''],
    [RIGHT_TO_LEFT_MARK, ''],
    [LEFT_TO_RIGHT_EMBEDDING, ''],
    [RIGHT_TO_LEFT_EMBEDDING, ''],
    [POP_DIRECTIONAL_FORMATTING, ''],
    [LEFT_TO_RIGHT_OVERRIDE, ''],
    [RIGHT_TO_LEFT_OVERRIDE, ''],
    [LEFT_TO_RIGHT_ISOLATE, ''],
    [RIGHT_TO_LEFT_ISOLATE, ''],
    [FIRST_STRONG_ISOLATE, ''],
    [POP_DIRECTIONAL_ISOLATE, '']
]);

// Characters that can stand before a currency name, or after one, and so are not part of it. Held as code points,
// because the scan for a name runs on every text value with a digit in it.
const CURRENCY_NAME_BOUNDARY_CODE_POINTS = new Set(['(', ')', '+', '-', '%', ' ', MINUS_SIGN].map((character) => character.codePointAt(0)));
const DIGIT_NINE_CODE_POINT = 0x39;
const POINT_CODE_POINT = 0x2e;
const COMMA_CODE_POINT = 0x2c;
const PLUS_CODE_POINT = 0x2b;
const MINUS_CODE_POINT = 0x2d;
const SMALL_E_CODE_POINT = 0x65;
const CAPITAL_E_CODE_POINT = 0x45;
const LAST_WHITESPACE_CODE_POINT = 0x20; // Spaces, tabs and line breaks.
const LAST_ASCII_CODE_POINT = 0x7f;

const DECIMAL_SEPARATOR_SET = new Set(DECIMAL_SEPARATORS);
const GROUPING_CHARACTER_SET = new Set(GROUPING_CHARACTERS);

const DIGIT_SCRIPT_RANGES: { start: number; end: number }[] = [
    { start: 0x06_60, end: 0x06_69 }, // Arabic-Indic
    { start: 0x06_f0, end: 0x06_f9 }, // Extended Arabic-Indic
    { start: 0x09_66, end: 0x09_6f }, // Devanagari
    { start: 0x09_e6, end: 0x09_ef }, // Bengali
    { start: 0x0a_66, end: 0x0a_6f }, // Gurmukhi
    { start: 0x0a_e6, end: 0x0a_ef }, // Gujarati
    { start: 0x0b_66, end: 0x0b_6f }, // Odia
    { start: 0x0b_e6, end: 0x0b_ef }, // Tamil
    { start: 0x0c_66, end: 0x0c_6f }, // Telugu
    { start: 0x0c_e6, end: 0x0c_ef }, // Kannada
    { start: 0x0d_66, end: 0x0d_6f }, // Malayalam
    { start: 0x0e_50, end: 0x0e_59 }, // Thai
    { start: 0x0e_d0, end: 0x0e_d9 }, // Lao
    { start: 0x0f_20, end: 0x0f_29 }, // Tibetan
    { start: 0x10_40, end: 0x10_49 }, // Myanmar
    { start: 0x10_90, end: 0x10_99 }, // Myanmar Shan
    { start: 0x17_e0, end: 0x17_e9 }, // Khmer
    { start: 0x18_10, end: 0x18_19 }, // Mongolian
    { start: 0xff_10, end: 0xff_19 } // Fullwidth
];

const DIGIT_CHARACTER_CLASS = [String.raw`\d`, ...DIGIT_SCRIPT_RANGES.map(({ end, start }) => String.raw`\u{${start.toString(16)}}-\u{${end.toString(16)}}`)].join('');

// Any character a number cannot hold, so that text is turned away at once rather than taken through every step. Built
// from the lists above, so each character is named in one place.
const NUMBER_CHARACTER_CLASS = [
    String.raw`\s\d+\-e()%`,
    ...CHARACTER_REPLACEMENTS.keys(),
    ...DECIMAL_SEPARATORS,
    ...GROUPING_CHARACTERS,
    ...CURRENCY_SYMBOLS,
    DIGIT_CHARACTER_CLASS
].join('');
const NON_NUMERIC_CHARACTER_REGEX = new RegExp(`[^${NUMBER_CHARACTER_CLASS}]`, 'iu');
const DIGIT_REGEX = new RegExp(`[${DIGIT_CHARACTER_CLASS}]`, 'u');

const EXPONENT_DIGITS_REGEX = /^[+-]?\d+$/;
// eslint-disable-next-line no-control-regex -- Most values are plain ASCII and need no translating. One character class cannot backtrack.
const NON_ASCII_REGEX = /[^\u{0}-\u{7F}]/u;
const SPACE_GROUPED_NUMBER_REGEX = /^\d{1,3}(?:[ \u{A0}\u{2007}\u{2009}\u{202F}]\d{3})+(?:[.,٫]\d+)?$/u;
const EXPONENT_REGEX = /e([+-]?\d+)$/i;
const LEADING_ZERO_REGEX = /^[+-]?0\d/;
const TRAILING_POINT_REGEX = /^\d+\.$/;
const WHOLE_NUMBER_REGEX = /^\d+$/;

const MAX_KEPT_FORMAT_LENGTH = 64; // A plain number written longer than this has its format built each time, so the kept formats stay few.
const PLAIN_NUMBER_FORMAT_IDS = new Map<number, string>(); // By the number's length and its count of decimal places.
const MAX_BIGINT_SAFE_LENGTH = 15; // Text this short always fits a safe integer, so the number needs no check as a bigint.
const MAX_PLAIN_NUMBER_LENGTH = 15; // A longer whole number can need a bigint, which only the other steps give.
const PERCENTAGE_DECIMAL_SHIFT = 2; // '50%' is 0.5.
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_INT64 = 9_223_372_036_854_775_807n; // The largest whole number every store holds as a number.
const MIN_INT64 = -9_223_372_036_854_775_808n;

const DIGIT_ZERO_CODE_POINT = 0x30;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Attempts to infer a numeric value, with how it is decorated, from a string.
export function inferNumericValue(trimmedValue: string, columnConfig: ColumnReadingConfig): NumericInferenceResult | null {
    const reading = readNumber(trimmedValue, columnConfig.decimalSeparatorId);
    if (reading === null) return null;

    const { currencySymbolId, numericValue, normalizedNumber, unitsId } = reading;
    const details = {
        currencySymbolId,
        dataTypeId: 'numeric' as const,
        decimalPlaces: countDecimalPlaces(reading),
        format: buildDigitFormatMask(normalizedNumber),
        inputValue: trimmedValue,

        signId: deriveNumericSign(normalizedNumber),
        unitsId
    };
    return typeof numericValue === 'bigint'
        ? { ...details, dataSubtypeId: 'bigint', inferredValue: numericValue }
        : { ...details, dataSubtypeId: determineNumberSubtype(reading, numericValue), inferredValue: numericValue };
}

// Says what kind of number a value is, for counting. It leaves out what only a full result needs, because a whole file
// is counted value by value.
export function classifyNumericValue(trimmedValue: string): NumericClassification | null {
    const reading = readNumber(trimmedValue, undefined);
    if (reading === null) return null;

    const { currencySymbolId, decimalSeparator, hasFraction, isScientific, isSeparatorAmbiguous, normalizedNumber, unitsId } = reading;
    return {
        ambiguousSeparatorId: isSeparatorAmbiguous ? (decimalSeparator as DecimalSeparatorId) : undefined, // Only '.' and ',' are ever ambiguous.
        currencySymbolId,
        decimalSeparatorId: determineProvenDecimalSeparator(reading),
        formatId: buildNumberFormatId(reading),
        hasLeadingZero: !hasFraction && !isScientific && LEADING_ZERO_REGEX.test(normalizedNumber),
        isAmbiguous: isSeparatorAmbiguous,
        isScientific,
        numericMeasure: constructNumericMeasure(reading),
        typeKey: determineNumberTypeKey(reading),
        unitsId
    };
}

// Reads a value as the number it is, in a column known to be numeric. A column of whole numbers is stored as whole
// numbers, so a value with a fraction, which only a partial audit can miss, does not fit it.
// Reads only a value's units, for a column that holds the units of another. It reads the number as
// 'classifyNumericValue' does, without building the rest of a classification. Null when the value is not a number.
export function readNumericUnits(trimmedValue: string): { currencySymbolId: string | undefined; unitsId: NumericUnitsId } | null {
    const reading = readNumber(trimmedValue, undefined);
    return reading === null ? null : { currencySymbolId: reading.currencySymbolId, unitsId: reading.unitsId };
}

export function convertNumericValue(trimmedValue: string, columnConfig: ColumnReadingConfig): bigint | number | null {
    const numericValue = readPlainNumberValue(trimmedValue) ?? readNumber(trimmedValue, columnConfig.decimalSeparatorId)?.numericValue ?? null;
    const isWholeNumberColumn = columnConfig.dataSubtypeId === 'integer' || columnConfig.dataSubtypeId === 'bigint';
    return isWholeNumberColumn && typeof numericValue === 'number' && !Number.isSafeInteger(numericValue) ? null : numericValue;
}

// Measures a value as one reading of its separator would have it, for a column that has not settled which yet.
export function measureNumericValue(trimmedValue: string, decimalSeparatorId: DecimalSeparatorId): NumericMeasure | null {
    const reading = readNumber(trimmedValue, decimalSeparatorId);
    return reading === null ? null : constructNumericMeasure(reading);
}

export function buildDigitFormatMask(value: string): string {
    return value.replaceAll(/\d/g, '0');
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── Reading ─ The six steps. 'decimalSeparatorId' settles a separator that could be either, when the column's values
// have shown which it is.
function readNumber(trimmedValue: string, decimalSeparatorId: DecimalSeparatorId | undefined): NumberReading | null {
    const plainReading = readPlainNumber(trimmedValue, decimalSeparatorId); // Step 1.
    if (plainReading !== undefined) return plainReading;

    // Text is turned away here, so this stays cheap. Only a value with a digit and letters can be a currency in
    // letters.
    const hasNonNumericCharacter = NON_NUMERIC_CHARACTER_REGEX.test(trimmedValue);
    const namedCurrency = hasNonNumericCharacter && DIGIT_REGEX.test(trimmedValue) ? splitNamedCurrency(trimmedValue) : undefined;
    const numberText = namedCurrency?.body ?? trimmedValue;
    if (hasNonNumericCharacter && (namedCurrency === undefined || NON_NUMERIC_CHARACTER_REGEX.test(numberText))) return null;

    const decoration = removeDecoration(normalizeNumberCharacters(numberText), namedCurrency); // Step 2.
    const { compactText, hasSpaceGrouping, writtenText } = compactNumberText(decoration.body); // Step 3.
    if (!hasOnlyNumberCharacters(compactText)) return null;

    const signText = /^[+-]/.test(compactText) ? compactText.charAt(0) : '';
    const exponentParts = splitExponent(compactText.slice(signText.length)); // Step 4.
    if (exponentParts === null) return null;

    const separators = readSeparators(exponentParts.mantissa, decimalSeparatorId); // Step 5.
    if (separators === null) return null;

    const normalizedNumber = `${signText}${separators.magnitude}${exponentParts.exponentText}`;
    const isPercentage = decoration.unitsId === 'percentage';
    const numericValue = isPercentage ? convertNormalizedNumber(shiftDecimalPoint(normalizedNumber), true) : convertNormalizedNumber(normalizedNumber, separators.hasFraction); // Step 6.
    if (numericValue === null) return null;

    // Built field by field, because spreading the parts made the reading of every number noticeably slower.
    return {
        currencySymbolId: decoration.currencySymbolId,
        decimalSeparator: separators.decimalSeparator,
        fractionDigitCount: separators.fractionDigitCount,
        groupingCharacter: hasSpaceGrouping ? ' ' : separators.groupingCharacter,
        hasBrackets: decoration.hasBrackets,
        hasFraction: separators.hasFraction,
        hasTrailingMinus: decoration.hasTrailingMinus,
        isCurrencySuffix: decoration.isCurrencySuffix,
        isPercentagePrefix: decoration.isPercentagePrefix,
        isPlain: false,
        isScientific: exponentParts.exponentText !== '',
        isSeparatorAmbiguous: separators.isSeparatorAmbiguous,
        normalizedNumber,
        writtenNumber: writtenText,
        numericValue,
        unitsId: decoration.unitsId
    };
}

// ── Step 1: Plain Numbers ─ Most numbers are only digits, so they skip the other steps, which read them the same way
// but many times slower. It takes a sign, digits, one '.' or ',' with digits both sides, and an exponent. A decimal of
// any length is read here, because a long one, such as '14.254177627300376', is common in data. Anything else, such as
// a currency, a space or a second separator, takes the other steps.
function readPlainNumber(trimmedValue: string, decimalSeparatorId: DecimalSeparatorId | undefined): NumberReading | undefined {
    const { length } = trimmedValue;
    if (length === 0) return undefined;

    const digitsStart = countSignCharacters(trimmedValue);
    let separatorIndex = -1;
    let exponentIndex = -1;
    for (let index = digitsStart; index < length; index++) {
        const code = trimmedValue.codePointAt(index) ?? 0;
        if (code >= DIGIT_ZERO_CODE_POINT && code <= DIGIT_NINE_CODE_POINT) continue;
        if (index === digitsStart) return undefined;
        if ((code === SMALL_E_CODE_POINT || code === CAPITAL_E_CODE_POINT) && hasExponentDigits(trimmedValue, index + 1)) {
            exponentIndex = index;
            break;
        }
        if (separatorIndex !== -1 || (code !== POINT_CODE_POINT && code !== COMMA_CODE_POINT)) return undefined;
        separatorIndex = index;
    }
    if (length === digitsStart) return undefined;

    const hasSeparator = separatorIndex !== -1;
    const isScientific = exponentIndex !== -1;
    const mantissaEnd = isScientific ? exponentIndex : length;
    const separatorDigitCount = hasSeparator ? mantissaEnd - separatorIndex - 1 : 0;
    if (hasSeparator && separatorDigitCount === 0) return undefined; // '5.' is how some exports write a whole number.
    const isPoint = hasSeparator && trimmedValue.codePointAt(separatorIndex) === POINT_CODE_POINT;
    if (isScientific || (hasSeparator && (!isPoint || separatorDigitCount === 3)))
        return readSeparatedNumber(trimmedValue, decimalSeparatorId, digitsStart, separatorIndex, exponentIndex);

    const hasFraction = hasSeparator;
    if (!hasFraction && length > MAX_PLAIN_NUMBER_LENGTH) return undefined;
    const fractionDigitCount = separatorDigitCount;
    const numericValue = Number(trimmedValue);
    if (!Number.isFinite(numericValue)) return undefined; // Too large to be a number, which the other steps turn away.
    return {
        currencySymbolId: undefined,
        decimalSeparator: hasFraction ? '.' : undefined,
        fractionDigitCount,
        groupingCharacter: undefined,
        hasBrackets: false,
        hasFraction,
        hasTrailingMinus: false,
        isCurrencySuffix: false,
        isPercentagePrefix: false,
        isPlain: true,
        isScientific: false,
        isSeparatorAmbiguous: false,
        normalizedNumber: trimmedValue,
        writtenNumber: digitsStart === 0 ? trimmedValue : trimmedValue.slice(digitsStart),
        numericValue,
        unitsId: 'plain'
    };
}

// The value of the plainest numbers alone: a sign, digits, and a '.' with digits both sides, but not three after it,
// which could be a thousands group. Most numbers of a file are written this way, and a load needs only their value, so
// this spares it the rest of a reading. Any other value is undefined, and takes 'readNumber', which reads these the
// same way.
function readPlainNumberValue(trimmedValue: string): number | undefined {
    const { length } = trimmedValue;
    const digitsStart = countSignCharacters(trimmedValue);
    if (length === digitsStart) return undefined;
    let pointIndex = -1;
    for (let index = digitsStart; index < length; index++) {
        const code = trimmedValue.codePointAt(index) ?? 0;
        if (code >= DIGIT_ZERO_CODE_POINT && code <= DIGIT_NINE_CODE_POINT) continue;
        if (code !== POINT_CODE_POINT || pointIndex !== -1 || index === digitsStart) return undefined;
        pointIndex = index;
    }
    const fractionDigitCount = pointIndex === -1 ? -1 : length - pointIndex - 1;
    if (fractionDigitCount === 0 || fractionDigitCount === 3 || (pointIndex === -1 && length > MAX_PLAIN_NUMBER_LENGTH)) return undefined;
    const numericValue = Number(trimmedValue);
    return Number.isFinite(numericValue) ? numericValue : undefined;
}

// An optional sign, then digits to the end of the text.
function hasExponentDigits(text: string, startIndex: number): boolean {
    const firstCode = text.codePointAt(startIndex) ?? 0;
    const digitsStart = firstCode === PLUS_CODE_POINT || firstCode === MINUS_CODE_POINT ? startIndex + 1 : startIndex;
    if (digitsStart >= text.length) return false;
    for (let index = digitsStart; index < text.length; index++) {
        const code = text.codePointAt(index) ?? 0;
        if (code < DIGIT_ZERO_CODE_POINT || code > DIGIT_NINE_CODE_POINT) return false;
    }
    return true;
}

// A plain number that needs more than its digits read: one with an exponent, a ',', or three digits after its
// separator. Three digits after a lone separator could be a thousands group, as in '1,234', unless more than three
// digits or a zero come before it. Such a number reads as a decimal, and is marked for its column to settle, unless
// 'decimalSeparatorId' says the separator is the other one, which makes it a whole number. The other steps read all
// of these the same way.
function readSeparatedNumber(
    trimmedValue: string,
    decimalSeparatorId: DecimalSeparatorId | undefined,
    digitsStart: number,
    separatorIndex: number,
    exponentIndex: number
): NumberReading | undefined {
    const hasSeparator = separatorIndex !== -1;
    const isScientific = exponentIndex !== -1;
    const mantissaEnd = isScientific ? exponentIndex : trimmedValue.length;
    const separator = hasSeparator ? trimmedValue.charAt(separatorIndex) : undefined;
    const wholeText = trimmedValue.slice(digitsStart, hasSeparator ? separatorIndex : mantissaEnd);
    const separatedText = hasSeparator ? trimmedValue.slice(separatorIndex + 1, mantissaEnd) : '';
    const isThousandsShape = separatedText.length === 3 && wholeText.length <= 3 && !wholeText.startsWith('0');
    const isGrouped = isThousandsShape && decimalSeparatorId !== undefined && decimalSeparatorId !== separator;
    const hasFraction = hasSeparator && !isGrouped;

    const magnitude = hasFraction ? `${wholeText}.${separatedText}` : `${wholeText}${separatedText}`;
    const exponentText = isScientific ? `e${trimmedValue.slice(exponentIndex + 1)}` : '';
    const normalizedNumber = `${trimmedValue.slice(0, digitsStart)}${magnitude}${exponentText}`;
    const numericValue = Number(normalizedNumber);
    if (!Number.isFinite(numericValue)) return undefined; // Too large to be a number, which the other steps turn away.
    return {
        currencySymbolId: undefined,
        decimalSeparator: hasFraction ? separator : undefined,
        fractionDigitCount: hasFraction ? separatedText.length : 0,
        groupingCharacter: isGrouped ? separator : undefined,
        hasBrackets: false,
        hasFraction,
        hasTrailingMinus: false,
        isCurrencySuffix: false,
        isPercentagePrefix: false,
        isPlain: hasFraction && separator === '.' && !isScientific,
        isScientific,
        isSeparatorAmbiguous: isThousandsShape && !isGrouped,
        normalizedNumber,
        writtenNumber: trimmedValue.slice(digitsStart),
        numericValue,
        unitsId: 'plain'
    };
}

// ── Step 2: Decoration ─ Accounting negatives first, because a bracket or trailing minus can wrap a percentage or
// currency. A bracket can also sit inside them, as in '$(5.00)'. A currency written in letters comes off before any of
// this, because its letters would otherwise turn the value away as text.
function removeDecoration(normalizedText: string, namedCurrency: NumberCurrency | undefined): NumberDecoration {
    const { hasBrackets, hasTrailingMinus, signedText } = convertAccountingNegative(normalizedText);
    const decoration: NumberDecoration = {
        body: signedText,
        currencySymbolId: undefined,
        hasBrackets,
        hasTrailingMinus,
        isCurrencySuffix: false,
        isPercentagePrefix: false,
        unitsId: 'plain'
    };

    // A value with a currency as well as a percent sign is neither, so it is left as text.
    const percentage = extractPercentage(signedText);
    if (percentage !== undefined && (namedCurrency !== undefined || extractCurrency(percentage.body) !== undefined)) return { ...decoration, body: '' };
    if (percentage !== undefined) return wrapInnerBrackets({ ...decoration, ...percentage, unitsId: 'percentage' });

    const currency = extractCurrency(signedText) ?? namedCurrency;
    if (currency === undefined) return decoration;
    const body = currency === namedCurrency ? signedText : currency.body;
    return wrapInnerBrackets({ ...decoration, ...currency, body, unitsId: 'currency' });
}

// Takes a currency written in letters off the value's start or end, past any sign, bracket or space. A run of letters
// longer than any name is given up at once, so a long text costs no more than a short one.
function splitNamedCurrency(value: string): NumberCurrency | undefined {
    let nameStart = 0;
    while (nameStart < value.length && isCurrencyNameBoundary(value, nameStart)) nameStart++;
    let nameEnd = nameStart;
    while (nameEnd < value.length && nameEnd - nameStart <= MAX_CURRENCY_NAME_LENGTH && isCurrencyNameCharacter(value, nameEnd)) nameEnd++;
    if (nameEnd > nameStart && nameEnd - nameStart <= MAX_CURRENCY_NAME_LENGTH) {
        const leadingName = value.slice(nameStart, nameEnd);
        if (CURRENCY_NAMES.has(leadingName))
            return { body: `${value.slice(0, nameStart)}${value.slice(nameEnd).trimStart()}`, currencySymbolId: leadingName, isCurrencySuffix: false };
    }

    let nameFinish = value.length;
    while (nameFinish > 0 && isCurrencyNameBoundary(value, nameFinish - 1)) nameFinish--;
    let nameOpening = nameFinish;
    while (nameOpening > 0 && nameFinish - nameOpening <= MAX_CURRENCY_NAME_LENGTH && isCurrencyNameCharacter(value, nameOpening - 1)) nameOpening--;
    if (nameOpening === nameFinish || nameFinish - nameOpening > MAX_CURRENCY_NAME_LENGTH) return undefined;
    const trailingName = value.slice(nameOpening, nameFinish);
    return CURRENCY_NAMES.has(trailingName)
        ? { body: `${value.slice(0, nameOpening).trimEnd()}${value.slice(nameFinish)}`, currencySymbolId: trailingName, isCurrencySuffix: true }
        : undefined;
}

function isCurrencyNameBoundary(value: string, index: number): boolean {
    return CURRENCY_NAME_BOUNDARY_CODE_POINTS.has(value.codePointAt(index));
}

// Not a digit, a boundary or a space. Letters outside ASCII and the dots in names such as 'Fr.' are all name
// characters. Only a character outside ASCII needs the slower check for the other kinds of space.
function isCurrencyNameCharacter(value: string, index: number): boolean {
    const codePoint = value.codePointAt(index) ?? 0;
    const isDigitOrSpace = codePoint <= LAST_WHITESPACE_CODE_POINT || (codePoint >= DIGIT_ZERO_CODE_POINT && codePoint <= DIGIT_NINE_CODE_POINT);
    return !isDigitOrSpace && !CURRENCY_NAME_BOUNDARY_CODE_POINTS.has(codePoint) && (codePoint <= LAST_ASCII_CODE_POINT || value.charAt(index).trim() !== '');
}

// Turns '(5)' and '5-' into '-5'. A value that already has a sign is left as it is, and fails later, because '-5-' and
// '(+5)' say two things about the sign.
function convertAccountingNegative(text: string): { hasBrackets: boolean; hasTrailingMinus: boolean; signedText: string } {
    const hasBrackets = text.startsWith('(') && text.endsWith(')');
    const hasTrailingMinus = !hasBrackets && text.endsWith('-');
    const unchanged = { hasBrackets: false, hasTrailingMinus: false, signedText: text };
    if (!hasBrackets && !hasTrailingMinus) return unchanged;

    const inner = text.slice(hasBrackets ? 1 : 0, -1).trim();
    return inner === '' || /^[+-]/.test(inner) ? unchanged : { hasBrackets, hasTrailingMinus, signedText: `-${inner}` };
}

function wrapInnerBrackets(decoration: NumberDecoration): NumberDecoration {
    const { hasBrackets, signedText } = convertAccountingNegative(decoration.body);
    return hasBrackets ? { ...decoration, body: signedText, hasBrackets } : decoration;
}

// A percent sign usually follows the number, but comes first in Turkish.
function extractPercentage(signedText: string): Pick<NumberDecoration, 'body' | 'isPercentagePrefix'> | undefined {
    const { remainder, sign } = consumeSignPrefix(signedText);
    const isSuffix = remainder.endsWith('%');
    if (!isSuffix && !remainder.startsWith('%')) return undefined;
    const body = (isSuffix ? remainder.slice(0, -1) : remainder.slice(1)).trim();
    return body === '' ? undefined : { body: `${sign}${body}`, isPercentagePrefix: !isSuffix };
}

// A symbol can come before or after the number, and the sign before the symbol stays in the body.
function extractCurrency(signedText: string): NumberCurrency | undefined {
    const { remainder, sign } = consumeSignPrefix(signedText);

    const prefixSymbol = CURRENCY_SYMBOLS.find((symbol) => remainder.startsWith(symbol));
    const prefixBody = prefixSymbol === undefined ? '' : remainder.slice(prefixSymbol.length).trim();
    if (prefixBody !== '') return { body: `${sign}${prefixBody}`, currencySymbolId: prefixSymbol, isCurrencySuffix: false };

    const suffixSymbol = CURRENCY_SYMBOLS.find((symbol) => remainder.endsWith(symbol));
    const suffixBody = suffixSymbol === undefined ? '' : remainder.slice(0, remainder.length - suffixSymbol.length).trim();
    return suffixBody === '' ? undefined : { body: `${sign}${suffixBody}`, currencySymbolId: suffixSymbol, isCurrencySuffix: true };
}

function consumeSignPrefix(value: string): { remainder: string; sign: string } {
    const firstCharacter = value.charAt(0);
    return firstCharacter === '+' || firstCharacter === '-' ? { remainder: value.slice(1).trimStart(), sign: firstCharacter } : { remainder: value, sign: '' };
}

// ── Step 3: Digits ─ Every later step reads ASCII digits, a plain minus and no spaces. Spaces are only allowed as
// thousands groups, because taking out any others joins separate numbers, such as those of a phone number, into one.
function compactNumberText(body: string): { compactText: string; hasSpaceGrouping: boolean; writtenText: string } {
    const { remainder, sign } = consumeSignPrefix(body);
    if (!/\s/.test(remainder)) return { compactText: sign === '' ? remainder : `${sign}${remainder}`, hasSpaceGrouping: false, writtenText: remainder };
    const isSpaceGrouped = SPACE_GROUPED_NUMBER_REGEX.test(remainder);
    return { compactText: isSpaceGrouped ? `${sign}${remainder.replaceAll(/\s/g, '')}` : '', hasSpaceGrouping: isSpaceGrouped, writtenText: remainder };
}

function normalizeNumberCharacters(value: string): string {
    if (!NON_ASCII_REGEX.test(value)) return value;

    let normalized = '';
    for (const character of value) normalized += CHARACTER_REPLACEMENTS.get(character) ?? translateDigitCharacter(character);
    return normalized;
}

function translateDigitCharacter(character: string): string {
    const codePoint = character.codePointAt(0) ?? 0;
    const range = DIGIT_SCRIPT_RANGES.find(({ end, start }) => codePoint >= start && codePoint <= end);
    return range === undefined ? character : String.fromCodePoint(DIGIT_ZERO_CODE_POINT + codePoint - range.start);
}

// A sign can only open the text or follow an 'e'.
function hasOnlyNumberCharacters(compactText: string): boolean {
    if (compactText === '') return false;
    let previousCharacter = '';
    for (const character of compactText) {
        const isSign = character === '+' || character === '-';
        if (isSign && previousCharacter !== '' && previousCharacter !== 'e' && previousCharacter !== 'E') return false;
        if (!isSign && !isNumberCharacter(character)) return false;
        previousCharacter = character;
    }
    return true;
}

function isNumberCharacter(character: string): boolean {
    return isDigitCharacter(character) || character === 'e' || character === 'E' || DECIMAL_SEPARATOR_SET.has(character) || GROUPING_CHARACTER_SET.has(character);
}

function isDigitCharacter(character: string): boolean {
    return character >= '0' && character <= '9';
}

// ── Step 4: Exponent
function splitExponent(unsignedText: string): { exponentText: string; mantissa: string } | null {
    const exponentIndex = unsignedText.search(/e/i);
    if (exponentIndex === -1) return { exponentText: '', mantissa: unsignedText };

    const exponentDigits = unsignedText.slice(exponentIndex + 1);
    return EXPONENT_DIGITS_REGEX.test(exponentDigits) ? { exponentText: `e${exponentDigits}`, mantissa: unsignedText.slice(0, exponentIndex) } : null;
}

// ── Step 5: Separators ─ A separator used once may be the decimal mark, the last one first. Failing that, every
// separator is grouping.
function readSeparators(writtenMantissa: string, decimalSeparatorId: DecimalSeparatorId | undefined): NumberSeparators | null {
    const mantissa = TRAILING_POINT_REGEX.test(writtenMantissa) ? writtenMantissa.slice(0, -1) : writtenMantissa; // '5.' is how some exports write a whole number.
    const wholeSeparators = { decimalSeparator: undefined, fractionDigitCount: 0, hasFraction: false, isSeparatorAmbiguous: false };
    if (WHOLE_NUMBER_REGEX.test(mantissa)) return { ...wholeSeparators, groupingCharacter: undefined, magnitude: mantissa };

    for (const separator of findDecimalCandidates(mantissa)) {
        const isSeparatorAmbiguous = isAmbiguousSeparator(mantissa, separator);
        if (isSeparatorAmbiguous && decimalSeparatorId !== undefined && separator !== decimalSeparatorId) continue;
        const parts = readDecimalParts(mantissa, separator);
        if (parts !== null) {
            const { fraction, whole } = parts;
            return {
                decimalSeparator: separator,
                fractionDigitCount: fraction.length,
                groupingCharacter: findGroupingCharacter(mantissa, separator),
                hasFraction: true,
                isSeparatorAmbiguous,
                magnitude: `${whole}.${fraction}`
            };
        }
    }

    const wholeDigits = isGroupingValid(mantissa) ? removeGroupingCharacters(mantissa) : null;
    return wholeDigits === null || wholeDigits === '' ? null : { ...wholeSeparators, groupingCharacter: findGroupingCharacter(mantissa, undefined), magnitude: wholeDigits };
}

// The separators used exactly once, the last in the text first.
function findDecimalCandidates(mantissa: string): string[] {
    return DECIMAL_SEPARATORS.filter((separator) => mantissa.includes(separator) && mantissa.indexOf(separator) === mantissa.lastIndexOf(separator)).toSorted(
        (left, right) => mantissa.lastIndexOf(right) - mantissa.lastIndexOf(left)
    );
}

// A lone '.' or ',' with three digits after it could be a decimal or a thousands separator. A leading zero rules out
// thousands, because a number written with groups does not start with one.
function isAmbiguousSeparator(mantissa: string, separator: string): boolean {
    return (separator === '.' || separator === ',') && !mantissa.startsWith('0') && isThousandsGroupShape(mantissa, separator);
}

function isThousandsGroupShape(mantissa: string, separator: string): boolean {
    return mantissa.length - mantissa.indexOf(separator) - 1 === 3 && isGroupingValid(mantissa);
}

// The fraction holds only digits, because grouping never runs past the decimal mark.
function readDecimalParts(mantissa: string, separator: string): { fraction: string; whole: string } | null {
    const separatorIndex = mantissa.indexOf(separator);
    const wholeText = mantissa.slice(0, separatorIndex);
    const fraction = mantissa.slice(separatorIndex + separator.length);
    if (!WHOLE_NUMBER_REGEX.test(fraction) || !isGroupingValid(wholeText)) return null;

    const whole = removeGroupingCharacters(wholeText);
    return whole === null ? null : { fraction, whole: whole === '' ? '0' : whole };
}

// One grouping character throughout, with three-digit groups, or the Indian two-digit groups before a last group of
// three. Read in one pass, because every number with a separator is checked, some of them several times.
function isGroupingValid(text: string): boolean {
    let groupingCharacter: string | undefined;
    let groupLength = 0;
    const allGroupLengths: number[] = [];
    for (const character of text) {
        if (isDigitCharacter(character)) {
            groupLength++;
            continue;
        }
        const separator = character === '’' ? "'" : character; // Both apostrophes are the same character.
        if (!GROUPING_CHARACTER_SET.has(separator) || (groupingCharacter !== undefined && separator !== groupingCharacter)) return false;
        groupingCharacter = separator;
        allGroupLengths.push(groupLength);
        groupLength = 0;
    }
    if (groupingCharacter === undefined) return true; // Empty, or only digits.
    allGroupLengths.push(groupLength);

    const [firstGroupLength = 0, ...groupLengths] = allGroupLengths;
    const hasValidGroupLengths = firstGroupLength > 0 && firstGroupLength <= 3 && !groupLengths.includes(0);
    return hasValidGroupLengths && (groupLengths.every((length) => length === 3) || isIndianGroupLengths(groupLengths));
}

// Two-digit groups before a last group of three, as in '12,34,567'.
function isIndianGroupLengths(groupLengths: number[]): boolean {
    return groupLengths.length >= 2 && groupLengths.at(-1) === 3 && groupLengths.slice(0, -1).every((length) => length === 2);
}

function removeGroupingCharacters(text: string): string | null {
    let digits = '';
    for (const character of text) {
        if (isDigitCharacter(character)) digits += character;
        else if (!GROUPING_CHARACTER_SET.has(character)) return null;
    }
    return digits;
}

function findGroupingCharacter(mantissa: string, decimalSeparator: string | undefined): string | undefined {
    for (const character of mantissa) if (character !== decimalSeparator && !isDigitCharacter(character)) return character;
    return undefined;
}

// ── Step 6: Value ─ A whole number too large to be exact is a bigint. One too large for 64 bits is not a number at all:
// such long runs of digits are codes, such as card or account numbers, which no store can hold as a number and no one
// adds up, so they are read as text.
function convertNormalizedNumber(normalizedNumber: string, hasFraction: boolean): bigint | number | null {
    if (!hasFraction && normalizedNumber.length > MAX_BIGINT_SAFE_LENGTH && EXPONENT_DIGITS_REGEX.test(normalizedNumber)) {
        const bigintValue = BigInt(normalizedNumber);
        if (bigintValue > MAX_INT64 || bigintValue < MIN_INT64) return null;
        if (bigintValue > MAX_SAFE_BIGINT || bigintValue < MIN_SAFE_BIGINT) return bigintValue;
    }
    const numberValue = Number(normalizedNumber);
    return Number.isFinite(numberValue) ? numberValue : null;
}

// Moves the decimal point two places to the left in the text, so '12.5' becomes '0.125' exactly. Dividing by 100 would
// not, because 1.1 / 100 is 0.011000000000000001.
function shiftDecimalPoint(normalizedNumber: string): string {
    const exponentMatch = EXPONENT_REGEX.exec(normalizedNumber);
    if (exponentMatch !== null) return `${normalizedNumber.slice(0, exponentMatch.index)}e${String(Number(exponentMatch[1]) - PERCENTAGE_DECIMAL_SHIFT)}`;

    const signText = normalizedNumber.slice(0, countSignCharacters(normalizedNumber));
    const [whole = '', fraction = ''] = normalizedNumber.slice(signText.length).split('.', 2);
    const paddedWhole = whole.padStart(PERCENTAGE_DECIMAL_SHIFT + 1, '0');
    return `${signText}${paddedWhole.slice(0, -PERCENTAGE_DECIMAL_SHIFT)}.${paddedWhole.slice(-PERCENTAGE_DECIMAL_SHIFT)}${fraction}`;
}

// ── Describing ─ What the callers report about a reading.
function determineNumberSubtype({ hasFraction }: NumberReading, numericValue: number): 'decimal' | 'integer' {
    return !hasFraction && Number.isSafeInteger(numericValue) ? 'integer' : 'decimal';
}

// One of three fixed keys, not text built for each value, because a key is looked up several times for every value and
// a fixed one is found far faster.
function determineNumberTypeKey(reading: NumberReading): string {
    if (typeof reading.numericValue === 'bigint') return 'numeric.bigint';
    return determineNumberSubtype(reading, reading.numericValue) === 'integer' ? 'numeric.integer' : 'numeric.decimal';
}

function determineProvenDecimalSeparator({ decimalSeparator, groupingCharacter, isSeparatorAmbiguous }: NumberReading): DecimalSeparatorId | undefined {
    if (isSeparatorAmbiguous) return undefined;
    if (decimalSeparator === '.' || decimalSeparator === ',') return decimalSeparator;
    if (groupingCharacter === ',') return '.';
    return groupingCharacter === '.' ? ',' : undefined;
}

function constructNumericMeasure(reading: NumberReading): NumericMeasure {
    return { decimalPlaces: countDecimalPlaces(reading), numericValue: reading.numericValue, wholeDigitCount: countWholeDigits(reading) };
}

// As written, before any shift for a percentage. Scientific notation moves the decimal point by its exponent, so '1e-5'
// has five decimal places.
function countDecimalPlaces({ fractionDigitCount, hasFraction, isScientific, normalizedNumber }: NumberReading): number {
    const writtenDecimalPlaces = hasFraction ? fractionDigitCount : 0;
    return isScientific ? Math.max(writtenDecimalPlaces - Number(EXPONENT_REGEX.exec(normalizedNumber)?.[1] ?? 0), 0) : writtenDecimalPlaces;
}

// Zero before the decimal point still counts as one digit, as it is written. Scientific notation hides the digits, so
// they come from the size of the number.
function countWholeDigits({ isScientific, normalizedNumber, numericValue }: NumberReading): number {
    if (isScientific) {
        const size = Math.abs(Number(numericValue));
        return Math.max(Math.floor(Math.log10(size)) + 1, 1);
    }

    const pointIndex = normalizedNumber.indexOf('.');
    const wholeEnd = pointIndex === -1 ? normalizedNumber.length : pointIndex;
    let wholeStart = countSignCharacters(normalizedNumber);
    while (wholeStart < wholeEnd && normalizedNumber.charAt(wholeStart) === '0') wholeStart++;
    return Math.max(wholeEnd - wholeStart, 1);
}

function countSignCharacters(text: string): number {
    return text.startsWith('-') || text.startsWith('+') ? 1 : 0;
}

// Describes how a number is written: its digits, each a '9', with its separators, decoration and accounting negative,
// but not its sign. So '99' and '99,9' differ, and '1,234.50' and '9,876.54' share '9,999.99'.
function buildNumberFormatId(reading: NumberReading): string {
    const { currencySymbolId, hasBrackets, hasTrailingMinus, isCurrencySuffix, isPercentagePrefix, unitsId, writtenNumber } = reading;
    if (reading.isPlain && writtenNumber.length <= MAX_KEPT_FORMAT_LENGTH) return selectPlainNumberFormatId(writtenNumber.length, reading.fractionDigitCount);
    const numberText = buildNumberMask(writtenNumber);
    let formatId = numberText;
    if (unitsId === 'percentage') formatId = isPercentagePrefix ? `%${numberText}` : `${numberText}%`;
    else if (currencySymbolId !== undefined) formatId = isCurrencySuffix ? `${numberText}${currencySymbolId}` : `${currencySymbolId}${numberText}`;
    if (hasBrackets) return `(${formatId})`;
    return hasTrailingMinus ? `${formatId}-` : formatId;
}

// A plain number has no decoration, so its format is its digits and its '.'. The same text is given each time, because
// most numbers are plain, few formats are in use, and a format built afresh for every value is slow to count.
function selectPlainNumberFormatId(writtenLength: number, fractionDigitCount: number): string {
    const key = writtenLength * (MAX_KEPT_FORMAT_LENGTH + 1) + fractionDigitCount;
    let formatId = PLAIN_NUMBER_FORMAT_IDS.get(key);
    if (formatId === undefined) {
        formatId = fractionDigitCount === 0 ? '9'.repeat(writtenLength) : `${'9'.repeat(writtenLength - fractionDigitCount - 1)}.${'9'.repeat(fractionDigitCount)}`;
        PLAIN_NUMBER_FORMAT_IDS.set(key, formatId);
    }
    return formatId;
}

// Each digit becomes a '9' and every kind of space a plain one. Digits in other scripts were made ASCII before this. A
// loop over the characters, because it is several times faster than replacing with a regular expression.
function buildNumberMask(writtenNumber: string): string {
    if (WHOLE_NUMBER_REGEX.test(writtenNumber)) return '9'.repeat(writtenNumber.length); // Most numbers are only digits.
    let numberMask = '';
    for (const character of writtenNumber) {
        if (isDigitCharacter(character)) numberMask += '9';
        else numberMask += character.trim() === '' ? ' ' : character;
    }
    return numberMask;
}

function deriveNumericSign(normalizedNumber: string): NumericSignId {
    const [mantissa = ''] = normalizedNumber.split(/e/i, 1);
    if (!/[1-9]/.test(mantissa)) return 'zero';
    return normalizedNumber.startsWith('-') ? 'negative' : 'positive';
}
