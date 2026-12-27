/**
 * Data types.
 */

// Framework dependencies.
import { selectListedValues } from '@/dataTypes/columnProfile';
import type { ColumnAuditConfig, ColumnAuditor, DeclaredColumnConfig, InferenceSummary, ParsedRecord, ParsedRecordsChunk, StreamAudit } from '@dpuse/dpuse-shared';
import { type ColumnLocale, type ColumnTally, completeColumn, constructColumnTally, tallyValue } from '@/dataTypes/columnTally';
import type { CompleteStreamAuditOptions, ParseStreamSummary, StreamAuditColumn, StreamAuditor, StreamAuditResult } from '@dpuse/dpuse-shared';
import { constructDefaultColumnAuditConfig, inferUncountedValue } from '@/dataTypes/inference';
import { determineLocaleDateOrder, determineLocaleDecimalSeparator } from '@/dataTypes/columnTally';
import type { InferenceRecord, InferenceResult } from '@/dataTypes/inference/inferenceResult';

const YEAR_PATTERN = /^(?:19|20)\d{2}$/u; // 1900 to 2099, the years a header such as '1960' names.

interface ColumnSet {
    columnConfigs: ColumnAuditConfig[];
    complete: (dataRecordCount: number, isComplete: boolean) => void;
    completeColumns: (dataRecordCount: number, declaredColumnConfigs: DeclaredColumnConfig[] | undefined, locale?: ColumnLocale) => void; // Every column of the item, without the columns of units 'complete' adds.
    establishColumns: (columnCount: number) => void; // So a record that was not counted still gives the item its columns.
    inferRecord: (parsedRecord: ParsedRecord) => InferenceRecord;
    tallies: ColumnTally[];
    tallyRecord: (parsedRecord: ParsedRecord) => void;
}

// What a column of numbers counted about its units, which says whether it needs a column for them.
type UnitTally = Pick<ColumnTally, 'plainNumberValueCount' | 'unitCounts'>;

const EN_DASH = '\u{2013}';
const EM_DASH = '\u{2014}';

/**
 *
 */
// Words that always mean no value, in every column: what databases and exports write for a missing value, 'not a
// number', and a spreadsheet's 'not available' error. They are almost never real text.
const DEFINITE_NULL_VALUE_STRINGS = new Set([String.raw`\N`, 'NULL', 'Null', 'null', 'NAN', 'NaN', 'nan', '#N/A']);

// Words that mean no value in a number, date or boolean column, but can be real text: 'NA' is Namibia's country code,
// 'None' and 'N/A' can be answers, and a dash can be part of a code. A text column keeps them unless the user chooses
// otherwise.
const AMBIGUOUS_NULL_VALUE_STRINGS = new Set(['NA', 'na', 'N/A', 'n/a', 'N.A.', 'n.a.', 'None', 'NONE', 'none', 'NIL', 'Nil', 'nil', '-', '--', '---', EN_DASH, EM_DASH]);

const NULL_VALUE_STRINGS = DEFINITE_NULL_VALUE_STRINGS.union(AMBIGUOUS_NULL_VALUE_STRINGS);

/**
 * Infer data types. The first record is counted only once it is known not to be a header, which takes full results for
 * it. The rest are only counted, as an audit counts a whole object. 'hasHeaders' replaces detection when the user has
 * said whether the first record is a header. 'declaredColumnConfigs' are the columns the item's source states, by
 * position, whose types and labels are taken rather than inferred. 'isComplete' says the records are every record of
 * the item, so what no value showed, such as a unit, is known not to be there. Without it they are taken to be the
 * first part of the item.
 */
function inferDataTypes(parsedRecords: ParsedRecord[], hasHeaders?: boolean, declaredColumnConfigs?: DeclaredColumnConfig[], isComplete = false): InferenceSummary {
    const columns = constructColumnSet(declaredColumnConfigs);
    const [firstRecord] = parsedRecords;
    for (const parsedRecord of parsedRecords.slice(1)) columns.tallyRecord(parsedRecord);

    const firstInferenceRecord = firstRecord == null ? undefined : columns.inferRecord(firstRecord);
    const { hasHeaderRow, headerRecord } =
        hasHeaders === undefined
            ? detectHeaderRow(firstInferenceRecord, parsedRecords.length, columns.columnConfigs)
            : { hasHeaderRow: hasHeaders, headerRecord: hasHeaders ? firstInferenceRecord : undefined };
    if (firstRecord != null && !hasHeaderRow) columns.tallyRecord(firstRecord);

    labelColumns(columns.columnConfigs, headerRecord, declaredColumnConfigs);
    columns.complete(Math.max(0, parsedRecords.length - (hasHeaderRow ? 1 : 0)), isComplete);
    return { columnConfigs: columns.columnConfigs, hasHeaders: hasHeaderRow };
}

