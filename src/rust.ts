// What every DPUse parser tool with a Rust core shares on the JavaScript side: handing a stream's bytes to the core,
// and unpacking the batches the core hands back. A tool installs this from npm and bundles it, so it always matches the
// version of the 'dpuse-reader-shared' crate compiled into the tool's WebAssembly. It is not part of the module loaded
// at run time.

// ── DPUse Framework
import type { DelimitedTextReadingConfig } from '@dpuse/dpuse-shared';
import type { AuditStreamOptions, ColumnReadingConfig, ConvertedColumn, ConvertedRecordsChunk } from '@dpuse/dpuse-shared';
import { constructTextDecoder, DEFAULT_DELIMITED_TEXT_READING_CONFIG, getValueDelimiterCharacter, parseDelimitedPreview } from '@dpuse/dpuse-shared';
import type { ConvertStreamOptions, ParseStreamOptions, ParseStreamSummary, SampleIssue, StoreValue, StreamAudit } from '@dpuse/dpuse-shared';
import type { ParsedRecord, ParsedRecordsChunk, ParsePreviewOptions, ParsePreviewResult } from '@dpuse/dpuse-shared';
import type { StreamAuditResult, ToolConfig, ValueDelimiterId } from '@dpuse/dpuse-shared';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// ── Core ─ What a tool's Rust core gives this module to read with. Each function takes the value delimiter as a byte,
// and last the other characters the text is split with. The auditor and the converter are the crate's own, built around
// the tool's record parser.
export interface RustCore {
    constructRecordAuditor: (delimiter: number, shouldHoldLeadingRecord: boolean, characterBytes: RecordCharacterBytes) => RecordAuditor;
    constructRecordConverter: (
        delimiter: number,
        hasHeaders: boolean,
        kinds: Uint16Array,
        sourceIndexes: Uint32Array,
        recordsPerChunk: number,
        characterBytes: RecordCharacterBytes
    ) => RecordConverter;
    constructRecordParser: (delimiter: number, characterBytes: RecordCharacterBytes) => RecordParser;
}

// The characters the user chose to read delimited text with, each as a byte. Undefined for one the read does without:
// no comment lines, no quoted values, or a quote inside a quoted value written twice rather than after an escape
// character.
export interface RecordCharacterBytes {
    comment: number | undefined;
    escape: number | undefined;
    quote: number | undefined;
}

// ── Bindings ─ The objects of the core, as 'wasm-bindgen' describes them to JavaScript. A tool's generated bindings
// must fit these, so a crate that has changed fails to compile against a wrapper that has not.
interface RecordCounter {
    readonly byteCount: number;
    readonly commentLineCount: number;
    readonly emptyLineCount: number;
    free: () => void;
    readonly issueCount: number;
    readonly lineCount: number;
    readonly nonUniformRecordCount: number;
    readonly recordCount: number;
    readonly replacementCharacterCount: number;
    takeIssues: () => unknown;
}

// A tool's own object, which splits text into records.
export interface RecordParser extends RecordCounter {
    finish: (isComplete: boolean) => RecordBatch;
    pushChunk: (chunk: Uint8Array) => RecordBatch;
}

export interface RecordBatch {
    free: () => void;
    takeRecordValueCounts: () => Uint32Array;
    takeText: () => string;
    takeValueEnds: () => Uint32Array;
    takeValueQuoted: () => Uint8Array;
}

export interface RecordAuditor extends RecordCounter {
    readonly auditDuration: number;
    complete: (
        shouldCountLeadingRecord: boolean,
        isDecimalComma: boolean,
        isDayFirst: boolean,
        labels: string[],
        declaredTypeIds: string[],
        declaredSubtypeIds: string[]
    ) => unknown;
    finish: (isComplete: boolean) => number;
    inferenceCounts: () => unknown;
    leadingRecord: () => unknown;
    pushChunk: (chunk: Uint8Array) => number;
}

export interface RecordConverter extends RecordCounter {
    readonly conversionDuration: number;
    finish: (isComplete: boolean) => ConvertedBatch;
    leadingRecord: () => unknown;
    pushChunk: (chunk: Uint8Array) => ConvertedBatch;
}

