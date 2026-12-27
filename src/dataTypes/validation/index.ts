// Framework dependencies.
import { inferBooleanValue } from '@/dataTypes/inference/booleanInference';
import type { InferenceResult } from '@/dataTypes/inference/inferenceResult';
import { inferStringValue } from '@/dataTypes/inference/stringInference';
import { NULL_VALUE_STRINGS } from '@/dataTypes';
import type { ColumnAuditConfig, ParsedRecord } from '@dpuse/dpuse-shared';
import { inferDateTimeValue, inferDateValue, inferTimeValue } from '@/dataTypes/inference/temporalInference';

/**
 * Validate values from a parsed record.
 */
function validateValues(parsingRecord: ParsedRecord, columnConfigs: ColumnAuditConfig[]): ValidationResult[] {
    return parsingRecord.map((parsedValue, columnIndex) => {
        let columnConfig = columnConfigs[columnIndex];
        if (!columnConfig) {
            columnConfig = { dataTypeId: 'unknown', dataSubtypeId: undefined, inferenceCounts: {}, label: { en: `Column ${String(columnIndex + 1)}` } } as ColumnAuditConfig; // TODO: as assignment?
            columnConfigs[columnIndex] = columnConfig;
        }
        return validateValue(parsedValue, columnConfig);
    });
}

type ValidationResult = InferenceResult & { isValid: boolean | undefined };

/**
 * Construct invalid validation result.
 */
function constructInvalidResult(value: string, columnConfig: ColumnAuditConfig): ValidationResult {
    return { dataTypeId: columnConfig.dataTypeId, dataSubtypeId: columnConfig.dataSubtypeId, inputValue: value, inferredValue: null, isValid: false } as ValidationResult;
}

/**
 * Construct unknown validation result.
 */
function constructUnknownResult(value: string | null): ValidationResult {
    return { dataTypeId: 'unknown', dataSubtypeId: undefined, inputValue: value, inferredValue: null, isValid: undefined };
}

/**
 * Validate value.
 */
function validateValue(value: string | null, columnConfig: ColumnAuditConfig): ValidationResult {
    if (value == null) return constructUnknownResult(value);

    const trimmedValue = value.trim();
    if (NULL_VALUE_STRINGS.has(trimmedValue)) return constructUnknownResult(trimmedValue);

    let inferenceResult: InferenceResult | null;
    switch (columnConfig.dataTypeId) {
        case 'boolean':
            inferenceResult = inferBooleanValue(trimmedValue, columnConfig);
            return inferenceResult == null ? constructInvalidResult(trimmedValue, columnConfig) : { ...inferenceResult, isValid: true };
        case 'numeric':
            return constructInvalidResult(trimmedValue, columnConfig);
        case 'string':
            inferenceResult = inferStringValue(trimmedValue, columnConfig);
            return { ...inferenceResult, isValid: true };
        case 'temporal':
            switch (columnConfig.dataSubtypeId) {
                case 'date':
                    inferenceResult = inferDateValue(trimmedValue, columnConfig);
                    return inferenceResult == null ? constructInvalidResult(trimmedValue, columnConfig) : { ...inferenceResult, isValid: true };
                case 'dateTime':
                    inferenceResult = inferDateTimeValue(trimmedValue, columnConfig);
                    return inferenceResult == null ? constructInvalidResult(trimmedValue, columnConfig) : { ...inferenceResult, isValid: true };
                case 'time':
                    inferenceResult = inferTimeValue(trimmedValue, columnConfig);
                    return inferenceResult == null ? constructInvalidResult(trimmedValue, columnConfig) : { ...inferenceResult, isValid: true };
                default:
                    return constructInvalidResult(trimmedValue, columnConfig);
            }
        default:
            return constructInvalidResult(trimmedValue, columnConfig);
    }
}

// Exposures.
export { validateValue, validateValues };