/**
 * Construct column auditor. Unlike 'inferDataTypes', which reads a preview held in memory, it reads a whole object a
 * chunk at a time and keeps only counts. 'hasHeaders' comes from the preview. When it is undefined, the preview found
 * no header, so the first record is held back and checked again against every record after it, which can find a
 * header a short preview missed. 'declaredColumnConfigs' are the columns the item's source states, as for
 * 'inferDataTypes'.
 */
function constructColumnAuditor(hasHeaders: boolean | undefined, declaredColumnConfigs?: DeclaredColumnConfig[]): ColumnAuditor {
    const columns = constructColumnSet(declaredColumnConfigs);
    let dataRecordCount = 0;
    let leadingRecord: ParsedRecord | undefined;
    let isLeadingRecord = true;

    return {
        auditRecords(parsedRecords: ParsedRecord[]): void {
            for (const parsedRecord of parsedRecords) {
                if (isLeadingRecord && hasHeaders !== false) {
                    leadingRecord = parsedRecord;
                } else {
                    dataRecordCount++;
                    columns.tallyRecord(parsedRecord);
                }
                isLeadingRecord = false;
            }
        },
        completeAudit(isComplete = false): InferenceSummary {
            const leadingInferenceRecord = leadingRecord == null ? undefined : columns.inferRecord(leadingRecord);
            const { hasHeaderRow, headerRecord } =
                hasHeaders === true
                    ? { hasHeaderRow: true, headerRecord: leadingInferenceRecord }
                    : detectHeaderRow(leadingInferenceRecord, dataRecordCount + 1, columns.columnConfigs);
            if (leadingRecord != null && !hasHeaderRow) {
                dataRecordCount++;
                columns.tallyRecord(leadingRecord);
            }
            labelColumns(columns.columnConfigs, headerRecord, declaredColumnConfigs);
            columns.complete(dataRecordCount, isComplete);
            return { columnConfigs: columns.columnConfigs, hasHeaders: hasHeaderRow };
        }
    };
}

// Audits the records a parser's 'parseStream' hands over, for a parser's 'auditStream' to hand on. Yields the number of
// records in each chunk once it is audited, and reads no further until the next is asked for. The time spent auditing
// is kept apart from the parser's own in the summary, so a caller can tell what each cost. A caller that stops early, or
// throws, also stops the parser's read.
async function* auditParsedStream(
    parsing: AsyncIterator<ParsedRecordsChunk, ParseStreamSummary, undefined>,
    hasHeaders: boolean | undefined
): AsyncGenerator<{ recordCount: number }, StreamAudit, undefined> {
    const streamAuditor = constructStreamAuditor(hasHeaders);
    let auditDuration = 0;
    let isParsingDone = false;
    try {
        let parsed = await parsing.next();
        while (parsed.done !== true) {
            const { records } = parsed.value;
            const auditStartedAt = performance.now();
            for (const parsedRecord of records) streamAuditor.auditRecord(parsedRecord);
            auditDuration += performance.now() - auditStartedAt;
            yield { recordCount: records.length };
            parsed = await parsing.next();
        }
        isParsingDone = true;
        return streamAuditor.constructStreamAudit({ ...parsed.value, auditDuration });
    } finally {
        if (!isParsingDone) await parsing.return?.();
    }
}

/**
 * Construct stream auditor. Audits an item's columns inside a JavaScript parser's 'auditStream', a record at a time as
 * the parser reads it, so no chunk of records is built only to be audited. It counts each value as
 * 'constructColumnAuditor' does and hands the audit over as a parser that audits in WebAssembly does, so
 * 'completeStreamAudit' completes both the same way. Unless 'hasHeaders' is false, the first record is held back for
 * 'completeStreamAudit' to decide whether it is a header.
 */
