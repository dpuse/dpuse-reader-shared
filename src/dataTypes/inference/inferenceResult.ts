// ── DPUse Framework
import type { NumericSubtypeId, StringSubtypeId, TemporalSubtypeId } from '@dpuse/dpuse-shared';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// What inference found for each value of one record, in column order.
export type InferenceRecord = InferenceResult[];

// What inference found for one value. Only the engine uses these while it detects a column's type. They are never saved:
// a column's figures are counted from them.
export type InferenceResult = BooleanInferenceResult | NumericInferenceResult | StringInferenceResult | TemporalInferenceResult | UnknownInferenceResult;

interface InferenceResultBase {
    inputValue: string;
}

export interface BooleanInferenceResult extends InferenceResultBase {
    dataTypeId: 'boolean';
    dataSubtypeId: undefined;
    inferredValue: boolean;
}

// A whole number too large for a 'number' to hold exactly is read as a 'bigint', so it loses no digits.
export type NumericInferenceResult = NumericValueInferenceResult<'bigint', bigint> | NumericValueInferenceResult<'decimal' | 'integer', number>;

interface NumericValueInferenceResult<SubtypeId extends NumericSubtypeId, Value extends bigint | number> extends InferenceResultBase {
    dataTypeId: 'numeric';
    dataSubtypeId: SubtypeId;
    currencySymbolId: string | undefined;
    decimalPlaces: number;
    format: string;
    inferredValue: Value;
    signId: NumericSignId;
    unitsId: NumericUnitsId;
}

export type NumericSignId = 'negative' | 'zero' | 'positive';

export type NumericUnitsId = 'currency' | 'percentage' | 'plain';

export interface StringInferenceResult extends InferenceResultBase {
    dataTypeId: 'string';
    dataSubtypeId: StringSubtypeId;
    format: string | undefined;
    inferredValue: string;
}

export interface TemporalInferenceResult extends InferenceResultBase {
    dataTypeId: 'temporal';
    dataSubtypeId: TemporalSubtypeId;
    format: string;
    inferredValue: Date;
}

// A missing value has no text at all, so its input can be null.
interface UnknownInferenceResult {
    dataTypeId: 'unknown';
    dataSubtypeId: undefined;
    inputValue: string | null;
    inferredValue: null;
}
