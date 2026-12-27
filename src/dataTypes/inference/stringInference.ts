/**
 * String inference helpers used by inferDataTypes.
 */

// Framework dependencies.
import type { ObjectColumnConfig } from '@dpuse/dpuse-shared';
import type { StringInferenceResult } from '@/dataTypes/inference/inferenceResult';

/**
 * Infers string subtype from a string.
 */
function inferStringValue(stringValue: string, _columnConfig: ObjectColumnConfig): StringInferenceResult {
    return { dataTypeId: 'string', format: undefined, inputValue: stringValue, inferredValue: stringValue, dataSubtypeId: 'plain' };
}

// Exposures.
export { inferStringValue };
