// ── DPUse Framework
import type { ColumnReadingConfig, ParsedRecord, PreviewValueStateId, StoreValue } from '@dpuse/dpuse-shared';

// ── Local Framework
import { inferBooleanValue } from '@/dataTypes/inference/booleanInference';
import { inferTemporalValue } from '@/dataTypes/inference/temporalInference';
import { isBlankValue } from '@/dataTypes/columnTally';
import { convertNumericValue, readNumericUnits } from '@/dataTypes/inference/numericInference';
import { isDefiniteNullValue, isVoidValue } from '@/dataTypes/inference/classification';
import { isTextFormatId, isTextFormatValue } from '@/dataTypes/inference/textFormats';

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const DIGIT_NINE_CODE = 0x39;
const DIGIT_ZERO_CODE = 0x30;
const PLUS_CODE = 0x2b; // '+', ',', '-' and '.' follow one another.
const POINT_CODE = 0x2e;
const SPACE_CODE = 0x20;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Says what each value is, the way a load would treat it, one array of states for each record. A record too short to
// reach a column has that value empty.
export function classifyRecordValues(parsedRecords: ParsedRecord[], columnConfigs: ColumnReadingConfig[]): PreviewValueStateId[][] {
    return parsedRecords.map((parsedRecord) =>
        columnConfigs.map((columnConfig, columnIndex) => {
            if (columnConfig.derivedFromColumnIndex != null) return deriveValue(parsedRecord, columnConfig) == null ? 'empty' : 'valid';
            const parsedValue = parsedRecord[columnIndex];
            return parsedValue == null ? 'empty' : classifyRecordValue(parsedValue, columnConfig);
        })
    );
}

// The unit of the record's number in the column it comes from: its currency, such as 'USD' or '€', or '%'. A number
// with no unit has none.
export function deriveValue(parsedRecord: ParsedRecord, { derivedFromColumnIndex }: ColumnReadingConfig): StoreValue {
    const sourceValue = derivedFromColumnIndex == null ? undefined : parsedRecord[derivedFromColumnIndex];
    if (sourceValue == null || hasNoUnitCharacter(sourceValue)) return null; // Most values in a wide file are empty or plain numbers, so they are turned away before the number is read.
    const trimmedValue = sourceValue.trim();
    if (trimmedValue === '') return null;
    const units = readNumericUnits(trimmedValue);
    if (units === null) return null;
    return units.unitsId === 'percentage' ? '%' : (units.currencySymbolId ?? null);
}

// Reads a value as its column's audited type, with no guessing, and with the column's date order and decimal separator.
// A void value, or one that does not fit the type, becomes null. Text is kept as written, blank values and null words
// included, because in a text column both can be data.
export function convertValue(value: string | null, columnConfig: ColumnReadingConfig): StoreValue {
    if (value == null) return null;
    const trimmedValue = value.trim();
    if (columnConfig.dataTypeId === 'string') return isTextValueEmpty(trimmedValue, columnConfig) ? null : value;
    if (isVoidValue(trimmedValue)) return null;

    switch (columnConfig.dataTypeId) {
        case 'boolean':
            return inferBooleanValue(trimmedValue, columnConfig)?.inferredValue ?? null;
        case 'numeric':
            return convertNumericValue(trimmedValue, columnConfig);
        case 'temporal':
            return inferTemporalValue(trimmedValue, columnConfig)?.inferredValue ?? null;
        case 'unknown':
            return null;
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Only digits, signs, separators and spaces, so the value holds no currency and no percent sign, whether or not it is a
// number. An exponent's 'e' is left out, because a currency can be written with that letter.
function hasNoUnitCharacter(value: string): boolean {
    for (let index = 0; index < value.length; index++) {
        const code = value.codePointAt(index) ?? 0;
        const isDigit = code >= DIGIT_ZERO_CODE && code <= DIGIT_NINE_CODE;
        if (!isDigit && code !== SPACE_CODE && (code < PLUS_CODE || code > POINT_CODE)) return false;
    }
    return true;
}

// In a text column, a word such as 'NULL' is always no value. A blank value, such as '""' or only spaces, and a word such
// as 'NA' are text, unless the user chose to read them as no value, because both can be data.
function isTextValueEmpty(trimmedValue: string, columnConfig: ColumnReadingConfig): boolean {
    return trimmedValue === ''
        ? columnConfig.blankValuesAreEmpty === true
        : isDefiniteNullValue(trimmedValue) || (columnConfig.nullWordsAreEmpty === true && isVoidValue(trimmedValue));
}

function classifyRecordValue(value: string | null, columnConfig: ColumnReadingConfig): PreviewValueStateId {
    if (isBlankValue(value)) return 'blank';
    if (value == null || value.trim() === '') return 'empty';
    const isNull = columnConfig.dataTypeId === 'string' ? isTextValueEmpty(value.trim(), columnConfig) : isVoidValue(value.trim());
    if (isNull) return 'null';
    if (isTextFormatId(columnConfig.dataSubtypeId)) return isTextFormatValue(value.trim(), columnConfig.dataSubtypeId) ? 'valid' : 'invalid'; // Loaded as written either way, but only text written its way fits a text subtype.
    return columnConfig.dataTypeId === 'unknown' || convertValue(value, columnConfig) != null ? 'valid' : 'invalid';
}