function constructStreamAuditor(hasHeaders: boolean | undefined): StreamAuditor {
    const columns = constructColumnSet(undefined);
    let dataRecordCount = 0;
    let leadingRecord: ParsedRecord | undefined;
    let isLeadingRecord = true;

    function completeColumns({ countsLeadingRecord, dateOrderId, decimalSeparatorId, declaredColumnConfigs, labels }: CompleteStreamAuditOptions): StreamAuditResult {
        if (leadingRecord != null && countsLeadingRecord) {
            dataRecordCount++;
            columns.tallyRecord(leadingRecord);
        } else if (leadingRecord != null) {
            columns.establishColumns(leadingRecord.length); // A header wider than every record under it has a column for each of its values.
        }
        // A column's name can support its holding categories, so each column is named before it is completed.
        for (const [columnIndex, columnConfig] of columns.columnConfigs.entries()) {
            const label = labels[columnIndex];
            if (label !== undefined) columnConfig.label = { en: label };
        }
        columns.completeColumns(dataRecordCount, declaredColumnConfigs, { dateOrderId, decimalSeparatorId });
        const streamAuditColumns = columns.columnConfigs.map(
            ({ hasMissingValues: _hasMissingValues, label: _label, leadingInferenceCounts: _leadingInferenceCounts, ...column }, columnIndex): StreamAuditColumn => {
                const tally = columns.tallies[columnIndex];
                return { ...column, plainNumberValueCount: tally?.plainNumberValueCount ?? 0, unitCounts: [...(tally?.unitCounts ?? [])], valueCount: tally?.valueCount ?? 0 };
            }
        );
        return { columns: streamAuditColumns, dataRecordCount };
    }

    return {
        auditRecord(parsedRecord: ParsedRecord): void {
            if (isLeadingRecord && hasHeaders !== false) {
                leadingRecord = parsedRecord;
            } else {
                dataRecordCount++;
                columns.tallyRecord(parsedRecord);
            }
            isLeadingRecord = false;
        },
        constructStreamAudit(summary: ParseStreamSummary): StreamAudit {
            return {
                complete: completeColumns,
                discard(): void {
                    // The columns are ordinary objects, so there is nothing to free.
                },
                inferenceCounts: columns.columnConfigs.map(({ inferenceCounts }) => inferenceCounts),
                leadingRecord,
                summary
            };
        }
    };
}

/**
 * Complete stream audit. Describes the columns of an audit that a parser made itself, as 'constructColumnAuditor'
 * describes the columns it audited. The parser counted every value, so only what it leaves to its caller is done
 * here: telling whether the record it held back is a header, naming the columns, and adding the columns of units.
 * 'hasHeaders' comes from the preview, and 'declaredColumnConfigs' are the columns the item's source states, as for
 * 'constructColumnAuditor'.
 */
function completeStreamAudit(streamAudit: StreamAudit, hasHeaders: boolean | undefined, isComplete: boolean, declaredColumnConfigs?: DeclaredColumnConfig[]): InferenceSummary {
    const { inferenceCounts, leadingRecord, summary } = streamAudit;
    // Each column as it stands before it is completed, which is what a header is told from and named in.
    const columnCount = Math.max(inferenceCounts.length, leadingRecord?.length ?? 0);
    const leadingColumnConfigs = Array.from({ length: columnCount }, (_, columnIndex) => ({
        ...constructDefaultColumnAuditConfig(`Column ${String(columnIndex + 1)}`),
        inferenceCounts: inferenceCounts[columnIndex] ?? {}
    }));
    const leadingInferenceRecord = leadingRecord?.map((parsedValue, columnIndex) =>
        inferUncountedValue(parsedValue, leadingColumnConfigs[columnIndex] ?? constructDefaultColumnAuditConfig())
    );
    const { hasHeaderRow, headerRecord } =
        hasHeaders === true ? { hasHeaderRow: true, headerRecord: leadingInferenceRecord } : detectHeaderRow(leadingInferenceRecord, summary.recordCount, leadingColumnConfigs);
    labelColumns(leadingColumnConfigs, headerRecord, declaredColumnConfigs);

    const { columns, dataRecordCount } = streamAudit.complete({
        countsLeadingRecord: leadingRecord != null && !hasHeaderRow,
        dateOrderId: determineLocaleDateOrder(),
        decimalSeparatorId: determineLocaleDecimalSeparator(),
        declaredColumnConfigs,
        labels: leadingColumnConfigs.map(({ label }) => label.en ?? '')
    });
    const columnConfigs = columns.map(({ plainNumberValueCount: _plainNumberValueCount, unitCounts: _unitCounts, valueCount, ...column }, columnIndex): ColumnAuditConfig => {
        const { label } = leadingColumnConfigs[columnIndex] ?? constructDefaultColumnAuditConfig(`Column ${String(columnIndex + 1)}`);
        return { ...constructDefaultColumnAuditConfig(), ...column, hasMissingValues: valueCount !== dataRecordCount, label };
    });
    // Added after every column of the item, so each of those keeps the position its values have in a record.
    for (const [columnIndex, { plainNumberValueCount, unitCounts }] of columns.entries()) {
        const columnConfig = columnConfigs[columnIndex];
        const unitTally = { plainNumberValueCount, unitCounts: new Map(unitCounts) };
        const { requiresUnitColumn, unitId } = determineColumnUnit(columnConfig, unitTally, isComplete);
        if (columnConfig != null && unitId !== undefined) columnConfig.unitId = unitId;
        if (!requiresUnitColumn) continue;
        const unitColumnConfig = constructUnitColumnConfig(columnConfig, unitTally, columnIndex, dataRecordCount);
        if (unitColumnConfig != null) columnConfigs.push(unitColumnConfig);
    }
    return { columnConfigs, hasHeaders: hasHeaderRow };
}

