// ── External Dependencies & Registrations
import { readFile } from 'node:fs/promises';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ── DPUse Framework
import type { AuditStreamOptions, ColumnReadingConfig, CompleteStreamAuditOptions, ConvertedRecordsChunk } from '@dpuse/dpuse-shared';
import { constructOtherValueDelimiterId, constructTextDecoder, DEFAULT_DELIMITED_TEXT_READING_CONFIG } from '@dpuse/dpuse-shared';
import type { ConvertStreamOptions, ParsedRecord, ParseStreamOptions, ParseStreamSummary, StoreValue } from '@dpuse/dpuse-shared';
import type { StreamAudit, ToolConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import * as testCore from '../rust/dpuse_reader_shared_test_core/pkg/dpuse_reader_shared_test_core.js';
import { auditStream, convertStream, listConvertedValues, parsePreview, parseStream } from '@/rust';
import type { RecordAuditor, RecordConverter, RecordParser, RustCore } from '@/rust';

// ── Mocks ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The shared decoder runs as it is, except for 'cp850'. The browser cannot read that encoding, so the shared decoder would
// load the decoder tool from the network. A stand-in decoder is returned instead, in which 0x82 is 'é'.
vi.mock('@dpuse/dpuse-shared', async (importOriginal) => {
    const original = await importOriginal<typeof import('@dpuse/dpuse-shared')>();
    const decode = (input?: Uint8Array): string => Array.from(input ?? [], (byte) => (byte === 0x82 ? 'é' : String.fromCodePoint(byte))).join('');
    const constructTextDecoder: typeof original.constructTextDecoder = (encodingId, toolConfigs) =>
        encodingId === 'cp850' ? Promise.resolve({ decode, encoding: 'cp850' }) : original.constructTextDecoder(encodingId, toolConfigs);
    return { ...original, constructTextDecoder: vi.fn(constructTextDecoder) };
});

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// Only read by 'loadTool', which these tests never reach.
const TOOL_CONFIGS: ToolConfig[] = [
    {
        description: {},
        firstCreatedAt: null,
        icon: null,
        iconDark: null,
        id: 'dpuse-tool-iconv-lite-decoder',
        label: {},
        lastUpdatedAt: null,
        status: null,
        statusId: null,
        typeId: 'tool',
        vendorAccountURL: null,
        vendorDocumentationURL: null,
        vendorHomeURL: null,
        version: '1.0.0'
    }
];

// The test core, built by 'npm run build' first. It is the crate's own batches, auditor and converter around a small
// record parser, which reads no quoted delimiters or line endings.
const WASM_URL = new URL('../rust/dpuse_reader_shared_test_core/pkg/dpuse_reader_shared_test_core_bg.wasm', import.meta.url);

const SEMICOLON = 59;
const DEFAULT_CHARACTER_BYTES = { comment: undefined, escape: undefined, quote: 34 }; // Read with '"' and no other character, as an item is with no settings chosen.

const PARSE_STREAM_OPTIONS = { abortSignal: new AbortController().signal, chunkSize: undefined, dataFormatId: 'dtv', encodingId: 'utf-8', valueDelimiterId: ';' } as const;

const AUDIT_STREAM_OPTIONS = {
    abortSignal: new AbortController().signal,
    chunkSize: undefined,
    dataFormatId: 'dtv',
    encodingId: 'utf-8',
    hasHeaders: undefined,
    valueDelimiterId: ';'
} as const;

const COMPLETE_OPTIONS: CompleteStreamAuditOptions = {
    countsLeadingRecord: false,
    dateOrderId: 'dayFirst',
    decimalSeparatorId: '.',
    declaredColumnConfigs: undefined,
    labels: []
};

const CONVERT_STREAM_OPTIONS = {
    abortSignal: new AbortController().signal,
    chunkSize: undefined,
    dataFormatId: 'dtv',
    encodingId: 'utf-8',
    hasHeaders: true,
    valueDelimiterId: ';'
} as const;

// ── State ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// What the core last made, so a test can see what it was handed and whether it was freed.
const made: { recordAuditor: RecordAuditor | undefined; recordConverter: RecordConverter | undefined; recordParser: RecordParser | undefined } = {
    recordAuditor: undefined,
    recordConverter: undefined,
    recordParser: undefined
};

const core = {
    constructRecordAuditor: vi.fn<RustCore['constructRecordAuditor']>((delimiter, shouldHoldLeadingRecord) => {
        made.recordAuditor = spyOnMethods(testCore.createRecordAuditor(delimiter, shouldHoldLeadingRecord), 'free');
        return made.recordAuditor;
    }),
    constructRecordConverter: vi.fn<RustCore['constructRecordConverter']>((delimiter, hasHeaders, kinds, sourceIndexes, recordsPerChunk) => {
        made.recordConverter = spyOnMethods(testCore.createRecordConverter(delimiter, hasHeaders, kinds, sourceIndexes, recordsPerChunk), 'free');
        return made.recordConverter;
    }),
    constructRecordParser: vi.fn<RustCore['constructRecordParser']>((delimiter) => {
        made.recordParser = spyOnMethods(new testCore.RecordParser(delimiter), 'free', 'pushChunk');
        return made.recordParser;
    })
} satisfies RustCore;

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

beforeAll(async () => {
    await testCore.default({ module_or_path: await readFile(WASM_URL) });
});

beforeEach(() => {
    vi.clearAllMocks();
});

describe('parseStream', () => {
    it('returns every record, the header included, with null for nothing written and an empty string for ""', async () => {
        const { chunks, summary } = await readParsedStream(createStream('"a";b\n', ';""\n'));

        expect(chunks.flat()).toEqual([
            ['a', 'b'],
            [null, '']
        ]);
        expect(summary).toEqual({
            byteCount: 10,
            commentLineCount: 0,
            emptyLineCount: 0,
            issueCount: 0,
            issues: [],
            lineCount: 2,
            nonUniformRecordCount: 0,
            recordCount: 2,
            replacementCharacterCount: 0
        });
        expect(core.constructRecordParser).toHaveBeenCalledExactlyOnceWith(SEMICOLON, DEFAULT_CHARACTER_BYTES);
        expect(made.recordParser?.free).toHaveBeenCalledOnce();
    });

    it('slices values out of text with characters outside ASCII, which the core counts in bytes', async () => {
        const { chunks } = await readParsedStream(createStream('😀;é;ab\n'));

        expect(chunks.flat()).toEqual([['😀', 'é', 'ab']]);
    });

    it('hands the core a piece larger than a slice in slices, and reads a character split between them', async () => {
        const value = 'é'.repeat(300_000); // 600,000 bytes, so a slice of 1,048,576 bytes ends inside the second record's 'é'.

        const { chunks } = await readParsedStream(createStream(`${value}\n${value}\n${value}\n`));

        expect(chunks.flat()).toEqual([[value], [value], [value]]);
        expect(vi.mocked(made.recordParser?.pushChunk)?.mock.calls.map(([slice]) => slice.length)).toEqual([1_048_576, 751_427]);
    });

    it('reads text that is not UTF-8 as UTF-8', async () => {
        const { chunks } = await readParsedStream(createByteStream(Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x3b, 0x31, 0x0a)), { encodingId: 'windows-1252' }); // 'café;1'.

        expect(chunks.flat()).toEqual([['café', '1']]);
    });

    it('reads text in an encoding the browser cannot read through the shared decoder, handing it the tool configs', async () => {
        const { chunks } = await readParsedStream(createByteStream(Uint8Array.of(0x63, 0x61, 0x66, 0x82, 0x3b, 0x31, 0x0a)), { encodingId: 'cp850' }); // 'café;1'.

        expect(constructTextDecoder).toHaveBeenLastCalledWith('cp850', TOOL_CONFIGS);
        expect(chunks.flat()).toEqual([['café', '1']]);
    });

    it('reports a record the core left out, with the wording and severity of its problem', async () => {
        const { chunks, summary } = await readParsedStream(createStream('a;b\n1;5" screen\n2;ok\n'));

        expect(chunks.flat()).toEqual([
            ['a', 'b'],
            ['2', 'ok']
        ]);
        expect(summary).toMatchObject({ issueCount: 1, lineCount: 3, recordCount: 2 });
        expect(summary.issues).toEqual([
            {
                endLineNumber: undefined,
                fieldNumber: 2,
                id: 'INVALID_OPENING_QUOTE',
                lineNumber: 2,
                message: 'A quote opens in the middle of a value.',
                severityId: 'warning',
                value: '5" screen'
            }
        ]);
    });

    it('hands on what the core counted', async () => {
        const { summary } = await readParsedStream(createByteStream(new TextEncoder().encode('a;b\n\n1\n'), Uint8Array.of(0xff, 0x0a)));

        expect(summary).toMatchObject({ byteCount: 9, emptyLineCount: 1, lineCount: 4, nonUniformRecordCount: 2, recordCount: 3, replacementCharacterCount: 1 });
    });

    it('hands records over in chunks of the size asked for', async () => {
        const { chunks } = await readParsedStream(createStream('1\n2\n3\n4\n5\n'), { chunkSize: 2 });

        expect(chunks.map((records) => records.length)).toEqual([2, 2, 1]);
    });

    it('reads no further until the next chunk is asked for, and releases the stream and the core when the receiver stops', async () => {
        const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
            controller.enqueue(new TextEncoder().encode('1\n2\n'));
        });
        const stream = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
        const parsing = parseStream(core, TOOL_CONFIGS, stream, { ...PARSE_STREAM_OPTIONS, chunkSize: 2 });

        await parsing.next();
        const pullCount = pull.mock.calls.length;
        await new Promise((resolve) => setTimeout(resolve, 10));
        expect(pull).toHaveBeenCalledTimes(pullCount);

        await parsing.return({} as ParseStreamSummary);
        expect(stream.locked).toBe(false);
        expect(made.recordParser?.free).toHaveBeenCalledOnce();
    });

    it('rejects with the reason when aborted, and frees the core', async () => {
        const abortController = new AbortController();
        abortLater(abortController);

        await expect(readParsedStream(createOpenStream(), { abortSignal: abortController.signal })).rejects.toThrow('Stopped.');
        expect(made.recordParser?.free).toHaveBeenCalledOnce();
    });

    it('leaves no error unhandled when the read is stopped and the stream fails to cancel', async () => {
        const abortController = new AbortController();
        abortLater(abortController);

        await expect(readParsedStream(createOpenStream({ failsToCancel: true }), { abortSignal: abortController.signal })).rejects.toThrow('Stopped.');
    });

    it('hands the core a value delimiter the user typed, as a byte', async () => {
        const { chunks } = await readParsedStream(createStream('a#b\n'), { valueDelimiterId: constructOtherValueDelimiterId('#') });

        expect(chunks.flat()).toEqual([['a', 'b']]);
        expect(core.constructRecordParser).toHaveBeenCalledExactlyOnceWith(35, DEFAULT_CHARACTER_BYTES);
    });

    it('hands the core the comment, quote and escape characters the user chose, each as a byte, for every kind of read', async () => {
        const delimitedTextReadingConfig = { ...DEFAULT_DELIMITED_TEXT_READING_CONFIG, commentCharacter: '#', escapeCharacter: '\\', quoteCharacter: "'" };
        const characterBytes = { comment: 35, escape: 92, quote: 39 };

        await readParsedStream(createStream('a;b\n'), { delimitedTextReadingConfig });
        await readAuditedStream(createStream('a;b\n'), { delimitedTextReadingConfig });
        await readConvertedStream(createStream('a;b\n'), { columnConfigs: [], delimitedTextReadingConfig });
        await parsePreview(core, TOOL_CONFIGS, new TextEncoder().encode('a;b\n'), { dataFormatId: 'dtv', delimitedTextReadingConfig, encodingId: 'utf-8', isComplete: true, valueDelimiterIds: [';'] });

        expect(core.constructRecordParser).toHaveBeenCalledWith(SEMICOLON, characterBytes);
        expect(core.constructRecordAuditor).toHaveBeenCalledExactlyOnceWith(SEMICOLON, true, characterBytes);
        expect(core.constructRecordConverter).toHaveBeenCalledExactlyOnceWith(SEMICOLON, true, new Uint16Array(), new Uint32Array(), 10_000, characterBytes);
    });

    it('hands the core no quote for a read with no quote character, and no escape for one the same as the quote', async () => {
        await readParsedStream(createStream('a;b\n'), { delimitedTextReadingConfig: { ...DEFAULT_DELIMITED_TEXT_READING_CONFIG, escapeCharacter: '\\', quoteCharacter: '' } });
        await readParsedStream(createStream('a;b\n'), { delimitedTextReadingConfig: { ...DEFAULT_DELIMITED_TEXT_READING_CONFIG, escapeCharacter: '"' } });

        expect(core.constructRecordParser).toHaveBeenNthCalledWith(1, SEMICOLON, { comment: undefined, escape: undefined, quote: undefined });
        expect(core.constructRecordParser).toHaveBeenNthCalledWith(2, SEMICOLON, DEFAULT_CHARACTER_BYTES);
    });

    it('refuses a quote character that is not one ASCII character', async () => {
        const parsing = readParsedStream(createStream('a;b\n'), { delimitedTextReadingConfig: { ...DEFAULT_DELIMITED_TEXT_READING_CONFIG, quoteCharacter: '’' } });

        await expect(parsing).rejects.toThrow("Quote character '’' is not a single ASCII character.");
    });

    // The core splits on one byte, so a longer delimiter would otherwise be cut to its first character.
    it.each(['||', 'é'])("refuses the typed value delimiter '%s', which is not one ASCII character", async (text) => {
        const parsing = readParsedStream(createStream('a||b\n'), { valueDelimiterId: constructOtherValueDelimiterId(text) });

        await expect(parsing).rejects.toThrow(`Value delimiter '${text}' is not a single ASCII character.`);
    });
});

