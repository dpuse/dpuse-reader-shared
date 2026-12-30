// ── Exports ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// What the engine, the connectors and the parser tools read values with. The module is loaded once at run time, so all
// of them infer, audit and convert with the same code at the same version.
export { classifyRecordValues, convertValue, deriveValue } from '@/dataTypes/conversion';
export { auditParsedStream, completeStreamAudit, constructColumnAuditor, constructStreamAuditor, inferDataTypes } from '@/dataTypes';
export { isVoidValue } from '@/dataTypes/inference/classification';
export { setFormatLocale } from '@/dataTypes/columnTally';
