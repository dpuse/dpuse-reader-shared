// ── External Dependencies & Registrations
import { afterEach, describe, expect, it, vi } from 'vitest';

// ── DPUse Framework
import type { ColumnAuditConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { constructColumnAuditor } from '@/dataTypes';
import { columnCases, profileCases } from '~/tests/fixtures/inferenceCases.json';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface ColumnCase {
    expected: Partial<ColumnAuditConfig>; // Every checked item the column has. One left out must be undefined.
    locale: string; // The browser's language, which settles a decimal separator or date order the values do not prove.
    name: string;
    values: (string | null)[]; // One column's values, with no header. Null is an empty value, as ',,' gives.
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// What the column rules decide. The column's profile, such as its ranges and frequent values, has its own cases.
const CHECKED_KEYS = [
    'dataTypeId',
    'dataSubtypeId',
    'inferenceCounts',
    'validFormats',
    'validValueCount',
    'invalidValueCount',
    'blankValueCount',
    'emptyValueCount',
    'nullValueCount',
    'nullWordValueCount',
    'dateOrderId',
    'decimalSeparatorId',
    'formatIssueIds',
    'isCategorical'
] as const satisfies (keyof ColumnAuditConfig)[];

// A column's profile: what its values are like, once the column rules have settled its type.
const PROFILE_KEYS = [
    'validDistinctValueCount',
    'validFrequentValues',
    'validLeastFrequentValues',
    'validSingleValueCount',
    'validIsUnique',
    'validCountsAreEstimated',
    'validLowestValues',
    'validHighestValues',
    'validValueBins',
    'validValueBinScaleId',
    'validValueBinOutliers',
    'validMinSize',
    'validMaxSize',
    'validMinWholeDigits',
    'validMaxWholeDigits',
    'validMinDecimals',
    'validMaxDecimals',
    'invalidDistinctValueCount',
    'invalidFrequentValues',
    'invalidValues',
    'numericReadings',
    'dateReadings'
] as const satisfies (keyof ColumnAuditConfig)[];

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The cases are data, so that any other implementation of the audit can be held to the same results.
describe('constructColumnAuditor', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each(columnCases as ColumnCase[])('finds that $name', ({ expected, locale, values }) => {
        vi.stubGlobal('navigator', { language: locale });
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords(values.map((value) => [value]));
        const [columnConfig] = columnAuditor.completeAudit().columnConfigs;

        expect(describeColumn(columnConfig, CHECKED_KEYS)).toStrictEqual(expected);
    });

    it.each(profileCases as ColumnCase[])('profiles a column where $name', ({ expected, locale, values }) => {
        vi.stubGlobal('navigator', { language: locale });
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords(values.map((value) => [value]));
        const [columnConfig] = columnAuditor.completeAudit().columnConfigs;

        // A case is JSON, which cannot state an item that is undefined, so one inside a reading is not compared.
        expect(describeColumn(columnConfig, PROFILE_KEYS)).toEqual(expected);
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Only the checked items the column has, so that a case stating fewer or more of them fails.
function describeColumn(columnConfig: ColumnAuditConfig | undefined, checkedKeys: readonly (keyof ColumnAuditConfig)[]): Record<string, unknown> {
    const checkedEntries: [string, unknown][] = checkedKeys.map((key) => [key, columnConfig?.[key]]);
    return Object.fromEntries(checkedEntries.filter(([, value]) => value !== undefined));
}