describe('parsePreview', () => {
    it('finds the delimiter and reads every record, with no issues', async () => {
        const bytes = new TextEncoder().encode('a;b\n1;"2"\n');
        const result = await parsePreview(core, TOOL_CONFIGS, bytes, { dataFormatId: 'dtv', encodingId: 'utf-8', isComplete: true, valueDelimiterIds: [',', ';'] });

        expect(result.valueDelimiterId).toBe(';');
        expect(result.recordDelimiterId).toBe('\n');
        expect(result.issues).toEqual([]);
        expect(result.parsedRecords[1]).toEqual(['1', '2']);
        expect(made.recordParser?.free).toHaveBeenCalledOnce();
    });

    it('reports a malformed record in a preview and leaves it out, as parseStream does', async () => {
        const bytes = new TextEncoder().encode('a;b\n1;x"y\n2;ok\n');
        const result = await parsePreview(core, TOOL_CONFIGS, bytes, { dataFormatId: 'dtv', encodingId: 'utf-8', isComplete: true, valueDelimiterIds: [';'] });

        expect(result.parsedRecords).toEqual([
            ['a', 'b'],
            ['2', 'ok']
        ]);
        expect(result.issues).toEqual([expect.objectContaining({ id: 'INVALID_OPENING_QUOTE', lineNumber: 2, severityId: 'warning' })]);
    });

    it('tells the core whether the preview is the whole item, so a record it was cut short in is left out', async () => {
        const bytes = new TextEncoder().encode('1;a\n2;b\n3;c');
        const options = { dataFormatId: 'dtv' as const, encodingId: 'utf-8', valueDelimiterIds: [';' as const] };
        const cutShort = await parsePreview(core, TOOL_CONFIGS, bytes, { ...options, isComplete: false });
        const whole = await parsePreview(core, TOOL_CONFIGS, bytes, { ...options, isComplete: true });

        expect(cutShort.parsedRecords).toEqual([
            ['1', 'a'],
            ['2', 'b']
        ]);
        expect(cutShort.issues).toEqual([]);
        expect(whole.parsedRecords).toEqual([
            ['1', 'a'],
            ['2', 'b'],
            ['3', 'c']
        ]);
    });

    it('reads a preview in another encoding as UTF-8, as parseStream does', async () => {
        const bytes = Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x3b, 0x31, 0x0a); // 'café;1' in windows-1252.
        const result = await parsePreview(core, TOOL_CONFIGS, bytes, { dataFormatId: 'dtv', encodingId: 'windows-1252', isComplete: true, valueDelimiterIds: [';'] });

        expect(result.parsedRecords).toEqual([['café', '1']]);
    });

    it('reads a preview in an encoding the browser cannot read through the shared decoder, as parseStream does', async () => {
        const bytes = Uint8Array.of(0x63, 0x61, 0x66, 0x82, 0x3b, 0x31, 0x0a); // 'café;1' in cp850.
        const result = await parsePreview(core, TOOL_CONFIGS, bytes, { dataFormatId: 'dtv', encodingId: 'cp850', isComplete: true, valueDelimiterIds: [';'] });

        expect(result.parsedRecords).toEqual([['café', '1']]);
    });
});

