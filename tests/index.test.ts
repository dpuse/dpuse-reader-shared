// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── DPUse Framework
import type { ReaderSharedInterface } from '@dpuse/dpuse-shared';

// ── Local Framework
import * as readerShared from '@/index';

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('the module', () => {
    it("exports exactly what dpuse-shared's 'ReaderSharedInterface' names, which is what 'loadReaderShared' hands its callers", () => {
        const module: ReaderSharedInterface = readerShared; // Fails to compile when an export is missing or its signature differs.

        expect(Object.keys(module).toSorted((left, right) => left.localeCompare(right))).toEqual([
            'auditParsedStream',
            'classifyRecordValues',
            'completeStreamAudit',
            'constructColumnAuditor',
            'constructStreamAuditor',
            'convertValue',
            'deriveValue',
            'inferDataTypes',
            'isVoidValue',
            'setFormatLocale'
        ]);
    });
});