export interface ConvertedBatch {
    countArrowNulls: (columnIndex: number) => number;
    free: () => void;
    invalidValueCounts: () => Uint32Array;
    readonly recordCount: number;
    takeArrowBooleans: (columnIndex: number) => Uint8Array;
    takeArrowDays: (columnIndex: number, isTime: boolean) => Int32Array;
    takeArrowNumbers: (columnIndex: number) => Float64Array;
    takeArrowTextBytes: (columnIndex: number) => Uint8Array;
    takeArrowTextOffsets: (columnIndex: number) => Int32Array;
    takeArrowTimestamps: (columnIndex: number) => BigInt64Array;
    takeArrowValidity: (columnIndex: number) => Uint8Array;
    takeArrowWholeNumbers: (columnIndex: number) => BigInt64Array;
    takeBigInts: (columnIndex: number) => BigInt64Array;
    takeNumbers: (columnIndex: number) => Float64Array;
    takeStates: (columnIndex: number) => Uint8Array;
    takeText: (columnIndex: number) => string;
    takeTextEnds: (columnIndex: number) => Uint32Array;
}

interface Utf8Transcoder {
    finish: () => Uint8Array;
    transcode: (bytes: Uint8Array) => Uint8Array;
}

// A record the Rust core left out, as it hands it over.
interface RecordIssue {
    endLineNumber: number | undefined;
    fieldNumber: number;
    id: keyof typeof ISSUE_MESSAGES;
    lineNumber: number;
    value: string | undefined;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const DEFAULT_CHUNK_SIZE = 10_000;

// The problems the Rust core reports, under the codes csv-parse gives them.
const ISSUE_MESSAGES = {
    CSV_INVALID_CLOSING_QUOTE: 'A closing quote is followed by something other than a delimiter or the end of the record.',
    CSV_QUOTE_NOT_CLOSED: 'A quote opens and is never closed.',
    INVALID_OPENING_QUOTE: 'A quote opens in the middle of a value.'
} as const;

// How a column is read, as the Rust converter takes it: its type in the low three bits, then flags.
const COLUMN_KINDS = { boolean: 2, numeric: 3, string: 1, temporal: 4, unit: 5, unknown: 0 } as const;
const WHOLE_NUMBER_FLAG = 8;
const DECIMAL_SEPARATOR_FLAGS = { ',': 16, '.': 32 } as const;
const DATE_ORDER_FLAGS = { dayFirst: 64, monthFirst: 128 } as const;
const BLANK_VALUES_ARE_EMPTY_FLAG = 256;
const NULL_WORDS_ARE_EMPTY_FLAG = 512;

// What a state says of a record's value in a converted column.
const STATE_NULL = 0;
const STATE_VALUE = 1; // For a boolean, true.

// WebKit hands over a file stream in pieces of about 18 MB, against about 2 MB in Chromium. Each piece is copied into
// WebAssembly memory, which never shrinks, so pieces that large grew it to 567 MB. Each piece is read in slices of this
// size instead. A slice is a view, not a copy.
const MAX_SLICE_BYTE_COUNT = 1_048_576;

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Parse stream. Reads delimited text from the stream. The caller owns the stream and its fetch, so a failed fetch is
 * the caller's to report. Aborting the signal stops the read and rejects with the signal's reason.
 */
export async function* parseStream(
    core: RustCore,
    toolConfigs: ToolConfig[],
    stream: ReadableStream<Uint8Array>,
    options: ParseStreamOptions
): AsyncGenerator<ParsedRecordsChunk, ParseStreamSummary, undefined> {
    const transcoder = await constructUtf8Transcoder(options.encodingId, toolConfigs);
    options.abortSignal.throwIfAborted();
    const recordParser = core.constructRecordParser(convertDelimiterToByte(options.valueDelimiterId), constructCharacterBytes(options.delimitedTextReadingConfig));
    const recordsPerChunk = Math.max(1, Math.floor(options.chunkSize ?? DEFAULT_CHUNK_SIZE));
    const reader = stream.getReader();
    // The stream may not be tied to the signal, so an abort cancels the read rather than waiting for the next chunk.
    const cancelRead = (): void => {
        void reader.cancel(options.abortSignal.reason).catch(ignoreCancelFailure);
    };
    options.abortSignal.addEventListener('abort', cancelRead, { once: true });

    let records: ParsedRecord[] = [];
    // Hands over each chunk as it fills. Nothing more is read until the receiver asks for the next one, so a slow
    // receiver holds the read back.
    function* takeFullChunks(batch: RecordBatch): Generator<ParsedRecordsChunk> {
        for (const record of unpackRecordBatch(batch)) {
            records.push(record);
            if (records.length < recordsPerChunk) continue;
            const fullRecords = records;
            records = [];
            yield { records: fullRecords, typeId: 'parsingRecordArray' };
        }
    }

    try {
        let result = await reader.read();
        while (!result.done) {
            options.abortSignal.throwIfAborted();
            const bytes = transcoder == null ? result.value : transcoder.transcode(result.value);
            for (let sliceStart = 0; sliceStart < bytes.length; sliceStart += MAX_SLICE_BYTE_COUNT) {
                yield* takeFullChunks(recordParser.pushChunk(bytes.subarray(sliceStart, sliceStart + MAX_SLICE_BYTE_COUNT)));
            }
            result = await reader.read();
        }
        options.abortSignal.throwIfAborted();
        if (transcoder != null) yield* takeFullChunks(recordParser.pushChunk(transcoder.finish()));
        yield* takeFullChunks(recordParser.finish(true));
        if (records.length > 0) yield { records, typeId: 'parsingRecordArray' };
        return buildSummary(recordParser);
    } finally {
        options.abortSignal.removeEventListener('abort', cancelRead);
        recordParser.free();
        reader.releaseLock();
    }
}

/**
 * Parse preview. Reads the preview's bytes the same way as 'parseStream': UTF-8 goes straight to the core, and any
 * other encoding is first read as UTF-8. A record with a malformed value is left out and reported as an issue. A
 * quote left open at the end of a preview cut short is a value the preview stopped in, not an issue.
 */
export async function parsePreview(core: RustCore, toolConfigs: ToolConfig[], bytes: Uint8Array, options: ParsePreviewOptions): Promise<ParsePreviewResult> {
    const decoder = await constructTextDecoder(options.encodingId, toolConfigs);
    const characterBytes = constructCharacterBytes(options.delimitedTextReadingConfig);
    return await parseDelimitedPreview(bytes, options, decoder, async (preview, delimiter, isComplete): Promise<{ issues: SampleIssue[]; records: ParsedRecord[] }> => {
        const transcoder = await constructUtf8Transcoder(preview.encodingId, toolConfigs);
        const recordParser = core.constructRecordParser(convertDelimiterToByte(delimiter), characterBytes);
        try {
            const records = unpackRecordBatch(recordParser.pushChunk(transcoder == null ? preview.bytes : transcoder.transcode(preview.bytes)));
            if (transcoder != null) {
                const finalBatch = recordParser.pushChunk(transcoder.finish());
                records.push(...unpackRecordBatch(finalBatch));
            }
            records.push(...unpackRecordBatch(recordParser.finish(isComplete)));
            return { issues: takeIssues(recordParser), records };
        } finally {
            recordParser.free();
        }
    });
}

/**
 * Audit stream. Reads delimited text as 'parseStream' does, but counts every value into its column's audit inside
 * WebAssembly, so no value crosses into JavaScript. Yields how many records each slice of the stream completed, and
 * reads no further until the next is asked for. Returns the audit for the caller to complete.
 */
export async function* auditStream(
    core: RustCore,
    toolConfigs: ToolConfig[],
    stream: ReadableStream<Uint8Array>,
    options: AuditStreamOptions
): AsyncGenerator<{ recordCount: number }, StreamAudit, undefined> {
    const transcoder = await constructUtf8Transcoder(options.encodingId, toolConfigs);
    options.abortSignal.throwIfAborted();
    const characterBytes = constructCharacterBytes(options.delimitedTextReadingConfig);
    const recordAuditor = core.constructRecordAuditor(convertDelimiterToByte(options.valueDelimiterId), options.hasHeaders !== false, characterBytes);
    let isHandedOver = false;
    try {
        for await (const slice of readSlices(stream, transcoder, options.abortSignal)) yield { recordCount: recordAuditor.pushChunk(slice) };
        const finalRecordCount = recordAuditor.finish(true);
        if (finalRecordCount > 0) yield { recordCount: finalRecordCount };
        const streamAudit: StreamAudit = {
            // Completing frees the auditor, so there is nothing left to discard.
            complete: ({ countsLeadingRecord, dateOrderId, decimalSeparatorId, declaredColumnConfigs = [], labels }) =>
                // A column's declared type and subtype cross as text, empty where the source states none.
                recordAuditor.complete(
                    countsLeadingRecord,
                    decimalSeparatorId === ',',
                    dateOrderId === 'dayFirst',
                    labels,
                    declaredColumnConfigs.map(({ dataTypeId }) => dataTypeId ?? ''),
                    declaredColumnConfigs.map(({ dataSubtypeId }) => dataSubtypeId ?? '')
                ) as StreamAuditResult,
            discard: () => {
                recordAuditor.free();
            },
            inferenceCounts: recordAuditor.inferenceCounts() as Record<string, number>[],
            leadingRecord: recordAuditor.leadingRecord() as ParsedRecord | undefined,
            summary: { ...buildSummary(recordAuditor), auditDuration: recordAuditor.auditDuration }
        };
        isHandedOver = true;
        return streamAudit;
    } finally {
        if (!isHandedOver) recordAuditor.free();
    }
}

/**
 * Convert stream. Reads delimited text as 'parseStream' does, and reads each value as its column's audited type
 * inside WebAssembly, as 'convertValue' and 'deriveValue' read it. Yields the records of each slice of the stream a
 * column at a time, so a load is handed typed arrays rather than text. The records are gathered until there are
 * 'chunkSize' of them, because a store pays for every chunk it is handed and a slice often holds few, so a chunk holds
 * at least that many, and the last holds the rest. The first chunk carries the header, even when it holds no record,
 * so a caller can check the header of an item that has nothing under it.
 */
export async function* convertStream(
    core: RustCore,
    toolConfigs: ToolConfig[],
    stream: ReadableStream<Uint8Array>,
    options: ConvertStreamOptions
): AsyncGenerator<ConvertedRecordsChunk, ParseStreamSummary, undefined> {
    const transcoder = await constructUtf8Transcoder(options.encodingId, toolConfigs);
    options.abortSignal.throwIfAborted();
    const { columnConfigs } = options;
    const recordsPerChunk = Math.max(1, Math.floor(options.chunkSize ?? DEFAULT_CHUNK_SIZE));
    const kinds = Uint16Array.from(columnConfigs, buildColumnKind);
    const sourceIndexes = Uint32Array.from(columnConfigs, (columnConfig, columnIndex) => columnConfig.derivedFromColumnIndex ?? columnIndex);
    const delimiter = convertDelimiterToByte(options.valueDelimiterId);
    const characterBytes = constructCharacterBytes(options.delimitedTextReadingConfig);
    const recordConverter = core.constructRecordConverter(delimiter, options.hasHeaders, kinds, sourceIndexes, recordsPerChunk, characterBytes);
    let isHeaderPending = options.hasHeaders;
    let unpackDuration = 0; // Taking the values out of WebAssembly is part of converting them, so it is timed with it.
    const takeChunk = (batch: ConvertedBatch): ConvertedRecordsChunk => {
        const unpackStartedAt = performance.now();
        const chunk = unpackConvertedBatch(batch, columnConfigs, options.requiresArrowColumns === true);
        unpackDuration += performance.now() - unpackStartedAt;
        const headerRecord = isHeaderPending ? (recordConverter.leadingRecord() as (string | undefined)[] | undefined) : undefined;
        if (headerRecord == null) return chunk;
        isHeaderPending = false;
        return { ...chunk, headerRecord: headerRecord.map((value) => value ?? null) }; // A value with nothing written arrives undefined, and is null in a record.
    };
    try {
        for await (const slice of readSlices(stream, transcoder, options.abortSignal)) {
            const batch = recordConverter.pushChunk(slice);
            if (batch.recordCount > 0) yield takeChunk(batch);
            else batch.free(); // Too few records have been gathered yet.
        }
        const finalChunk = takeChunk(recordConverter.finish(true));
        if (finalChunk.recordCount > 0 || finalChunk.headerRecord != null) yield finalChunk;
        return { ...buildSummary(recordConverter), conversionDuration: recordConverter.conversionDuration + unpackDuration };
    } finally {
        recordConverter.free();
    }
}

// The values of a converted column, one for each record, for a receiver that takes records value by value. A date, a
// time or both is a 'Date'. An Arrow column is for a store that takes it whole, so it is refused.
export function listConvertedValues(column: ConvertedColumn, recordCount: number): StoreValue[] {
    switch (column.typeId) {
        case 'arrow':
            throw new Error('An Arrow column has no values to list.');
        case 'boolean':
            return Array.from(column.states, (state) => (state === STATE_NULL ? null : state === STATE_VALUE));
        case 'numeric': {
            let bigIntIndex = 0;
            return Array.from(column.states, (state, index) => {
                if (state === STATE_NULL) return null;
                return state === STATE_VALUE ? (column.numbers[index] ?? null) : (column.bigInts[bigIntIndex++] ?? null);
            });
        }
        case 'temporal':
            return Array.from(column.states, (state, index) => (state === STATE_NULL ? null : new Date(column.milliseconds[index] ?? NaN)));
        case 'text':
            return column.values;
        case 'unknown':
            return Array.from({ length: recordCount }, () => null);
    }
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// A stream that has already failed fails again when it is cancelled, and a stream can fail to cancel. Either way the
// read's own failure is the one reported, so this one is dropped, rather than left as an error nothing handles.
function ignoreCancelFailure(): void {
    // Nothing to do.
}

// The stream's bytes in slices the Rust core can take, as UTF-8. The stream may not be tied to the signal, so an abort
// cancels the read rather than waiting for the next piece, and the read then rejects with the signal's reason.
async function* readSlices(stream: ReadableStream<Uint8Array>, transcoder: Utf8Transcoder | undefined, abortSignal: AbortSignal): AsyncGenerator<Uint8Array, void, undefined> {
    const reader = stream.getReader();
    const cancelRead = (): void => {
        void reader.cancel(abortSignal.reason).catch(ignoreCancelFailure);
    };
    abortSignal.addEventListener('abort', cancelRead, { once: true });
    try {
        let result = await reader.read();
        while (!result.done) {
            abortSignal.throwIfAborted();
            const bytes = transcoder == null ? result.value : transcoder.transcode(result.value);
            for (let sliceStart = 0; sliceStart < bytes.length; sliceStart += MAX_SLICE_BYTE_COUNT) yield bytes.subarray(sliceStart, sliceStart + MAX_SLICE_BYTE_COUNT);
            result = await reader.read();
        }
        abortSignal.throwIfAborted();
        if (transcoder != null) yield transcoder.finish();
    } finally {
        abortSignal.removeEventListener('abort', cancelRead);
        reader.releaseLock();
    }
}

// What the core counted, once the read has ended.
function buildSummary(recordCounter: RecordCounter): ParseStreamSummary {
    return {
        byteCount: recordCounter.byteCount,
        commentLineCount: recordCounter.commentLineCount,
        emptyLineCount: recordCounter.emptyLineCount,
        issueCount: recordCounter.issueCount,
        issues: takeIssues(recordCounter),
        lineCount: recordCounter.lineCount,
        nonUniformRecordCount: recordCounter.nonUniformRecordCount,
        recordCount: recordCounter.recordCount,
        replacementCharacterCount: recordCounter.replacementCharacterCount
    };
}

// A column worked out from another holds the units of its numbers. Any other is read as its audited type.
function buildColumnKind(columnConfig: ColumnReadingConfig): number {
    if (columnConfig.derivedFromColumnIndex != null) return COLUMN_KINDS.unit;
    const { blankValuesAreEmpty, dataSubtypeId, dataTypeId, dateOrderId, decimalSeparatorId, nullWordsAreEmpty } = columnConfig;
    let kind: number = COLUMN_KINDS[dataTypeId];
    if (dataSubtypeId === 'integer' || dataSubtypeId === 'bigint') kind |= WHOLE_NUMBER_FLAG;
    if (decimalSeparatorId != null) kind |= DECIMAL_SEPARATOR_FLAGS[decimalSeparatorId];
    if (dateOrderId != null) kind |= DATE_ORDER_FLAGS[dateOrderId];
    if (blankValuesAreEmpty === true) kind |= BLANK_VALUES_ARE_EMPTY_FLAG;
    if (nullWordsAreEmpty === true) kind |= NULL_WORDS_ARE_EMPTY_FLAG;
    return kind;
}

// Takes each column's parts out of the batch, which is freed once read. Only text is built value by value.
function unpackConvertedBatch(batch: ConvertedBatch, columnConfigs: ColumnReadingConfig[], requiresArrowColumns: boolean): ConvertedRecordsChunk {
    const { recordCount } = batch;
    const invalidValueCounts = [...batch.invalidValueCounts()];
    const columns = columnConfigs.map((columnConfig, columnIndex): ConvertedColumn => {
        if (requiresArrowColumns) return unpackArrowColumn(batch, columnConfig, columnIndex);
        const typeId = columnConfig.derivedFromColumnIndex == null ? columnConfig.dataTypeId : 'string';
        switch (typeId) {
            case 'boolean':
                return { states: batch.takeStates(columnIndex), typeId };
            case 'numeric':
                return { bigInts: batch.takeBigInts(columnIndex), numbers: batch.takeNumbers(columnIndex), states: batch.takeStates(columnIndex), typeId };
            case 'temporal':
                return { milliseconds: batch.takeNumbers(columnIndex), states: batch.takeStates(columnIndex), typeId };
            case 'string': {
                const states = batch.takeStates(columnIndex);
                const textEnds = batch.takeTextEnds(columnIndex); // Taken before the text they are counted from.
                const text = batch.takeText(columnIndex);
                let valueStart = 0;
                const values = Array.from(states, (state, index) => {
                    const valueEnd = textEnds[index] ?? valueStart;
                    const value = state === STATE_NULL ? null : text.slice(valueStart, valueEnd);
                    valueStart = valueEnd;
                    return value;
                });
                return { typeId: 'text', values };
            }
            case 'unknown':
                return { typeId };
        }
    });
    batch.free();
    return { columns, invalidValueCounts, recordCount };
}

// A column as Apache Arrow keeps it, in the Arrow type a store gives a column of its type, so the store takes the
// blocks as they are and no value is read here. A column's values are taken before its nulls are counted, because a
// time that is not a moment has no value.
function unpackArrowColumn(batch: ConvertedBatch, columnConfig: ColumnReadingConfig, columnIndex: number): ConvertedColumn {
    const { dataSubtypeId } = columnConfig;
    const typeId = columnConfig.derivedFromColumnIndex == null ? columnConfig.dataTypeId : 'string';
    const takePresence = (): { nullCount: number; typeId: 'arrow'; validity: Uint8Array } => {
        return { nullCount: batch.countArrowNulls(columnIndex), typeId: 'arrow', validity: batch.takeArrowValidity(columnIndex) };
    };
    switch (typeId) {
        case 'boolean': {
            const data = batch.takeArrowBooleans(columnIndex);
            return { ...takePresence(), arrowTypeId: 'bool', data };
        }
        case 'numeric': {
            if (dataSubtypeId === 'integer' || dataSubtypeId === 'bigint') {
                const data = batch.takeArrowWholeNumbers(columnIndex);
                return { ...takePresence(), arrowTypeId: 'int64', data };
            }
            const data = batch.takeArrowNumbers(columnIndex);
            return { ...takePresence(), arrowTypeId: 'float64', data };
        }
        case 'temporal': {
            if (dataSubtypeId === 'date' || dataSubtypeId === 'time') {
                const data = batch.takeArrowDays(columnIndex, dataSubtypeId === 'time');
                return { ...takePresence(), arrowTypeId: dataSubtypeId === 'time' ? 'timeMillisecond' : 'dateDay', data };
            }
            const data = batch.takeArrowTimestamps(columnIndex);
            return { ...takePresence(), arrowTypeId: 'timestampMillisecond', data };
        }
        case 'string': {
            const valueOffsets = batch.takeArrowTextOffsets(columnIndex); // Taken before the text they are worked out from.
            const data = batch.takeArrowTextBytes(columnIndex);
            return { ...takePresence(), arrowTypeId: 'utf-8', data, valueOffsets };
        }
        case 'unknown':
            return { typeId };
    }
}

// The Rust core splits on one byte, so a delimiter the user typed must be one ASCII character. Anything longer is
// refused rather than cut to its first character, which would read the item wrongly.
function convertDelimiterToByte(delimiter: ValueDelimiterId): number {
    return convertCharacterToByte(getValueDelimiterCharacter(delimiter), 'Value delimiter');
}

function convertCharacterToByte(character: string, name: string): number {
    const byte = character.codePointAt(0);
    if (byte == null || character.length !== 1 || byte > 0x7f) throw new Error(`${name} '${character}' is not a single ASCII character.`);
    return byte;
}

// The comment, quote and escape characters the user chose, as the Rust core takes them. An escape character the same
// as the quote is how a quote is written twice, which is the core's own way, so it is left out. Each is one byte, as
// the value delimiter is, and a longer one is refused.
function constructCharacterBytes(readingConfig: DelimitedTextReadingConfig = DEFAULT_DELIMITED_TEXT_READING_CONFIG): RecordCharacterBytes {
    const { commentCharacter, escapeCharacter, quoteCharacter } = readingConfig;
    const hasEscape = quoteCharacter !== '' && escapeCharacter !== undefined && escapeCharacter !== quoteCharacter;
    return {
        comment: commentCharacter === '' ? undefined : convertCharacterToByte(commentCharacter, 'Comment character'),
        escape: hasEscape ? convertCharacterToByte(escapeCharacter, 'Escape character') : undefined,
        quote: quoteCharacter === '' ? undefined : convertCharacterToByte(quoteCharacter, 'Quote character')
    };
}

// The Rust core reads UTF-8. Text in any other encoding is decoded and encoded again as UTF-8 on the way in, so it is
// read as the shared decoder reads it. UTF-8 is passed straight through, which saves a copy of every chunk.
async function constructUtf8Transcoder(encodingId: string, toolConfigs: ToolConfig[]): Promise<Utf8Transcoder | undefined> {
    const decoder = await constructTextDecoder(encodingId, toolConfigs);
    if (decoder.encoding === 'utf-8') return undefined;
    const encoder = new TextEncoder();
    return {
        finish: () => encoder.encode(decoder.decode()),
        transcode: (bytes) => encoder.encode(decoder.decode(bytes, { stream: true }))
    };
}

// The issues the core kept, each with the wording csv-parse gives the same problem, because the app shows its own
// text only for the ids it knows. A record left out is a warning, because the records after it are still read. A quote
// never closed is an error, because it takes in the rest of the text, so nothing after it is read.
function takeIssues(recordCounter: RecordCounter): SampleIssue[] {
    const recordIssues = recordCounter.takeIssues() as RecordIssue[];
    return recordIssues.map(({ endLineNumber, fieldNumber, id, lineNumber, value }) => ({
        endLineNumber,
        fieldNumber,
        id,
        lineNumber,
        message: ISSUE_MESSAGES[id],
        severityId: id === 'CSV_QUOTE_NOT_CLOSED' ? 'error' : 'warning',
        value
    }));
}

// Builds each record in the batch, which is freed once read. A value with nothing written, such as ',,', is null, and
// an empty quoted value, '""', stays an empty string, so the two can still be told apart.
function unpackRecordBatch(batch: RecordBatch): ParsedRecord[] {
    const recordValueCounts = batch.takeRecordValueCounts();
    const valueEnds = batch.takeValueEnds(); // Taken before the text they are counted from.
    const text = batch.takeText();
    const valueQuoted = batch.takeValueQuoted();
    batch.free();
    const records: ParsedRecord[] = [];
    let valueIndex = 0;
    let valueStart = 0;
    for (const valueCount of recordValueCounts) {
        const record: ParsedRecord = [];
        for (let index = 0; index < valueCount; index++) {
            const valueEnd = valueEnds[valueIndex] ?? valueStart;
            record.push(valueEnd === valueStart && valueQuoted[valueIndex] !== 1 ? null : text.slice(valueStart, valueEnd));
            valueStart = valueEnd;
            valueIndex++;
        }
        records.push(record);
    }
    return records;
}
