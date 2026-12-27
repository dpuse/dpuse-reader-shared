/**
 * Stream audit completion tests. The parser's own audit is faked, so only what the engine adds to it is tested: the
 * header, the labels and the columns of units.
 */

// Vendor dependencies.
import { describe, expect, it, vi } from 'vitest';

// Framework dependencies.
import { completeStreamAudit } from '@/dataTypes';
import type { CompleteStreamAuditOptions, DeclaredColumnConfig, ParsedRecord, StreamAudit, StreamAuditColumn, StreamAuditResult } from '@dpuse/dpuse-shared';

describe('completeStreamAudit', () => {
    it('takes a first record unlike the values under it as a header, and names the columns from it', () => {
        const { complete, streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'string' }), buildColumn({ dataTypeId: 'numeric' })],
            inferenceCounts: [{ 'string.plain': 3 }, { 'numeric.decimal': 3 }],
            leadingRecord: ['Name', 'Amount']
        });

        const { columnConfigs, hasHeaders } = completeStreamAudit(streamAudit, undefined, true);

        expect(hasHeaders).toBe(true);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ countsLeadingRecord: false, labels: ['Name', 'Amount'] }));
        expect(columnConfigs.map(({ label }) => label.en)).toEqual(['Name', 'Amount']);
    });

    it('has the parser count a first record that reads as the values under it do', () => {
        const { complete, streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'numeric' })],
            inferenceCounts: [{ 'numeric.decimal': 3 }],
            leadingRecord: ['1.5']
        });

        const { columnConfigs, hasHeaders } = completeStreamAudit(streamAudit, undefined, true);

        expect(hasHeaders).toBe(false);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ countsLeadingRecord: true, labels: ['Column 1'] }));
        expect(columnConfigs.map(({ label }) => label.en)).toEqual(['Column 1']);
    });

    it('takes the first record as a header when the preview found one, whatever it holds', () => {
        const { complete, streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'numeric' })],
            inferenceCounts: [{ 'numeric.decimal': 3 }],
            leadingRecord: ['1.5']
        });

        const { columnConfigs, hasHeaders } = completeStreamAudit(streamAudit, true, true);

        expect(hasHeaders).toBe(true);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ countsLeadingRecord: false, labels: ['1.5'] }));
        expect(columnConfigs.map(({ label }) => label.en)).toEqual(['1.5']);
    });

    it('finds no header when the parser held no record back', () => {
        const { complete, streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'string' })],
            inferenceCounts: [{ 'string.plain': 4 }],
            leadingRecord: undefined
        });

        const { hasHeaders } = completeStreamAudit(streamAudit, false, true);

        expect(hasHeaders).toBe(false);
        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ countsLeadingRecord: false }));
    });

    it("describes each column with the parser's figures, and says whether any record lacks a value", () => {
        const { streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'string', validValueCount: 3, valueCount: 3 }), buildColumn({ dataTypeId: 'string', validValueCount: 2, valueCount: 2 })],
            dataRecordCount: 3,
            inferenceCounts: [{ 'string.plain': 3 }, { 'string.plain': 2 }],
            leadingRecord: undefined
        });

        const { columnConfigs } = completeStreamAudit(streamAudit, false, true);

        expect(columnConfigs).toHaveLength(2);
        expect(columnConfigs[0]).toMatchObject({ dataTypeId: 'string', hasMissingValues: false, validValueCount: 3 });
        expect(columnConfigs[1]).toMatchObject({ dataTypeId: 'string', hasMissingValues: true, validValueCount: 2 });
        expect(columnConfigs[0]).not.toHaveProperty('valueCount');
        expect(columnConfigs[0]).not.toHaveProperty('unitCounts');
        expect(columnConfigs[0]).not.toHaveProperty('plainNumberValueCount');
    });

    it('keeps the one unit of a whole item on its column, and adds a column for units when there are several', () => {
        const { streamAudit } = buildStreamAudit({
            columns: [
                buildColumn({ dataTypeId: 'numeric', unitCounts: [['$', 3]], valueCount: 3 }),
                buildColumn({
                    dataTypeId: 'numeric',
                    unitCounts: [
                        ['USD', 2],
                        ['EUR', 1]
                    ],
                    valueCount: 3
                })
            ],
            dataRecordCount: 3,
            inferenceCounts: [{ 'numeric.decimal': 3 }, { 'numeric.decimal': 3 }],
            leadingRecord: undefined
        });

        const { columnConfigs } = completeStreamAudit(streamAudit, false, true);

        expect(columnConfigs.map(({ label }) => label.en)).toEqual(['Column 1', 'Column 2', 'Column 2 unit']);
        expect(columnConfigs[0]?.unitId).toBe('$');
        expect(columnConfigs[2]).toMatchObject({ dataTypeId: 'string', derivedFromColumnIndex: 1, validFormats: { EUR: 1, USD: 2 }, validValueCount: 3 });
    });

    it('adds a column for units to every column of numbers when only part of the item was audited', () => {
        const { streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'numeric', plainNumberValueCount: 3, valueCount: 3 }), buildColumn({ dataTypeId: 'string', valueCount: 3 })],
            dataRecordCount: 3,
            inferenceCounts: [{ 'numeric.integer': 3 }, { 'string.plain': 3 }],
            leadingRecord: undefined
        });

        const { columnConfigs } = completeStreamAudit(streamAudit, false, false);

        expect(columnConfigs.map(({ label }) => label.en)).toEqual(['Column 1', 'Column 2', 'Column 1 unit']);
    });

    it('hands the parser the columns the source declares, and names each column by its declared label', () => {
        const declaredColumnConfigs: DeclaredColumnConfig[] = [
            { dataSubtypeId: undefined, dataTypeId: 'string', label: 'Postcode', name: 'postcode' },
            { dataSubtypeId: undefined, dataTypeId: undefined, label: undefined, name: 'amount' }
        ];
        const { complete, streamAudit } = buildStreamAudit({
            columns: [buildColumn({ dataTypeId: 'string', isTypeDeclared: true }), buildColumn({ dataTypeId: 'numeric' })],
            inferenceCounts: [{ 'numeric.integer': 3 }, { 'numeric.decimal': 3 }],
            leadingRecord: ['postcode', 'amount']
        });

        const { columnConfigs } = completeStreamAudit(streamAudit, true, true, declaredColumnConfigs);

        expect(complete).toHaveBeenCalledWith(expect.objectContaining({ declaredColumnConfigs, labels: ['Postcode', 'amount'] }));
        expect(columnConfigs.map(({ isTypeDeclared, label }) => [label.en, isTypeDeclared])).toEqual([
            ['Postcode', true],
            ['amount', undefined]
        ]);
    });
});

