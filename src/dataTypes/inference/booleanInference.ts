/**
 * Boolean inference helpers used by inferDataTypes.
 */

// Framework dependencies.
import type { BooleanInferenceResult } from '@/dataTypes/inference/inferenceResult';
import type { ObjectColumnConfig } from '@dpuse/dpuse-shared';

// Constants.
const BOOLEAN_TRUE_VALUES = new Set(['TRUE', 'True', 'true', 'YES', 'Yes', 'yes', 'ON', 'On', 'on']);
const BOOLEAN_FALSE_VALUES = new Set(['FALSE', 'False', 'false', 'NO', 'No', 'no', 'OFF', 'Off', 'off']);
const BOOLEAN_PAIR_IDS = new Map(
    ['TRUE/FALSE', 'True/False', 'true/false', 'YES/NO', 'Yes/No', 'yes/no', 'ON/OFF', 'On/Off', 'on/off'].flatMap((pair) =>
        pair.split('/').map((word): [string, string] => [word, pair.toLowerCase()])
    )
);
const DIGIT_NINE_CODE = 0x39;
const DIGIT_ZERO_CODE = 0x30;
const MAX_BOOLEAN_WORD_LENGTH = Math.max(...BOOLEAN_PAIR_IDS.keys().map((word) => word.length));

/**
 * Attempts to infer boolean value from a string.
 */
function inferBooleanValue(trimmedValue: string, _columnConfig: ObjectColumnConfig): BooleanInferenceResult | null {
    if (BOOLEAN_TRUE_VALUES.has(trimmedValue))
        return { dataTypeId: 'boolean', dataSubtypeId: undefined, inputValue: trimmedValue, inferredValue: true };
    return BOOLEAN_FALSE_VALUES.has(trimmedValue)
        ? { dataTypeId: 'boolean', dataSubtypeId: undefined, inputValue: trimmedValue, inferredValue: false }
        : null;
}

/**
 * Finds the word pair a boolean value belongs to, whatever its case, such as 'yes/no' for 'No', or undefined when the
 * value is not a boolean.
 */
function findBooleanPairId(trimmedValue: string): string | undefined {
    // A string is hashed the first time it is looked up, which is slow, and this is the first lookup for most values. No
    // boolean word starts with a digit or is longer than the longest word, so most numbers are turned away unhashed.
    if (trimmedValue.length > MAX_BOOLEAN_WORD_LENGTH) return undefined;
    const firstCode = trimmedValue.codePointAt(0);
    const isFirstCharacterDigit = firstCode !== undefined && firstCode >= DIGIT_ZERO_CODE && firstCode <= DIGIT_NINE_CODE;
    return isFirstCharacterDigit ? undefined : BOOLEAN_PAIR_IDS.get(trimmedValue);
}

// Exposures.
export { findBooleanPairId, inferBooleanValue };