//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
//#region: Helpers.
//──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * The columns of one read of an object, each with its config and its running tally.
 */
function constructColumnSet(declaredColumnConfigs: DeclaredColumnConfig[] | undefined): ColumnSet {
    const columnConfigs: ColumnAuditConfig[] = [];
    const tallies: ColumnTally[] = [];

    function establishColumn(columnIndex: number): { columnConfig: ColumnAuditConfig; tally: ColumnTally } {
        const columnConfig = (columnConfigs[columnIndex] ??= constructDefaultColumnAuditConfig(`Column ${String(columnIndex + 1)}`));
        const tally = (tallies[columnIndex] ??= constructColumnTally());
        return { columnConfig, tally };
    }

    function completeColumns(dataRecordCount: number, columnDeclaredColumnConfigs: DeclaredColumnConfig[] | undefined, locale?: ColumnLocale): void {
        for (const [columnIndex, columnConfig] of columnConfigs.entries()) {
            const { tally } = establishColumn(columnIndex);
            completeColumn(tally, columnConfig, columnDeclaredColumnConfigs?.[columnIndex], locale);
            columnConfig.blankValueCount = tally.blankValueCount;
            columnConfig.nullValueCount = tally.nullValueCount;
            columnConfig.emptyValueCount = dataRecordCount - tally.valueCount - tally.blankValueCount - tally.nullValueCount; // Whatever is left has no value in the item, including records too short to reach the column.
            columnConfig.hasMissingValues = tally.valueCount !== dataRecordCount;
        }
    }

    return {
        columnConfigs,
        tallies,
        complete(dataRecordCount: number, isComplete: boolean): void {
            const itemColumnCount = columnConfigs.length;
            completeColumns(dataRecordCount, declaredColumnConfigs);
            // Added after every column of the item, so each of those keeps the position its values have in a record.
            for (let columnIndex = 0; columnIndex < itemColumnCount; columnIndex++) {
                const columnConfig = columnConfigs[columnIndex];
                const { requiresUnitColumn, unitId } = determineColumnUnit(columnConfig, tallies[columnIndex], isComplete);
                if (columnConfig != null && unitId !== undefined) columnConfig.unitId = unitId;
                if (!requiresUnitColumn) continue;
                const unitColumnConfig = constructUnitColumnConfig(columnConfig, tallies[columnIndex], columnIndex, dataRecordCount);
                if (unitColumnConfig != null) columnConfigs.push(unitColumnConfig);
            }
        },
        completeColumns,
        establishColumns(columnCount: number): void {
            for (let columnIndex = 0; columnIndex < columnCount; columnIndex++) establishColumn(columnIndex);
        },
        inferRecord(parsedRecord: ParsedRecord): InferenceRecord {
            return parsedRecord.map((parsedValue, columnIndex) => {
                const { columnConfig } = establishColumn(columnIndex);
                return inferUncountedValue(parsedValue, columnConfig);
            });
        },
        tallyRecord(parsedRecord: ParsedRecord): void {
            for (const [columnIndex, parsedValue] of parsedRecord.entries()) {
                const { columnConfig, tally } = establishColumn(columnIndex);
                tallyValue(tally, columnConfig, parsedValue);
            }
        }
    };
}

