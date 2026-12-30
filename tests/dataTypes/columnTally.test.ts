// ── External Dependencies & Registrations
import { afterEach, describe, expect, it, vi } from 'vitest';

// ── DPUse Framework
import type { ColumnAuditConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { setFormatLocale } from '@/dataTypes/columnTally';
import { completeStreamAudit, constructStreamAuditor, inferDataTypes } from '@/dataTypes';

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const UNCLEAR_RECORDS = [
    ['03/04/2024', '1,234'],
    ['05/06/2024', '2,345']
];

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('setFormatLocale', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it.each([
        ['en-GB', 'dayFirst', '.'],
        ['en-US', 'monthFirst', '.'],
        ['en-DE', 'dayFirst', ','],
        ['en-001', 'dayFirst', '.']
    ])('reads unclear dates and decimals as %s writes them, whatever the browser’s language', (formatLocaleId, dateOrderId, decimalSeparatorId) => {
        vi.stubGlobal('navigator', { language: formatLocaleId === 'en-US' ? 'de-DE' : 'en-US' });
        setFormatLocale(formatLocaleId);

        for (const columnConfigs of [inferDataTypes(UNCLEAR_RECORDS, false).columnConfigs, auditStream(UNCLEAR_RECORDS)]) {
            expect(columnConfigs[0]?.dateOrderId).toBe(dateOrderId);
            expect(columnConfigs[1]?.decimalSeparatorId).toBe(decimalSeparatorId);
        }
    });

    it('leaves a column whose values show their order as they show it', () => {
        setFormatLocale('en-US');

        expect(inferDataTypes([['03/04/2024'], ['25/03/2024']], false).columnConfigs[0]?.dateOrderId).toBe('dayFirst');
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Audits as a parser does inside its own read, which is completed on a path of its own.
function auditStream(records: string[][]): ColumnAuditConfig[] {
    const streamAuditor = constructStreamAuditor(false);
    for (const record of records) streamAuditor.auditRecord(record);
    return completeStreamAudit(streamAuditor.constructStreamAudit({ recordCount: records.length } as never), false, true).columnConfigs;
}