describe('auditStream', () => {
    it('holds the first record back, counts the rest into their columns and reports what it read', async () => {
        const { recordCounts, streamAudit } = await readAuditedStream(createStream('Name;Amount;When\nAda;1.5;03/04/2024\n', 'Lin;2;\nNA;x;""\n'));

        expect(core.constructRecordAuditor).toHaveBeenCalledExactlyOnceWith(SEMICOLON, true, DEFAULT_CHARACTER_BYTES);
        expect(recordCounts).toEqual([2, 2]);
        expect(streamAudit.leadingRecord).toEqual(['Name', 'Amount', 'When']);
        expect(streamAudit.inferenceCounts).toEqual([{ 'string.plain': 2 }, { 'numeric.decimal': 1, 'numeric.integer': 1, 'string.plain': 1 }, { 'temporal.date': 1 }]);
        expect(streamAudit.summary).toMatchObject({ byteCount: 51, commentLineCount: 0, issueCount: 0, issues: [], lineCount: 4, recordCount: 4 });
        expect(streamAudit.summary.auditDuration).toBeGreaterThanOrEqual(0); // Timed apart from the read, so the caller can count it as auditing.

        const { columns, dataRecordCount } = streamAudit.complete({ ...COMPLETE_OPTIONS, labels: ['Name', 'Amount', 'When'] });

        expect(dataRecordCount).toBe(3);
        expect(columns.map(({ dataSubtypeId, dataTypeId }) => [dataTypeId, dataSubtypeId])).toEqual([
            ['string', 'plain'],
            ['string', 'plain'],
            ['temporal', 'date']
        ]);
        expect(columns[0]).toMatchObject({ nullWordValueCount: 1, validDistinctValueCount: 3, validFrequentValues: { Ada: 1, Lin: 1, NA: 1 }, validValueCount: 3 });
        expect(columns[2]).toMatchObject({ blankValueCount: 1, dateOrderId: 'dayFirst', emptyValueCount: 1, valueCount: 1 });
    });

    it('holds no record back for an item known to have no header', async () => {
        const { streamAudit } = await readAuditedStream(createStream('1\n2\n'), { hasHeaders: false });

        expect(core.constructRecordAuditor).toHaveBeenCalledExactlyOnceWith(SEMICOLON, false, DEFAULT_CHARACTER_BYTES);
        expect(streamAudit.leadingRecord).toBeUndefined();
        expect(streamAudit.complete(COMPLETE_OPTIONS)).toMatchObject({ columns: [{ validValueCount: 2 }], dataRecordCount: 2 });
    });

    it('hands the core the locale to read with when a column proves neither decimal separator nor date order', async () => {
        const { streamAudit: commaAudit } = await readAuditedStream(createStream('1,234\n2,345\n'), { hasHeaders: false });
        const { streamAudit: pointAudit } = await readAuditedStream(createStream('1,234\n2,345\n'), { hasHeaders: false });
        const { streamAudit: monthFirstAudit } = await readAuditedStream(createStream('03/04/2024\n'), { hasHeaders: false });

        expect(commaAudit.complete({ ...COMPLETE_OPTIONS, decimalSeparatorId: ',' }).columns[0]).toMatchObject({ dataSubtypeId: 'decimal', decimalSeparatorId: ',' });
        expect(pointAudit.complete({ ...COMPLETE_OPTIONS, decimalSeparatorId: '.' }).columns[0]).toMatchObject({ dataSubtypeId: 'integer', decimalSeparatorId: '.' });
        expect(monthFirstAudit.complete({ ...COMPLETE_OPTIONS, dateOrderId: 'monthFirst' }).columns[0]).toMatchObject({ dateOrderId: 'monthFirst' });
    });

    it('counts the record held back as data when told to', async () => {
        const { streamAudit } = await readAuditedStream(createStream('1\n2\n'));

        expect(streamAudit.complete({ ...COMPLETE_OPTIONS, countsLeadingRecord: true })).toMatchObject({ columns: [{ validValueCount: 2 }], dataRecordCount: 2 });
    });

    it('hands the core the type a source declares for a column, and nothing for a column it declares none for', async () => {
        const { streamAudit } = await readAuditedStream(createStream('0123;1;x\n0456;2;3\n'), { hasHeaders: false });

        const { columns } = streamAudit.complete({
            ...COMPLETE_OPTIONS,
            declaredColumnConfigs: [
                { dataSubtypeId: undefined, dataTypeId: 'string', label: undefined, name: 'code' },
                { dataSubtypeId: undefined, dataTypeId: undefined, label: undefined, name: 'count' },
                { dataSubtypeId: 'decimal', dataTypeId: 'numeric', label: undefined, name: 'amount' }
            ]
        });

        expect(columns[0]).toMatchObject({ dataSubtypeId: 'plain', dataTypeId: 'string', invalidValueCount: 0, isTypeDeclared: true });
        expect(columns[1]).toMatchObject({ dataSubtypeId: 'integer', dataTypeId: 'numeric' });
        expect(columns[1]?.isTypeDeclared).toBeUndefined();
        expect(columns[2]).toMatchObject({ dataSubtypeId: 'decimal', dataTypeId: 'numeric', invalidValueCount: 1, isTypeDeclared: true });
    });

    it('reads text that is not UTF-8 and reports a record the core left out, as parseStream does', async () => {
        const { streamAudit } = await readAuditedStream(createByteStream(Uint8Array.of(0x63, 0x61, 0x66, 0xe9, 0x0a, 0x61, 0x22, 0x62, 0x0a, 0x78, 0x0a)), {
            encodingId: 'windows-1252',
            hasHeaders: false
        });

        expect(streamAudit.summary).toMatchObject({ issueCount: 1, recordCount: 2 });
        expect(streamAudit.summary.issues[0]).toMatchObject({ id: 'INVALID_OPENING_QUOTE', lineNumber: 2, message: 'A quote opens in the middle of a value.' });
        expect(streamAudit.complete(COMPLETE_OPTIONS).columns[0]?.validFrequentValues).toEqual({ café: 1, x: 1 });
    });

    it('keeps the core for the caller to complete, and frees it when the audit is discarded instead', async () => {
        const { streamAudit } = await readAuditedStream(createStream('1\n'));

        expect(made.recordAuditor?.free).not.toHaveBeenCalled();

        streamAudit.discard();

        expect(made.recordAuditor?.free).toHaveBeenCalledOnce();
    });

    it('rejects with the reason when aborted, and frees the core', async () => {
        const abortController = new AbortController();
        abortLater(abortController);

        await expect(readAuditedStream(createOpenStream(), { abortSignal: abortController.signal })).rejects.toThrow('Stopped.');
        expect(made.recordAuditor?.free).toHaveBeenCalledOnce();
    });

    it('leaves no error unhandled when the read is stopped and the stream fails to cancel', async () => {
        const abortController = new AbortController();
        abortLater(abortController);

        await expect(readAuditedStream(createOpenStream({ failsToCancel: true }), { abortSignal: abortController.signal })).rejects.toThrow('Stopped.');
    });
});

