// ── External Dependencies & Registrations
import { afterEach, describe, expect, it, vi } from 'vitest';

// ── DPUse Framework
import type { DeclaredColumnConfig, InferenceSummary, ParsedRecord, ParsedRecordsChunk, ParseStreamSummary } from '@dpuse/dpuse-shared';

// ── Local Framework
import { auditParsedStream, completeStreamAudit, constructColumnAuditor, constructStreamAuditor } from '@/dataTypes';
import { columnCases, profileCases } from '~/tests/fixtures/inferenceCases.json';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface ColumnCase {
    locale: string; // The browser's language, which settles a decimal separator or date order the values do not prove.
    name: string;
    values: (string | null)[]; // One column's values, with no header. Null is an empty value, as ',,' gives.
}

interface ItemCase {
    declaredColumnConfigs?: DeclaredColumnConfig[];
    name: string;
    records: ParsedRecord[];
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const ITEM_CASES: ItemCase[] = [
    {
        name: 'a header over text, amounts in two currencies and a status',
        records: [
            ['Name', 'Amount', 'Status'],
            ['Ann', '$1.50', 'open'],
            ['Bob', '€2.25', 'closed'],
            ['Cy', '$3.00', 'open']
        ]
    },
    {
        name: 'numbers with no header',
        records: [
            ['1', '2.5'],
            ['3', '4.5'],
            ['5', '6.5']
        ]
    },
    {
        name: 'a first record wider than every record under it',
        records: [
            ['Code', 'Count', 'Note'],
            ['A', '1'],
            ['B', '2']
        ]
    },
    {
        name: 'records of different lengths, with empty, blank and null values',
        records: [['2026-01-02', '10%', null], ['2026-01-03', '', 'NULL', 'extra'], ['03/04/2026'], [null, '25%', 'x']]
    },
    {
        declaredColumnConfigs: [
            { dataSubtypeId: undefined, dataTypeId: 'string', label: 'Person', name: 'personId' },
            { dataSubtypeId: 'date', dataTypeId: 'temporal', label: undefined, name: 'birthDate' }
        ],
        name: 'columns whose types and labels the source declares',
        records: [
            ['personId', 'birthDate', 'salary'],
            ['007', '1973-03-25', '52000'],
            ['008', 'unknown', '61000.50']
        ]
    },
    { name: 'one record', records: [['only', '1']] },
    { name: 'no records', records: [] }
];

const HEADER_SETTINGS = [undefined, true, false];
const COMPLETENESS_SETTINGS = [true, false];

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('constructStreamAuditor', () => {
    // A parser that audits as it reads must describe an item exactly as one whose records are audited afterwards.
    describe('describes an item as the column auditor does', () => {
        it.each([...columnCases, ...profileCases] as ColumnCase[])('for a column where $name', ({ locale, values }) => {
            vi.stubGlobal('navigator', { language: locale });
            const records = values.map((value) => [value]);

            for (const isComplete of COMPLETENESS_SETTINGS) {
                expect(auditWithStreamAuditor(records, false, isComplete)).toEqual(auditWithColumnAuditor(records, false, isComplete));
            }
        });

        it.each(ITEM_CASES)('for $name', ({ declaredColumnConfigs, records }) => {
            vi.stubGlobal('navigator', { language: 'en-GB' });

            for (const hasHeaders of HEADER_SETTINGS) {
                for (const isComplete of COMPLETENESS_SETTINGS) {
                    const expected = auditWithColumnAuditor(records, hasHeaders, isComplete, declaredColumnConfigs);
                    expect(auditWithStreamAuditor(records, hasHeaders, isComplete, declaredColumnConfigs)).toEqual(expected);
                }
            }
        });
    });

    it('holds the first record back, and counts only the records after it, unless told there is no header', () => {
        const records = [['Amount'], ['1'], ['2']];

        expect(buildStreamAudit(records, undefined)).toMatchObject({ inferenceCounts: [{ 'numeric.integer': 2 }], leadingRecord: ['Amount'] });
        expect(buildStreamAudit(records, true)).toMatchObject({ inferenceCounts: [{ 'numeric.integer': 2 }], leadingRecord: ['Amount'] });
        const streamAudit = buildStreamAudit(records, false);
        expect(streamAudit.inferenceCounts).toEqual([{ 'numeric.integer': 2, 'string.plain': 1 }]);
        expect(streamAudit.leadingRecord).toBeUndefined();
    });

    it("hands back the parser's summary unchanged", () => {
        const summary = buildSummary(3);

        expect(constructStreamAuditor(false).constructStreamAudit(summary).summary).toBe(summary);
    });

    it('counts the record held back, last, when told it is data', () => {
        const streamAudit = buildStreamAudit([['7'], ['1'], ['2']], undefined);

        const { columns, dataRecordCount } = streamAudit.complete({ ...buildCompleteOptions(), countsLeadingRecord: true });

        expect(dataRecordCount).toBe(3);
        expect(columns[0]).toMatchObject({ inferenceCounts: { 'numeric.integer': 3 }, validValueCount: 3, valueCount: 3 });
    });

    it('settles an unproven decimal separator and date order with the ones it is handed, not the browser’s', () => {
        vi.stubGlobal('navigator', { language: 'en-US' });
        const streamAudit = buildStreamAudit([['1,234', '01/02/2026']], false);

        const { columns } = streamAudit.complete({ ...buildCompleteOptions(), dateOrderId: 'dayFirst', decimalSeparatorId: ',' });

        expect(columns[0]).toMatchObject({ dataSubtypeId: 'decimal', decimalSeparatorId: ',' });
        expect(columns[1]).toMatchObject({ dateOrderId: 'dayFirst' });
    });

    it('hands over what the caller needs to work out units and missing values, in place of the items it works out', () => {
        const streamAudit = buildStreamAudit([['$1'], ['€2'], ['3'], [null]], false);

        const { columns, dataRecordCount } = streamAudit.complete(buildCompleteOptions());

        expect(dataRecordCount).toBe(4);
        expect(columns[0]).toMatchObject({
            plainNumberValueCount: 3,
            unitCounts: [
                ['$', 1],
                ['€', 1]
            ],
            valueCount: 3
        });
        expect(columns[0]).not.toHaveProperty('hasMissingValues');
        expect(columns[0]).not.toHaveProperty('label');
        expect(columns[0]).not.toHaveProperty('leadingInferenceCounts');
    });

    it('lets a column’s name support its holding categories', () => {
        // Four distinct values in 24 is too many for a column of categories, unless it is named as one.
        const records = Array.from({ length: 24 }, (_, index) => [`v${String(index % 4)}`]);

        const [unnamedColumn] = buildStreamAudit(records, false).complete({ ...buildCompleteOptions(), labels: ['Notes'] }).columns;
        const [namedColumn] = buildStreamAudit(records, false).complete({ ...buildCompleteOptions(), labels: ['Order status'] }).columns;

        expect(unnamedColumn?.isCategorical).toBe(false);
        expect(namedColumn?.isCategorical).toBe(true);
    });
});

describe('auditParsedStream', () => {
    const RECORDS: ParsedRecord[] = [['Name', 'Amount'], ['Ann', '1.5'], ['Bob', '2'], ['Cy', 'x']]; // prettier-ignore

    it('audits each chunk a parser hands over, yields its record count and returns the same audit as a stream auditor', async () => {
        const auditing = auditParsedStream(parseRecords([RECORDS.slice(0, 1), RECORDS.slice(1)], buildSummary(4)), undefined);

        const recordCounts: number[] = [];
        let audited = await auditing.next();
        while (audited.done !== true) {
            recordCounts.push(audited.value.recordCount);
            audited = await auditing.next();
        }
        const streamAudit = audited.value;

        expect(recordCounts).toEqual([1, 3]);
        expect(streamAudit.leadingRecord).toEqual(['Name', 'Amount']);
        expect(streamAudit.summary).toMatchObject(buildSummary(4));
        expect(streamAudit.summary.auditDuration).toBeGreaterThanOrEqual(0); // Timed apart from the parser's reads, so the caller can count it as auditing.
        expect(completeStreamAudit(streamAudit, undefined, true)).toEqual(auditWithStreamAuditor(RECORDS, undefined, true));
    });

    it('reads no further until the next count is asked for', async () => {
        const onRead = vi.fn();
        const auditing = auditParsedStream(parseRecords([RECORDS.slice(0, 2), RECORDS.slice(2)], buildSummary(4), { onRead }), undefined);

        await auditing.next();

        expect(onRead).toHaveBeenCalledOnce();
    });

    it("stops the parser's read when the caller stops early or throws", async () => {
        const onStop = vi.fn();
        const stopped = auditParsedStream(parseRecords([RECORDS], buildSummary(4), { onStop }), undefined);
        const failed = auditParsedStream(parseRecords([RECORDS], buildSummary(4), { onStop }), undefined);

        await stopped.next();
        await stopped.return(undefined as never);
        await failed.next();
        await expect(failed.throw(new Error('Stopped.'))).rejects.toThrow('Stopped.');

        expect(onStop).toHaveBeenCalledTimes(2);
    });

    it("rejects with the parser's own failure", async () => {
        const auditing = auditParsedStream(parseRecords([RECORDS], buildSummary(4), { failure: new Error('Malformed.') }), undefined);

        await auditing.next();

        await expect(auditing.next()).rejects.toThrow('Malformed.');
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function auditWithColumnAuditor(records: ParsedRecord[], hasHeaders: boolean | undefined, isComplete: boolean, declaredColumnConfigs?: DeclaredColumnConfig[]): InferenceSummary {
    const columnAuditor = constructColumnAuditor(hasHeaders, declaredColumnConfigs);
    columnAuditor.auditRecords(records);
    return columnAuditor.completeAudit(isComplete);
}

function auditWithStreamAuditor(records: ParsedRecord[], hasHeaders: boolean | undefined, isComplete: boolean, declaredColumnConfigs?: DeclaredColumnConfig[]): InferenceSummary {
    return completeStreamAudit(buildStreamAudit(records, hasHeaders), hasHeaders, isComplete, declaredColumnConfigs);
}

function buildStreamAudit(records: ParsedRecord[], hasHeaders: boolean | undefined): ReturnType<ReturnType<typeof constructStreamAuditor>['constructStreamAudit']> {
    const streamAuditor = constructStreamAuditor(hasHeaders);
    for (const record of records) streamAuditor.auditRecord(record);
    return streamAuditor.constructStreamAudit(buildSummary(records.length));
}

function buildCompleteOptions(): Parameters<ReturnType<typeof buildStreamAudit>['complete']>[0] {
    return { countsLeadingRecord: false, dateOrderId: 'monthFirst', decimalSeparatorId: '.', declaredColumnConfigs: undefined, labels: [] };
}

function buildSummary(recordCount: number): ParseStreamSummary {
    return { byteCount: 0, commentLineCount: 0, emptyLineCount: 0, issueCount: 0, issues: [], lineCount: 0, nonUniformRecordCount: 0, recordCount, replacementCharacterCount: 0 };
}

// A parser's read that hands over the chunks given, then returns the summary or fails. 'onRead' runs as each chunk is
// handed over, and 'onStop' when the read is stopped before its end.
async function* parseRecords(
    chunks: ParsedRecord[][],
    summary: ParseStreamSummary,
    { failure, onRead, onStop }: { failure?: Error; onRead?: () => void; onStop?: () => void } = {}
): AsyncGenerator<ParsedRecordsChunk, ParseStreamSummary, undefined> {
    let isDone = false;
    try {
        for (const records of chunks) {
            await Promise.resolve();
            onRead?.();
            yield { records, typeId: 'parsingRecordArray' };
        }
        if (failure != null) throw failure;
        isDone = true;
        return summary;
    } finally {
        if (!isDone && failure == null) onStop?.();
    }
}
