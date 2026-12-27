/**
 * Data type inference.
 */

// Framework dependencies.
import type { ColumnAuditConfig } from '@dpuse/dpuse-shared';
import { inferBooleanValue } from '@/dataTypes/inference/booleanInference';
import type { InferenceResult } from '@/dataTypes/inference/inferenceResult';
import { inferNumericValue } from '@/dataTypes/inference/numericInference';
import { inferStringValue } from '@/dataTypes/inference/stringInference';
import { inferTemporalValue } from '@/dataTypes/inference/temporalInference';
import { NULL_VALUE_STRINGS } from '@/dataTypes';

/**
 * Infer values for parsed record.
 */
// function inferValues(parsedRecord: ParsedRecord, columnConfigs: ColumnAuditConfig[], hasLeadingRecord: boolean): InferenceRecord {
//     return parsedRecord.map((parsedValue, columnIndex) => {
//         let columnConfig = columnConfigs[columnIndex];
//         if (!columnConfig) {
//             columnConfig = constructDefaultColumnAuditConfig(`Column ${String(columnIndex + 1)}`);
//             columnConfigs[columnIndex] = columnConfig;
//         }
//         return inferValue(parsedValue.value, parsedValue.valueWasQuoted, columnConfig, hasLeadingRecord);
//     });
// }

/**
 * Infer value.
 */
function inferValue(value: string | null, columnConfig: ColumnAuditConfig, hasLeadingRecord: boolean): InferenceResult {
    const inferenceResult = inferUncountedValue(value, columnConfig);
    if (inferenceResult.dataTypeId === 'unknown') return inferenceResult;

    const inferenceTypeId = inferenceResult.dataTypeId + (inferenceResult.dataSubtypeId === undefined ? '' : `.${inferenceResult.dataSubtypeId}`);
    if (hasLeadingRecord) {
        const headerInferenceCount = columnConfig.inferenceCounts[inferenceTypeId] ?? 0;
        columnConfig.leadingInferenceCounts[inferenceTypeId] = headerInferenceCount + 1;
    }
    const inferenceCount = columnConfig.inferenceCounts[inferenceTypeId] ?? 0;
    columnConfig.inferenceCounts[inferenceTypeId] = inferenceCount + 1;

    return inferenceResult;
}

/**
 * Infer value, without counting it against its column.
 */
function inferUncountedValue(value: string | null, columnConfig: ColumnAuditConfig): InferenceResult {
    if (value == null) return { dataTypeId: 'unknown', dataSubtypeId: undefined, inputValue: null, inferredValue: null };

    const trimmedValue = value.trim();
    return NULL_VALUE_STRINGS.has(trimmedValue)
        ? { dataTypeId: 'unknown', dataSubtypeId: undefined, inputValue: trimmedValue, inferredValue: null }
        : infer(trimmedValue, columnConfig);
}

/**
 * Infers the data type of a primitive value.
 *
 * Non-string primitives are classified directly, while strings are
 * trimmed and passed through string-based type inference logic.
 */
function infer(trimmedValue: string, columnConfig: ColumnAuditConfig): InferenceResult {
    // if (value == null) throw new Error('Value cannot be null or undefined.');

    // if (typeof value === 'bigint')
    //     return {
    //         currencySymbolId: undefined,
    //         dataTypeId: 'numeric',
    //         decimalPlaces: 0,
    //         format: buildDigitFormatMask(value.toString()),
    //         inputValue: undefined,
    //         dataSubtypeId: 'bigint',
    //         unitsId: 'plain',
    //         inferredValue: value,
    //         signId: determineBigintSign(value)
    //     };
    // if (typeof value === 'boolean') return { dataTypeId: 'boolean', dataSubtypeId: undefined, inputValue: undefined, inferredValue: value };
    // if (typeof value === 'number')
    //     return {
    //         currencySymbolId: undefined,
    //         dataTypeId: 'numeric',
    //         decimalPlaces: determineNumberDecimalPlaces(value),
    //         format: buildDigitFormatMask(normalizePrimitiveNumberString(value)),
    //         inputValue: undefined,
    //         dataSubtypeId: Number.isInteger(value) ? 'integer' : 'decimal',
    //         unitsId: 'plain',
    //         inferredValue: value,
    //         signId: determineNumberSign(value)
    //     };
    // if (typeof value === 'string') return inferFromString(value, truncatedValue, isValueQuoted);

    return inferFromString(trimmedValue, columnConfig);

    // throw new Error('Value type not supported.');
}

/**
 * Infers the data type of a string using ordered heuristic checks.
 *
 * The value is trimmed and evaluated against known data type patterns
 * (boolean, percentage, currency, numeric, date/time). If no match is found,

 * the value is classified as a string.
 */
function inferFromString(trimmedValue: string, columnConfig: ColumnAuditConfig): InferenceResult {
    const booleanInferenceResult = inferBooleanValue(trimmedValue, columnConfig);
    if (booleanInferenceResult) return booleanInferenceResult;

    const numericInferenceResult = inferNumericValue(trimmedValue, columnConfig);
    if (numericInferenceResult !== null) return numericInferenceResult;

    const temporalInferenceResult = inferTemporalValue(trimmedValue, columnConfig);
    return temporalInferenceResult ?? inferStringValue(trimmedValue, columnConfig);
}

// function determineBigintSign(value: bigint): NumericSignId {
//     if (value === 0n) return 'zero';
//     return value > 0n ? 'positive' : 'negative';
// }

// function determineNumberSign(value: number): NumericSignId {
//     if (value === 0 || Object.is(value, -0)) return 'zero';
//     return value > 0 ? 'positive' : 'negative';
// }

// function determineNumberDecimalPlaces(value: number): number {
//     if (!Number.isFinite(value)) return 0;
//     if (Number.isInteger(value)) return 0;

//     const normalized = value.toString();
//     const decimalPoint = normalized.indexOf('.');
//     if (decimalPoint === -1) return 0;
//     const exponentIndex = normalized.search(/[eE]/);
//     const endIndex = exponentIndex === -1 ? normalized.length : exponentIndex;
//     return Math.max(endIndex - decimalPoint - 1, 0);
// }

// function normalizePrimitiveNumberString(value: number): string {
//     if (Object.is(value, -0)) return '-0';
//     return value.toString();
// }

/**
 * Construct default object column configuration.
 */
function constructDefaultColumnAuditConfig(defaultLabel = ''): ColumnAuditConfig {
    return {
        blankValueCount: undefined,
        dataTypeId: 'unknown',
        dataSubtypeId: undefined,
        dateOrderId: undefined,
        decimalSeparatorId: undefined,
        inferenceCounts: {},
        invalidDistinctValueCount: undefined,
        invalidFrequentValues: undefined,
        invalidValueCount: undefined,
        invalidValues: {},
        formatIssueIds: undefined,
        hasMissingValues: undefined,
        validIsUnique: undefined,
        label: { en: defaultLabel },
        leadingInferenceCounts: {},
        validMaxDecimals: undefined,
        validMaxSize: undefined,
        validMaxWholeDigits: undefined,
        validMinDecimals: undefined,
        validMinSize: undefined,
        validMinWholeDigits: undefined,
        emptyValueCount: undefined,
        nullValueCount: undefined,
        validFormats: {},
        validDistinctValueCount: undefined,
        validFrequentValues: undefined,
        validLeastFrequentValues: undefined,
        validSingleValueCount: undefined,
        validValueCount: undefined
    };
}

// Exposures.
export { constructDefaultColumnAuditConfig, infer, inferUncountedValue, inferValue };