describe('convertStream', () => {
    it('reads each value as its column’s type and leaves the header out', async () => {
        const columnConfigs = [
            buildColumn({ dataSubtypeId: 'plain', dataTypeId: 'string' }),
            buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric', decimalSeparatorId: ',' }),
            buildColumn({ dataTypeId: 'boolean' }),
            buildColumn({ dataSubtypeId: 'date', dataTypeId: 'temporal', dateOrderId: 'dayFirst' }),
            buildColumn({ dataSubtypeId: 'bigint', dataTypeId: 'numeric' }),
            buildColumn({ dataTypeId: 'unknown' }),
            buildColumn({ dataSubtypeId: 'plain', dataTypeId: 'string', derivedFromColumnIndex: 1 })
        ];

        const { chunks, summary } = await readConvertedStream(
            createStream('name;amount;ok;when;id;none\n é ;€1,5;yes;03/04/2024;9007199254740993;x\n', 'NULL;x;no;;1.5;\n"";50%;;20260101;7;\nshort\n'),
            { chunkSize: 1, columnConfigs }
        );

        // Each column's type and flags, and the value of a record each reads: the units come from the amounts.
        expect(core.constructRecordConverter).toHaveBeenCalledExactlyOnceWith(SEMICOLON, true, Uint16Array.of(1, 19, 2, 68, 11, 0, 5), Uint32Array.of(0, 1, 2, 3, 4, 5, 1), 1, DEFAULT_CHARACTER_BYTES);
        expect(summary).toMatchObject({ commentLineCount: 0, issueCount: 0, recordCount: 5 });
        expect(summary.conversionDuration).toBeGreaterThanOrEqual(0); // Timed apart from the read, so the caller can count it as converting.
        expect(chunks.map(({ recordCount }) => recordCount)).toEqual([1, 3]);
        expect(chunks.map(({ headerRecord }) => headerRecord)).toEqual([['name', 'amount', 'ok', 'when', 'id', 'none'], undefined]);
        // 'x' fits no number and no column of no type, and '1.5' is not whole. 'NULL' and '""' are no value.
        expect(chunks.map(({ invalidValueCounts }) => invalidValueCounts)).toEqual([
            [0, 0, 0, 0, 0, 1, 0],
            [0, 1, 0, 0, 1, 0, 0]
        ]);
        expect(chunks[1]?.columns[1]).toEqual({ bigInts: new BigInt64Array(0), numbers: Float64Array.of(0, 0.5, 0), states: Uint8Array.of(0, 1, 0), typeId: 'numeric' });
        expect(chunks.flatMap((chunk) => transpose(listChunkValues(chunk)))).toEqual([
            [' é ', 1.5, true, new Date('2024-04-03T00:00:00Z'), 9_007_199_254_740_993n, null, '€'],
            [null, null, false, null, null, null, null],
            ['', 0.5, null, new Date('2026-01-01T00:00:00Z'), 7, null, '%'],
            ['short', null, null, null, null, null, null]
        ]);
        expect(made.recordConverter?.free).toHaveBeenCalledOnce();
    });

    it('tells the core which values of a text column are no value', async () => {
        const columnConfigs = [buildColumn({ blankValuesAreEmpty: true, dataTypeId: 'string', nullWordsAreEmpty: true }), buildColumn({ dataTypeId: 'string' })];

        const { chunks } = await readConvertedStream(createStream('NA;NA\n"";""\n'), { columnConfigs, hasHeaders: false });

        expect(core.constructRecordConverter).toHaveBeenCalledExactlyOnceWith(SEMICOLON, false, Uint16Array.of(769, 1), Uint32Array.of(0, 1), 10_000, DEFAULT_CHARACTER_BYTES);
        expect(chunks.flatMap((chunk) => listChunkValues(chunk))).toEqual([
            [null, null],
            ['NA', '']
        ]);
    });

    it('gathers records into chunks of at least the chunk size, with the rest in the last', async () => {
        const columnConfigs = [buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric' })];

        const gathered = await readConvertedStream(createStream('n\n1\n', '2\n3\n', '4\n'), { chunkSize: 2, columnConfigs });
        const whole = await readConvertedStream(createStream('n\n1\n', '2\n3\n', '4\n'), { columnConfigs });

        expect(gathered.chunks.map(({ recordCount }) => recordCount)).toEqual([3, 1]);
        expect(gathered.chunks.map(({ headerRecord }) => headerRecord)).toEqual([['n'], undefined]);
        expect(gathered.chunks.map((chunk) => listChunkValues(chunk))).toEqual([[[1, 2, 3]], [[4]]]);
        expect(whole.chunks.map(({ recordCount }) => recordCount)).toEqual([4]);
    });

    it('hands over the header of an item with no record under it, with null for a value with nothing written', async () => {
        const columnConfigs = [buildColumn({ dataTypeId: 'string' }), buildColumn({ dataTypeId: 'numeric' })];

        const { chunks } = await readConvertedStream(createStream('name;;""\n'), { columnConfigs });

        expect(chunks).toMatchObject([{ recordCount: 0 }]);
        expect(chunks[0]?.headerRecord).toEqual(['name', null, '']); // Nothing written is null, and an empty quoted value is empty text.
    });

    it('hands each column over as Arrow keeps it when the store takes Arrow columns', async () => {
        const columnConfigs = [
            buildColumn({ dataTypeId: 'string' }),
            buildColumn({ dataTypeId: 'boolean' }),
            buildColumn({ dataSubtypeId: 'decimal', dataTypeId: 'numeric' }),
            buildColumn({ dataSubtypeId: 'integer', dataTypeId: 'numeric' }),
            buildColumn({ dataSubtypeId: 'date', dataTypeId: 'temporal' }),
            buildColumn({ dataSubtypeId: 'time', dataTypeId: 'temporal' }),
            buildColumn({ dataSubtypeId: 'dateTime', dataTypeId: 'temporal' }),
            buildColumn({ dataTypeId: 'unknown' })
        ];
        const text = 'café;true;1.5;7;2024-03-01;12:00:00;2024-03-01T12:00:00Z;x\n;;;;;;;\nab;false;2;9007199254740993;1969-12-31;00:00:01;1969-12-31T23:59:59Z;\n';

        const { chunks } = await readConvertedStream(createStream(text), { columnConfigs, hasHeaders: false, requiresArrowColumns: true });

        const presence = { nullCount: 1, typeId: 'arrow', validity: Uint8Array.of(0b101) };
        expect(chunks).toHaveLength(1);
        expect(chunks[0]?.recordCount).toBe(3);
        expect(chunks[0]?.columns).toEqual([
            { ...presence, arrowTypeId: 'utf-8', data: new TextEncoder().encode('caféab'), valueOffsets: Int32Array.of(0, 5, 5, 7) },
            { ...presence, arrowTypeId: 'bool', data: Uint8Array.of(0b001) },
            { ...presence, arrowTypeId: 'float64', data: Float64Array.of(1.5, 0, 2) },
            { ...presence, arrowTypeId: 'int64', data: BigInt64Array.of(7n, 0n, 9_007_199_254_740_993n) },
            { ...presence, arrowTypeId: 'dateDay', data: Int32Array.of(19_783, 0, -1) },
            { ...presence, arrowTypeId: 'timeMillisecond', data: Int32Array.of(43_200_000, 0, 1000) },
            { ...presence, arrowTypeId: 'timestampMillisecond', data: BigInt64Array.of(1_709_294_400_000n, 0n, -1000n) },
            { typeId: 'unknown' }
        ]);
    });

    it('rejects with the reason when aborted, and frees the core', async () => {
        const abortController = new AbortController();
        abortLater(abortController);

        await expect(readConvertedStream(createOpenStream(), { abortSignal: abortController.signal, columnConfigs: [] })).rejects.toThrow('Stopped.');
        expect(made.recordConverter?.free).toHaveBeenCalledOnce();
    });
});

describe('listConvertedValues', () => {
    it('refuses an Arrow column, which a store takes whole', () => {
        const column = { arrowTypeId: 'bool', data: Uint8Array.of(1), nullCount: 0, typeId: 'arrow', validity: Uint8Array.of(1) } as const;

        expect(() => listConvertedValues(column, 1)).toThrow('An Arrow column has no values to list.');
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// An object of the core with a spy on each named method, which still runs.
function spyOnMethods<TObject extends object>(object: TObject, ...methodNames: (keyof TObject)[]): TObject {
    for (const methodName of methodNames) vi.spyOn(object, methodName as never);
    return object;
}

function createStream(...chunks: string[]): ReadableStream<Uint8Array> {
    const encoder = new TextEncoder();
    return createByteStream(...chunks.map((chunk) => encoder.encode(chunk)));
}

function createByteStream(...chunks: Uint8Array[]): ReadableStream<Uint8Array> {
    return new ReadableStream({
        start(controller): void {
            for (const chunk of chunks) controller.enqueue(chunk);
            controller.close();
        }
    });
}

// A stream that hands over one line and never ends, so a read of it stops only when it is aborted.
function createOpenStream({ failsToCancel = false } = {}): ReadableStream<Uint8Array> {
    return new ReadableStream<Uint8Array>({
        start(controller): void {
            controller.enqueue(new TextEncoder().encode('a\n'));
        },
        cancel(): void {
            if (failsToCancel) throw new Error('Cancel failed.');
        }
    });
}

function abortLater(abortController: AbortController): void {
    setTimeout(() => {
        abortController.abort(new Error('Stopped.'));
    }, 0);
}

async function readParsedStream(stream: ReadableStream<Uint8Array>, options: Partial<ParseStreamOptions> = {}): Promise<{ chunks: ParsedRecord[][]; summary: ParseStreamSummary }> {
    const chunks: ParsedRecord[][] = [];
    const parsing = parseStream(core, TOOL_CONFIGS, stream, { ...PARSE_STREAM_OPTIONS, ...options });
    let result = await parsing.next();
    while (result.done !== true) {
        chunks.push(result.value.records);
        result = await parsing.next();
    }
    return { chunks, summary: result.value };
}

async function readAuditedStream(stream: ReadableStream<Uint8Array>, options: Partial<AuditStreamOptions> = {}): Promise<{ recordCounts: number[]; streamAudit: StreamAudit }> {
    const recordCounts: number[] = [];
    const auditing = auditStream(core, TOOL_CONFIGS, stream, { ...AUDIT_STREAM_OPTIONS, ...options });
    let result = await auditing.next();
    while (result.done !== true) {
        recordCounts.push(result.value.recordCount);
        result = await auditing.next();
    }
    return { recordCounts, streamAudit: result.value };
}

async function readConvertedStream(
    stream: ReadableStream<Uint8Array>,
    options: Partial<ConvertStreamOptions> & Pick<ConvertStreamOptions, 'columnConfigs'>
): Promise<{ chunks: ConvertedRecordsChunk[]; summary: ParseStreamSummary }> {
    const chunks: ConvertedRecordsChunk[] = [];
    const converting = convertStream(core, TOOL_CONFIGS, stream, { ...CONVERT_STREAM_OPTIONS, ...options });
    let result = await converting.next();
    while (result.done !== true) {
        chunks.push(result.value);
        result = await converting.next();
    }
    return { chunks, summary: result.value };
}

// A column with only what a test says about how it is read.
function buildColumn(overrides: Partial<ColumnReadingConfig> & Pick<ColumnReadingConfig, 'dataTypeId'>): ColumnReadingConfig {
    return { dataSubtypeId: undefined, dateOrderId: undefined, decimalSeparatorId: undefined, description: {}, id: 'column', label: {}, ...overrides } as ColumnReadingConfig;
}

// Each column's values, one for each record.
function listChunkValues({ columns, recordCount }: ConvertedRecordsChunk): StoreValue[][] {
    return columns.map((column) => listConvertedValues(column, recordCount));
}

// Columns of values turned into records of values.
function transpose(columns: StoreValue[][]): StoreValue[][] {
    return (columns[0] ?? []).map((_, recordIndex) => columns.map((column) => column[recordIndex] ?? null));
}