/**
 * Determine column unit. Says whether a column of numbers needs a column for its units, and which one unit it has
 * when it does not. An audit of part of an item always needs one, because a unit can first appear past the part
 * audited. Once every value is audited, a column needs none when no value has a unit. It needs none either when the
 * values have one unit between them, which is then kept on the column itself, and a value written without it is taken
 * to have it: a price list in dollars often leaves the sign off some amounts. Only values in more than one unit need
 * each told apart. Percentages beside plain numbers are also kept apart, because '50%' is read as 0.5 and '50' as 50,
 * so they are not on one scale.
 */
function determineColumnUnit(
    columnConfig: ColumnAuditConfig | undefined,
    tally: UnitTally | undefined,
    isComplete: boolean
): { requiresUnitColumn: boolean; unitId: string | undefined } {
    if (tally == null || columnConfig?.dataTypeId !== 'numeric') return { requiresUnitColumn: false, unitId: undefined };
    if (!isComplete) return { requiresUnitColumn: true, unitId: undefined };
    const [unitId, ...otherUnitIds] = tally.unitCounts.keys();
    const hasOneUnit = unitId !== undefined && otherUnitIds.length === 0 && (unitId !== '%' || tally.plainNumberValueCount === 0);
    return { requiresUnitColumn: unitId !== undefined && !hasOneUnit, unitId: hasOneUnit ? unitId : undefined };
}

/**
 * Construct unit column config. A column of numbers can carry a unit on each value: a currency, such as 'USD' or '€',
 * or a percent sign. The number loads without it, so the unit of each number becomes a column of its own, worked out
 * from the numbers when the item loads. It lets numbers in several currencies be told apart, and a percentage be shown
 * as one. Every column of numbers has one, because a unit can first appear past the part of the item audited. It is
 * text even when empty, so it always loads.
 */
function constructUnitColumnConfig(
    columnConfig: ColumnAuditConfig | undefined,
    tally: UnitTally | undefined,
    columnIndex: number,
    dataRecordCount: number
): ColumnAuditConfig | undefined {
    if (tally == null || columnConfig?.dataTypeId !== 'numeric') return undefined;

    const unitCounts = [...tally.unitCounts].toSorted((left, right) => right[1] - left[1]);
    const unitIds = unitCounts.map(([unitId]) => unitId).toSorted((left, right) => left.localeCompare(right));
    const valueCount = unitCounts.reduce((total, [, count]) => total + count, 0);
    const voidValueCount = dataRecordCount - valueCount;
    const unitLengths = unitIds.map((unitId) => unitId.length);
    const listedUnits = selectListedValues(unitCounts);
    const sourceLabel = columnConfig.label.en ?? `Column ${String(columnIndex + 1)}`;
    return {
        ...constructDefaultColumnAuditConfig(`${sourceLabel} unit`),
        blankValueCount: 0,
        dataSubtypeId: 'plain',
        dataTypeId: 'string',
        derivedFromColumnIndex: columnIndex,
        validFormats: Object.fromEntries(unitCounts),
        inferenceCounts: valueCount === 0 ? {} : { 'string.plain': valueCount },
        invalidDistinctValueCount: 0,
        invalidFrequentValues: {},
        invalidValueCount: 0,
        hasMissingValues: voidValueCount > 0,
        validIsUnique: valueCount > 0 && unitCounts.every(([, count]) => count === 1),
        validMaxSize: valueCount === 0 ? undefined : Math.max(...unitLengths),
        validMinSize: valueCount === 0 ? undefined : Math.min(...unitLengths),
        emptyValueCount: voidValueCount,
        nullValueCount: 0,
        validDistinctValueCount: unitIds.length,
        validFrequentValues: listedUnits.frequentValues,
        validLeastFrequentValues: listedUnits.leastFrequentValues,
        validSingleValueCount: unitCounts.filter(([, count]) => count === 1).length,
        validValueCount: valueCount
    };
}

/**
 * Detect if first row contains headers. Each column compares its first value with the values below it and votes: a
 * value of a different type says header, a value of the same type says data, and a column that cannot tell does not
 * vote. The first row is a header when header votes outnumber data votes, so a tie, or no votes, means no header.
 */