function buildColumn(overrides: Partial<StreamAuditColumn>): StreamAuditColumn {
    return { plainNumberValueCount: 0, unitCounts: [], valueCount: 0, ...overrides };
}

// A parser's audit as it stands when the read ends, which completes to the columns given.
function buildStreamAudit(input: { columns: StreamAuditColumn[]; dataRecordCount?: number; inferenceCounts: Record<string, number>[]; leadingRecord: ParsedRecord | undefined }): {
    complete: ReturnType<typeof vi.fn<(options: CompleteStreamAuditOptions) => StreamAuditResult>>;
    streamAudit: StreamAudit;
} {
    const dataRecordCount = input.dataRecordCount ?? 3;
    const complete = vi.fn<(options: CompleteStreamAuditOptions) => StreamAuditResult>(() => ({ columns: input.columns, dataRecordCount }));
    const summary = {
        byteCount: 0,
        commentLineCount: 0,
        emptyLineCount: 0,
        issueCount: 0,
        issues: [],
        lineCount: 0,
        nonUniformRecordCount: 0,
        recordCount: dataRecordCount + (input.leadingRecord == null ? 0 : 1),
        replacementCharacterCount: 0
    };
    return { complete, streamAudit: { complete, discard: vi.fn(), inferenceCounts: input.inferenceCounts, leadingRecord: input.leadingRecord, summary } };
}