function detectHeaderRow(
    firstRow: InferenceRecord | undefined,
    recordCount: number,
    columnConfigs: ColumnAuditConfig[]
): { hasHeaderRow: boolean; headerRecord: InferenceRecord | undefined } {
    if (!firstRow || recordCount < 2 || firstRow.length === 0) return { hasHeaderRow: false, headerRecord: undefined };

    let headerVoteCount = 0;
    let dataVoteCount = 0;
    for (const [columnIndex, firstCell] of firstRow.entries()) {
        const columnConfig = columnConfigs[columnIndex];
        const vote = columnConfig == null ? undefined : voteOnHeaderCell(firstCell, columnConfig);
        if (vote === 'header') headerVoteCount++;
        else if (vote === 'data') dataVoteCount++;
    }
    return headerVoteCount > dataVoteCount ? { hasHeaderRow: true, headerRecord: firstRow } : { hasHeaderRow: false, headerRecord: undefined };
}

/**
 * Vote on header cell. A text column cannot tell, because text can be anything, and nor can a column with no values
 * below its first. A whole number above mostly decimals says header, as with '1960' above '11.49'. A year above whole
 * numbers looks like data but is almost always a label, such as '1960' above yearly counts, so it does not vote.
 */
function voteOnHeaderCell(firstCell: InferenceResult, columnConfig: ColumnAuditConfig): 'data' | 'header' | undefined {
    if (firstCell.dataTypeId === 'unknown') return undefined;
    const { typeId: dataTypeKey } = findDominantType(columnConfig, false);
    const [dataTypeId] = dataTypeKey.split('.', 1);
    if (dataTypeKey === '' || dataTypeId === 'string') return undefined;
    if (firstCell.dataTypeId !== dataTypeId) return 'header';

    const isWholeNumber = firstCell.dataTypeId === 'numeric' && firstCell.dataSubtypeId !== 'decimal';
    if (isWholeNumber && dataTypeKey === 'numeric.decimal') return 'header';
    if (isWholeNumber && YEAR_PATTERN.test(firstCell.inputValue.trim())) return undefined;
    return 'data';
}

/**
 * Label each column with its header value, when there is one. A label the source states replaces it.
 */
function labelColumns(columnConfigs: ColumnAuditConfig[], headerRecord: InferenceRecord | undefined, declaredColumnConfigs: DeclaredColumnConfig[] | undefined): void {
    const headerCells = headerRecord ?? [];
    for (const [headerIndex, headerCell] of headerCells.entries()) {
        if (headerCell.inferredValue == null) continue;
        const columnConfig = columnConfigs[headerIndex];
        if (columnConfig == null) continue; // Defensive, should not happen.
        columnConfig.label = { en: String(headerCell.inferredValue) };
    }
    if (declaredColumnConfigs == null) return;
    for (const [columnIndex, declaredColumnConfig] of declaredColumnConfigs.entries()) {
        const columnConfig = columnConfigs[columnIndex];
        if (columnConfig != null && declaredColumnConfig.label != null) columnConfig.label = { en: declaredColumnConfig.label };
    }
}

/**
 * Find the dominant data type in a column, excluding header row counts if present.
 */
function findDominantType(columnConfig: ColumnAuditConfig, hasHeaderRow: boolean): { typeId: string; count: number } {
    let topDataKindId = '';
    let topDataKindCount = 0;

    for (const [dataKindId, totalCount] of Object.entries(columnConfig.inferenceCounts)) {
        let adjustedCount = totalCount;
        if (hasHeaderRow) {
            const headerCount = columnConfig.leadingInferenceCounts[dataKindId] ?? 0;
            adjustedCount = totalCount - headerCount;
        }

        if (adjustedCount <= topDataKindCount) continue;

        topDataKindId = dataKindId;
        topDataKindCount = adjustedCount;
    }

    return { typeId: topDataKindId, count: topDataKindCount };
}

//#endregion ───────────────────────────────────────────────────────────────────────────────────────────────────────────

// Exposures.
export { DEFINITE_NULL_VALUE_STRINGS, NULL_VALUE_STRINGS, auditParsedStream, completeStreamAudit, constructColumnAuditor, constructStreamAuditor, inferDataTypes };
