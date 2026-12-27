/**
 * Column auditor tests.
 */

// Vendor dependencies.
import { describe, expect, it, vi } from 'vitest';

// Framework dependencies.
import type { ColumnAuditConfig, ParsedRecord } from '@dpuse/dpuse-shared';
import { constructColumnAuditor, inferDataTypes } from '@/dataTypes';

function constructRecord(...values: (string | null)[]): ParsedRecord {
    return values.map((value) => (value === '' ? null : value)); // Unquoted, so an empty value is read as null, as ',,' is.
}

function assertColumn(columnConfig: ColumnAuditConfig | undefined): ColumnAuditConfig {
    if (columnConfig == null) throw new Error('No column.');
    return columnConfig;
}

function auditColumn(values: (string | null)[]): ColumnAuditConfig {
    const columnAuditor = constructColumnAuditor(false);
    columnAuditor.auditRecords(values.map((value) => constructRecord(value)));
    return assertColumn(columnAuditor.completeAudit().columnConfigs[0]);
}

// The labels of the columns an audit of one column gives, derived columns included.
function auditUnits(values: string[]): (string | undefined)[] {
    const columnAuditor = constructColumnAuditor(false);
    columnAuditor.auditRecords(values.map((value) => constructRecord(value)));
    return columnAuditor.completeAudit().columnConfigs.map((columnConfig) => columnConfig.label.en);
}

// The labels of the columns an audit of every value of one column gives, with the unit kept on the column itself.
function auditWholeItem(values: string[]): { labels: (string | undefined)[]; unitId: string | undefined } {
    const columnAuditor = constructColumnAuditor(false);
    columnAuditor.auditRecords(values.map((value) => constructRecord(value)));
    const { columnConfigs } = columnAuditor.completeAudit(true);
    return { labels: columnConfigs.map((columnConfig) => columnConfig.label.en), unitId: columnConfigs[0]?.unitId };
}

// Audits the values as the second column, so the first stays typed whatever they are.
function auditValues(values: ParsedRecord): ColumnAuditConfig {
    const columnAuditor = constructColumnAuditor(false);
    columnAuditor.auditRecords(values.map((value) => ['id', value]));
    return assertColumn(columnAuditor.completeAudit().columnConfigs[1]);
}

describe('constructColumnAuditor', () => {
    it('labels columns from the header record and types them from the data across chunks', () => {
        const columnAuditor = constructColumnAuditor(true);
        columnAuditor.auditRecords([constructRecord('id', 'name'), constructRecord('1', 'Ann')]);
        columnAuditor.auditRecords([constructRecord('2', 'Bob'), constructRecord('3', 'Cy')]);

        const columnConfigs = columnAuditor.completeAudit().columnConfigs;

        expect(columnConfigs.map((columnConfig) => columnConfig.label)).toEqual([{ en: 'id' }, { en: 'name' }, { en: 'id unit' }]);
        expect(columnConfigs.map((columnConfig) => columnConfig.dataTypeId)).toEqual(['numeric', 'string', 'string']);
    });

    it('counts blank, null and missing values as void', () => {
        const columnAuditor = constructColumnAuditor(true);
        columnAuditor.auditRecords([constructRecord('a', 'b'), constructRecord('1', ''), constructRecord('2', 'NULL'), constructRecord('3'), constructRecord('4', '5')]);

        const columnConfigs = columnAuditor.completeAudit().columnConfigs;

        expect(columnConfigs.map((columnConfig) => countMissingValues(columnConfig))).toEqual([0, 3, 4, 4]); // Both columns are numbers, and their unit columns hold no unit.
        expect(columnConfigs.map((columnConfig) => columnConfig.hasMissingValues)).toEqual([false, true, true, true]);
    });

    it('keeps an invalid value out of the missing values, because it is counted apart', () => {
        expect(auditColumn(['1', '2', '3', 'x']).hasMissingValues).toBe(false);
    });

    it('leaves blanks out of the 70% rule', () => {
        const columnConfig = auditColumn(['1', '2', '3', '4', '5', '6', '', '', '', '']);

        expect(columnConfig.dataTypeId).toBe('numeric');
        expect(countMissingValues(columnConfig)).toBe(4);
    });

    it('makes a column with no type at 70% text, so that nothing is lost', () => {
        const columnConfig = auditColumn(['1', '2', '3', 'a', 'b']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId, columnConfig.invalidValueCount]).toEqual(['string', 'plain', 0]);
    });

    it('leaves a column of only void values unknown', () => {
        expect(auditColumn(['', 'NULL', null]).dataTypeId).toBe('unknown');
    });

    it('counts whole numbers and decimals as one type, and takes the wider', () => {
        const columnConfig = auditColumn(['10', '20.50', '30', '40.25', '50.75', '60.10']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId]).toEqual(['numeric', 'decimal']);
    });

    it('counts dates and date-times as one type, and takes the wider', () => {
        const columnConfig = auditColumn(['2024-01-02', '2024-01-02 10:11', '2024-01-03', '2024-01-03 10:11', '2024-01-04 09:00']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId]).toEqual(['temporal', 'dateTime']);
    });

    it('stores dates and times from one column as date-times', () => {
        expect(auditColumn(['2024-01-02', '10:11']).dataSubtypeId).toBe('dateTime');
    });

    it('counts the values that do not fit the column’s type', () => {
        expect(auditColumn(['1', '2', '3', '4', '5', '6', '7', '8', 'x', 'y']).invalidValueCount).toBe(2);
    });

    it('records how many values have each format, for every type that has one', () => {
        expect(auditColumn(['2024-01-02', '2024-01-03', '25/03/2024']).validFormats).toEqual({ 'dd/MM/yyyy': 1, 'yyyy-MM-dd': 2 });
        expect(auditColumn(['1,234.56', '$12', '12%', '(5)']).validFormats).toEqual({ $99: 1, '(9)': 1, '9,999.99': 1, '99%': 1 });
        expect(auditColumn(['Yes', 'No', 'true']).validFormats).toEqual({ No: 1, Yes: 1, true: 1 });
        expect(auditColumn(['AB-1234', 'cd-5678', 'Ab 12']).validFormats).toEqual({ 'XX-9999': 1, 'xx-9999': 1, 'Xx 99': 1 });
    });

    it('lists only the formats of values that fit the column type', () => {
        expect(auditColumn(['1', '22', '3', '44', 'high']).validFormats).toEqual({ '9': 2, '99': 2 });
        expect(auditColumn(['ab', 'cd', '1']).validFormats).toEqual({ xx: 2, '9': 1 });
    });

    it('writes every letter, however long the run', () => {
        expect(auditColumn(['Leeds', 'London', 'Ely']).validFormats).toEqual({ Xxx: 1, Xxxxx: 1, Xxxxxx: 1 });
        expect(auditColumn(['ABCDE-12', 'abcd 1']).validFormats).toEqual({ 'XXXXX-99': 1, 'xxxx 9': 1 });
    });

    it('describes each date as it is written', () => {
        expect(auditColumn(['1/5/2024', '3/9/2024', '12/25/2024']).validFormats).toEqual({ 'M/d/yyyy': 2, 'MM/dd/yyyy': 1 });
        expect(auditColumn(['01/05/2024', '1/5/2024']).validFormats).toEqual({ 'M/d/yyyy': 1, 'MM/dd/yyyy': 1 });
        expect(auditColumn(['Jan 5 2024', 'January 15 2024']).validFormats).toEqual({ 'MMM d yyyy': 1, 'MMMM dd yyyy': 1 });
        expect(auditColumn(['9:05 PM', '10:30 AM']).validFormats).toEqual({ 'h:mm a': 1, 'hh:mm a': 1 });
    });

    it('describes an ambiguous date as written, in the order its column settles', () => {
        expect(auditColumn(['3/4/2024', '25/3/2024', '12/11/2024']).validFormats).toEqual({ 'd/M/yyyy': 1, 'dd/M/yyyy': 1, 'dd/MM/yyyy': 1 });
    });

    it('describes a number by its digits, so a whole and a decimal number differ', () => {
        expect(auditColumn(['99', '99,9']).validFormats).toEqual({ '99': 1, '99,9': 1 });
        expect(auditColumn(['-5', '5']).validFormats).toEqual({ '9': 2 });
    });

    it('describes text with no case as capitals, and gives long text no format', () => {
        expect(auditColumn(['東京 1', 'x'.repeat(51)]).validFormats).toEqual({ 'XX 9': 1 });
    });

    it('reads a column of whole numbers as compact dates when every value is one', () => {
        const dateColumn = auditColumn(['20260101', '20260202', '19991231']);
        const dateTimeColumn = auditColumn(['20260101', '20260101123045']);

        expect([dateColumn.dataTypeId, dateColumn.dataSubtypeId, dateColumn.validLowestValues?.[0]?.[0], dateColumn.validHighestValues?.[0]?.[0]]).toEqual([
            'temporal',
            'date',
            '1999-12-31',
            '2026-02-02'
        ]);
        expect([dateColumn.validFormats, dateColumn.inferenceCounts, dateColumn.invalidValueCount]).toEqual([{ yyyyMMdd: 3 }, { 'temporal.date': 3 }, 0]);
        expect([Object.keys(dateColumn.validFrequentValues ?? {}).length, dateColumn.invalidFrequentValues]).toEqual([3, {}]); // Every value is a valid date, though each was first read as a number.
        expect([dateTimeColumn.dataSubtypeId, dateTimeColumn.validFormats]).toEqual(['dateTime', { yyyyMMdd: 1, yyyyMMddHHmmss: 1 }]);
    });

    it('keeps a column of whole numbers numeric when any value is not a compact date', () => {
        expect(auditColumn(['20260101', '20260202', '20261301']).dataTypeId).toBe('numeric'); // Month 13.
        expect(auditColumn(['20260101', '20260202', '12345678']).dataTypeId).toBe('numeric'); // Year outside 1900 to 2099.
        expect(auditColumn(['20260101', '20260202', '42']).dataTypeId).toBe('numeric');
        expect(auditColumn(['20260101', '20260202', '20260230']).dataTypeId).toBe('numeric'); // 30 February.
    });

    it('reads a compact date-time with a "T" as a date-time on its own', () => {
        const columnConfig = auditColumn(['20260101T123045', '20260102T000000Z']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId, columnConfig.validFormats]).toEqual(['temporal', 'dateTime', { yyyyMMddTHHmmss: 1, yyyyMMddTHHmmssZ: 1 }]);
    });

    it('counts formats past the limit together, so text cannot fill memory', () => {
        const values = Array.from({ length: 1005 }, (_value, index) => Array.from(index.toString(2).padStart(10, '0'), (bit) => (bit === '1' ? 'A' : 'a')).join(''));
        const formats = auditColumn(values).validFormats;

        expect(Object.keys(formats)).toHaveLength(1001);
        expect(formats['…']).toBe(5);
    });

    it('calls a boolean column unclear when its words come from different pairs', () => {
        expect(auditColumn(['true', 'no', 'true']).formatIssueIds).toEqual(['booleanPairMixed']);
        expect(auditColumn(['Yes', 'no', 'YES']).formatIssueIds).toEqual([]);
    });

    it('leaves the format of a text column unchecked', () => {
        expect(auditColumn(['alpha', 'beta']).formatIssueIds).toBeUndefined();
    });

    it('reads a column’s ambiguous numbers with the separator its other values prove', () => {
        const groupedColumn = auditColumn(['1,234', '2,345', '1,234.56', '2,345.67']);
        const decimalColumn = auditColumn(['1,234', '2,345', '12,5']);

        expect(groupedColumn.decimalSeparatorId).toBe('.');
        expect(groupedColumn.validFormats).toEqual({ '9,999': 2, '9,999.99': 2 });
        expect(groupedColumn.formatIssueIds).toEqual([]);
        expect(decimalColumn.decimalSeparatorId).toBe(',');
        expect(decimalColumn.validFormats).toEqual({ '9,999': 2, '99,9': 1 });
    });

    it('reads a column’s ambiguous dates in the order its other values prove', () => {
        const dayFirstColumn = auditColumn(['03/04/2024', '25/03/2024']);
        const monthFirstColumn = auditColumn(['03/04/2024', '03/25/2024']);

        expect(dayFirstColumn.dateOrderId).toBe('dayFirst');
        expect(dayFirstColumn.validFormats).toEqual({ 'dd/MM/yyyy': 2 });
        expect(monthFirstColumn.dateOrderId).toBe('monthFirst');
        expect(monthFirstColumn.validFormats).toEqual({ 'MM/dd/yyyy': 2 });
    });

    it('falls back to the browser’s locale, and says so, when nothing in a column settles how to read it', () => {
        vi.stubGlobal('navigator', { language: 'en-GB' });
        const dateColumn = auditColumn(['03/04/2024', '05/06/2024']);
        const numberColumn = auditColumn(['1,234', '2,345']);
        vi.stubGlobal('navigator', { language: 'de-DE' });
        const germanNumberColumn = auditColumn(['1,234', '2,345']);
        vi.unstubAllGlobals();

        expect([dateColumn.dateOrderId, dateColumn.formatIssueIds]).toEqual(['dayFirst', ['dateOrderUnproven']]);
        expect([numberColumn.decimalSeparatorId, numberColumn.dataSubtypeId, numberColumn.formatIssueIds]).toEqual(['.', 'integer', ['decimalSeparatorUnproven']]);
        expect([germanNumberColumn.decimalSeparatorId, germanNumberColumn.dataSubtypeId]).toEqual([',', 'decimal']);
    });

    it('goes with the majority, and says so, when a column proves both', () => {
        const columnConfig = auditColumn(['25/03/2024', '26/03/2024', '03/25/2024']);

        expect([columnConfig.dateOrderId, columnConfig.formatIssueIds]).toEqual(['dayFirst', ['dateOrderMixed']]);
    });

    it('audits the first record as data when there is no header', () => {
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords([constructRecord('1'), constructRecord('2')]);

        const columnConfigs = columnAuditor.completeAudit().columnConfigs;

        expect(columnConfigs[0]?.label).toEqual({ en: 'Column 1' });
        expect(countMissingValues(assertColumn(columnConfigs[0]))).toBe(0);
        expect(columnConfigs[0]?.dataTypeId).toBe('numeric');
    });

    it('finds a header the preview missed, checking the first record against every record after it', () => {
        const columnAuditor = constructColumnAuditor(undefined);
        columnAuditor.auditRecords([constructRecord('Country', '1960'), constructRecord('Aruba', '11.49')]);
        columnAuditor.auditRecords([constructRecord('Africa', '3.54')]);

        const { columnConfigs, hasHeaders } = columnAuditor.completeAudit();

        expect(hasHeaders).toBe(true);
        expect(columnConfigs.map((columnConfig) => columnConfig.label.en)).toEqual(['Country', '1960', '1960 unit']);
        expect(columnConfigs[1]?.validValueCount).toBe(2);
    });

    it('counts the held back first record as data when the check finds no header', () => {
        const columnAuditor = constructColumnAuditor(undefined);
        columnAuditor.auditRecords([constructRecord('1'), constructRecord('2')]);

        const { columnConfigs, hasHeaders } = columnAuditor.completeAudit();

        expect(hasHeaders).toBe(false);
        expect(columnConfigs[0]?.validValueCount).toBe(2);
    });

    it('does not check again when told there is no header', () => {
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords([constructRecord('id'), constructRecord('1'), constructRecord('2')]);

        expect(columnAuditor.completeAudit().hasHeaders).toBe(false);
    });
});

describe('inferDataTypes', () => {
    it('counts the first record as data when told there is no header', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([constructRecord('id'), constructRecord('1'), constructRecord('2'), constructRecord('3')], false);
        const columnConfig = assertColumn(columnConfigs[0]);

        expect(hasHeaders).toBe(false);
        expect([columnConfig.validValueCount, columnConfig.invalidValueCount, countMissingValues(columnConfig)]).toEqual([3, 1, 0]);
    });

    it('leaves the first record out when told it is a header, and labels from it', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([constructRecord('1'), constructRecord('2'), constructRecord('3')], true);
        const columnConfig = assertColumn(columnConfigs[0]);

        expect(hasHeaders).toBe(true);
        expect([columnConfig.label, columnConfig.validValueCount]).toEqual([{ en: '1' }, 2]);
    });

    it('finds a header, types columns from the records after it, and leaves the header out of their counts', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([constructRecord('id', 'city'), constructRecord('1', 'Oslo'), constructRecord('2', 'Rome')]);

        expect(hasHeaders).toBe(true);
        expect(columnConfigs.map((columnConfig) => columnConfig.label)).toEqual([{ en: 'id' }, { en: 'city' }, { en: 'id unit' }]);
        expect(columnConfigs[0]?.dataTypeId).toBe('numeric');
        expect(columnConfigs[0]?.inferenceCounts).toEqual({ 'numeric.integer': 2 });
    });

    it('adds no unit column to numbers with no unit when the records are the whole item', () => {
        const records = [constructRecord('id', 'price'), constructRecord('1', '$5'), constructRecord('2', '€6')];

        const { columnConfigs } = inferDataTypes(records, true, undefined, true);

        expect(columnConfigs.map((columnConfig) => columnConfig.label.en)).toEqual(['id', 'price', 'price unit']); // Only 'price' is in more than one unit.
    });

    it('finds a header when only one mostly text column mismatches its data', () => {
        const { hasHeaders } = inferDataTypes([constructRecord('name', 'city', 'country', 'age'), constructRecord('Ann', 'Oslo', 'Norway', '34')]);

        expect(hasHeaders).toBe(true);
    });

    it('counts a text first record as data when no column mismatches it', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([constructRecord('name', 'city'), constructRecord('Ann', 'Oslo')]);

        expect(hasHeaders).toBe(false);
        expect(columnConfigs[0]?.inferenceCounts).toEqual({ 'string.plain': 2 });
    });

    it('counts the first record as data when it is not a header', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([constructRecord('1', '2'), constructRecord('1', '2')]);

        expect(hasHeaders).toBe(false);
        expect(columnConfigs[0]?.inferenceCounts).toEqual({ 'numeric.integer': 2 });
    });

    it('reads a single record, and no records, without a header', () => {
        expect(inferDataTypes([constructRecord('a')]).hasHeaders).toBe(false);
        expect(inferDataTypes([])).toEqual({ columnConfigs: [], hasHeaders: false });
    });

    it('finds a header of years above decimals, where the text columns cannot tell', () => {
        const { columnConfigs, hasHeaders } = inferDataTypes([
            constructRecord('Country Name', 'Country Code', '1960', '1961'),
            constructRecord('Aruba', 'ABW', '11.49', '11.84'),
            constructRecord('Africa', 'AFE', '3.54', '3.70')
        ]);

        expect(hasHeaders).toBe(true);
        expect(columnConfigs.slice(0, 4).map((columnConfig) => columnConfig.label.en)).toEqual(['Country Name', 'Country Code', '1960', '1961']);
    });

    it('lets a year above whole numbers stay out of the vote, so it cannot outvote a header', () => {
        expect(inferDataTypes([constructRecord('id', '1960'), constructRecord('1', '100'), constructRecord('2', '200')]).hasHeaders).toBe(true);
    });

    it('goes with the majority of the columns that can tell', () => {
        expect(inferDataTypes([constructRecord('1', '2', 'x'), constructRecord('3', '4', '5'), constructRecord('6', '7', '8')]).hasHeaders).toBe(false);
        expect(inferDataTypes([constructRecord('a', 'b', '1'), constructRecord('3', '4', '5'), constructRecord('6', '7', '8')]).hasHeaders).toBe(true);
    });

    it('finds no header on a tie', () => {
        expect(inferDataTypes([constructRecord('1', 'x'), constructRecord('2', '3'), constructRecord('4', '5')]).hasHeaders).toBe(false);
    });
});

describe('column profile', () => {
    it('measures a numeric column, leaving out values that do not fit', () => {
        const columnConfig = auditColumn(['1,234.5', '-12.25', '0.5', '7', 'abc', '']);

        expect([columnConfig.validLowestValues?.[0]?.[0], columnConfig.validHighestValues?.[0]?.[0]]).toEqual(['-12.25', '1234.5']);
        expect([columnConfig.validMinDecimals, columnConfig.validMaxDecimals]).toEqual([0, 2]);
        expect([columnConfig.validMinWholeDigits, columnConfig.validMaxWholeDigits]).toEqual([1, 4]);
        expect([columnConfig.validValueCount, columnConfig.invalidValueCount, countMissingValues(columnConfig)]).toEqual([4, 1, 1]);
        expect(columnConfig.invalidValues).toEqual({ abc: 'string.plain' });
    });

    it('measures size and uniqueness from the valid values only', () => {
        const columnConfig = auditColumn(['7', '12', '345', '8', '9', '10', '11', 'not a number', 'not a number']);

        expect([columnConfig.validMinSize, columnConfig.validMaxSize]).toEqual([1, 3]);
        expect(columnConfig.validIsUnique).toBe(true); // The repeated value is invalid.
        expect(auditColumn(['7', '7', '345', '8', 'x']).validIsUnique).toBe(false);
    });

    it('measures an ambiguous number the way its column settles it', () => {
        const columnConfig = auditColumn(['1,234', '1,5', '2,25']);

        expect(columnConfig.decimalSeparatorId).toBe(',');
        expect([columnConfig.validLowestValues?.[0]?.[0], columnConfig.validHighestValues?.[0]?.[0]]).toEqual(['1.234', '2.25']);
        expect(columnConfig.validMaxDecimals).toBe(3);
    });

    it('types a column as decimal when a value with no decimal mark has a fraction', () => {
        const columnConfig = auditColumn(['123,456e-1', '1,234,567']);

        expect(columnConfig.decimalSeparatorId).toBe('.');
        expect(columnConfig.dataSubtypeId).toBe('decimal');
        expect([columnConfig.validLowestValues?.[0]?.[0], columnConfig.validHighestValues?.[0]?.[0]]).toEqual(['12345.6', '1234567']);
    });

    it('makes a column of numbers with leading zeros text', () => {
        const columnConfig = auditColumn(['007', '008', '123']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId, columnConfig.invalidValueCount]).toEqual(['string', 'plain', 0]);
    });

    it('keeps a column numeric when its zeros are not leading zeros', () => {
        expect(auditColumn(['0', '0.5', '000.50', '10']).dataTypeId).toBe('numeric');
    });

    it('calls a mostly plain numeric column with scientific values unclear', () => {
        expect(auditColumn(['12', '13', '14', '12E4']).formatIssueIds).toEqual(['scientificNotationMixed']);
    });

    it('does not call a wholly scientific column unclear', () => {
        expect(auditColumn(['1e5', '2e5']).formatIssueIds).toEqual([]);
    });

    it('counts a word such as NULL as null in a text column, but keeps one such as NA', () => {
        const columnConfig = auditColumn(['NA', 'ZA', 'NULL', 'null']);

        expect([columnConfig.dataTypeId, columnConfig.validValueCount, columnConfig.nullValueCount, columnConfig.nullWordValueCount]).toEqual(['string', 2, 2, 1]);
    });

    it('keeps null words as values in a text column', () => {
        const columnConfig = auditColumn(['NA', 'ZA', 'GB', 'NA']);

        expect(columnConfig.nullWordValueCount).toBe(2);
        expect([columnConfig.dataTypeId, columnConfig.validValueCount, countMissingValues(columnConfig), columnConfig.validDistinctValueCount]).toEqual(['string', 4, 0, 3]);
        expect(columnConfig.validFrequentValues).toEqual({ GB: 1, NA: 2, ZA: 1 });
    });

    it('treats a dash as a missing number', () => {
        const columnConfig = auditColumn(['1', '-', '2', '–', '3']);

        expect([columnConfig.dataTypeId, columnConfig.invalidValueCount, columnConfig.nullValueCount]).toEqual(['numeric', 0, 2]);
    });

    it('calls a column unclear when its ambiguous numbers outnumber the values that settle them', () => {
        expect(auditColumn([...Array.from({ length: 5 }, () => '1.234'), '12,5']).formatIssueIds).toEqual(['decimalSeparatorWeaklyProven']);
    });

    it('calls a column of several currencies unclear, but not one of a single currency', () => {
        expect(auditColumn(['$5', '€6', '£7']).formatIssueIds).toEqual(['currencyMixed']);
        expect(auditColumn(['$5', '$6', '$7']).formatIssueIds).toEqual([]);
    });

    it('adds a unit column after the item’s columns for numbers with currencies and percentages', () => {
        const columnAuditor = constructColumnAuditor(true);
        columnAuditor.auditRecords([
            constructRecord('Amount', 'Note'),
            constructRecord('$5', 'a'),
            constructRecord('€6', 'b'),
            constructRecord('$7', 'c'),
            constructRecord('8', 'd')
        ]);

        const columnConfigs = columnAuditor.completeAudit().columnConfigs;
        const currencyColumnConfig = columnConfigs[2];

        expect(columnConfigs).toHaveLength(3);
        expect(currencyColumnConfig?.label).toEqual({ en: 'Amount unit' });
        expect([currencyColumnConfig?.dataTypeId, currencyColumnConfig?.derivedFromColumnIndex]).toEqual(['string', 0]);
        expect([currencyColumnConfig?.validDistinctValueCount, currencyColumnConfig?.validValueCount, currencyColumnConfig?.emptyValueCount]).toEqual([2, 3, 1]);
        expect(currencyColumnConfig?.validFrequentValues).toEqual({ $: 2, '€': 1 });
    });

    it('adds a unit column to every column of numbers, because a unit can appear past the part audited', () => {
        expect(auditUnits(['$5', '$6'])).toEqual(['Column 1', 'Column 1 unit']);
        expect(auditUnits(['50%', '12.5%'])).toEqual(['Column 1', 'Column 1 unit']);
        expect(auditUnits(['5', '6'])).toEqual(['Column 1', 'Column 1 unit']);
        expect(auditUnits(['a', 'b'])).toEqual(['Column 1']);
    });

    it('adds a unit column, once every value is audited, only to a column whose numbers are in more than one unit', () => {
        expect(auditWholeItem(['5', '6'])).toEqual({ labels: ['Column 1'], unitId: undefined }); // No unit at all.
        expect(auditWholeItem(['$5', '$6'])).toEqual({ labels: ['Column 1'], unitId: '$' }); // One unit, kept on the column.
        expect(auditWholeItem(['$5', '6', '7'])).toEqual({ labels: ['Column 1'], unitId: '$' }); // A value without the unit is taken to have it.
        expect(auditWholeItem(['5 USD', 'USD 6'])).toEqual({ labels: ['Column 1'], unitId: 'USD' });
        expect(auditWholeItem(['50%', '12.5%'])).toEqual({ labels: ['Column 1'], unitId: '%' });
        expect(auditWholeItem(['$5', '€6'])).toEqual({ labels: ['Column 1', 'Column 1 unit'], unitId: undefined }); // Each value's unit is needed.
        expect(auditWholeItem(['50%', '50', '25%'])).toEqual({ labels: ['Column 1', 'Column 1 unit'], unitId: undefined }); // '50%' is 0.5 and '50' is 50.
        expect(auditWholeItem(['50%', '$5', '25%'])).toEqual({ labels: ['Column 1', 'Column 1 unit'], unitId: undefined });
        expect(auditWholeItem(['a', 'b'])).toEqual({ labels: ['Column 1'], unitId: undefined });
    });

    it('keeps the figures for each decimal separator of a column whose values could be read either way', () => {
        const columnConfig = auditColumn(['1.234', '2.345', '3.456']);

        expect(columnConfig.numericReadings?.['.']).toMatchObject({ dataSubtypeId: 'decimal', validMaxDecimals: 3 });
        expect(columnConfig.numericReadings?.[',']).toMatchObject({ dataSubtypeId: 'integer', validMaxDecimals: 0 });
        expect([columnConfig.numericReadings?.['.']?.validLowestValues?.[0]?.[0], columnConfig.numericReadings?.[',']?.validLowestValues?.[0]?.[0]]).toEqual(['1.234', '1234']);
        expect(columnConfig.numericReadings?.[',']?.validValueBins?.[0]?.lowerValue).not.toBe(columnConfig.numericReadings?.['.']?.validValueBins?.[0]?.lowerValue); // The ranges follow the reading.
        expect(auditColumn(['1.5', '2.5']).numericReadings).toBeUndefined();
    });

    it('counts the values of each decimal separator by the number they stand for', () => {
        const columnConfig = auditColumn(['1.000', '1', '2']);

        expect(Object.keys(columnConfig.numericReadings?.['.']?.validFrequentValues ?? {})).toEqual(['1', '2']); // '1.000' and '1' are one number.
        expect(Object.keys(columnConfig.numericReadings?.[',']?.validFrequentValues ?? {})).toEqual(['1', '2', '1000']);
        expect([columnConfig.numericReadings?.['.']?.validIsUnique, columnConfig.numericReadings?.[',']?.validIsUnique]).toEqual([false, true]);
        expect([columnConfig.numericReadings?.['.']?.validDistinctValueCount, columnConfig.numericReadings?.[',']?.validDistinctValueCount]).toEqual([2, 3]);
    });

    it('keeps the figures for each date order of a column whose dates could be read either way', () => {
        vi.stubGlobal('navigator', { language: 'en-GB' });
        const columnConfig = auditColumn(['03/04/2024', '05/06/2024', '2024-01-02']);
        vi.unstubAllGlobals();

        expect(columnConfig.dateReadings?.dayFirst).toMatchObject({ validFormats: { 'dd/MM/yyyy': 2, 'yyyy-MM-dd': 1 } });
        expect(columnConfig.dateReadings?.monthFirst).toMatchObject({ validFormats: { 'MM/dd/yyyy': 2, 'yyyy-MM-dd': 1 } });
        expect(columnConfig.dateReadings?.dayFirst?.validHighestValues?.[0]?.[0]).toBe('2024-06-05');
        expect(columnConfig.dateReadings?.monthFirst?.validHighestValues?.[0]?.[0]).toBe('2024-05-06');
        expect(auditColumn(['2024-01-02', '25/03/2024']).dateReadings).toBeUndefined();
    });

    it('calls a column of percentages and plain numbers unclear', () => {
        expect(auditColumn(['50%', '0.5', '25%']).formatIssueIds).toEqual(['percentageMixed']);
    });

    it('measures percentages as the fractions they are stored as', () => {
        const columnConfig = auditColumn(['50%', '12.5%']);

        expect([columnConfig.validLowestValues?.[0]?.[0], columnConfig.validHighestValues?.[0]?.[0], columnConfig.dataSubtypeId]).toEqual(['0.125', '0.5', 'decimal']);
    });

    it('counts the decimal places scientific notation gives a value', () => {
        expect(auditColumn(['1e-5', '2.5e-3']).validMaxDecimals).toBe(5);
    });

    it('records space and Indian grouping in a column’s formats', () => {
        expect(auditColumn(['1 234 567', '2 345']).validFormats).toEqual({ '9 999 999': 1, '9 999': 1 });
        expect(auditColumn(['12,34,567', '1,23,456']).validFormats).toEqual({ '99,99,999': 1, '9,99,999': 1 });
    });

    it('keeps counting distinct values past a long one', () => {
        const longValue = 'x'.repeat(101);
        const columnConfig = auditColumn(['red', 'red', 'blue', longValue, longValue]);

        expect([columnConfig.validDistinctValueCount, columnConfig.validIsUnique]).toEqual([3, false]);
        expect(columnConfig.validFrequentValues).toEqual({ blue: 1, red: 2 }); // The long value is counted by a hash, so it is left out.
    });

    it('measures an ambiguous date the way its column settles it', () => {
        const columnConfig = auditColumn(['03/04/2024', '25/03/2024']);

        expect(columnConfig.dateOrderId).toBe('dayFirst');
        expect([columnConfig.validLowestValues?.[0]?.[0], columnConfig.validHighestValues?.[0]?.[0]]).toEqual(['2024-03-25', '2024-04-03']);
    });

    it('measures text length', () => {
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords([[' ab '], constructRecord('abcd'), constructRecord('abcd')]);

        const columnConfig = assertColumn(columnAuditor.completeAudit().columnConfigs[0]);

        expect([columnConfig.validMinSize, columnConfig.validMaxSize]).toEqual([2, 4]);
        expect([columnConfig.validDistinctValueCount, columnConfig.validIsUnique]).toEqual([2, false]);
        expect(columnConfig.validFrequentValues).toEqual({ ab: 1, abcd: 2 });
    });

    it('lists the valid and invalid values apart, each with how often it is seen', () => {
        const columnConfig = auditColumn(['1', '1', '2', '3', '4', '5', '6', 'x', 'x', 'y']);

        expect(columnConfig.dataTypeId).toBe('numeric');
        expect([columnConfig.validFrequentValues, columnConfig.invalidFrequentValues]).toEqual([
            { '1': 2, '2': 1, '3': 1, '4': 1, '5': 1, '6': 1 },
            { x: 2, y: 1 }
        ]);
        expect([columnConfig.validDistinctValueCount, columnConfig.invalidDistinctValueCount, columnConfig.validSingleValueCount]).toEqual([6, 2, 5]);
    });

    it('lists the ten most frequent values, then the ten least frequent of the rest, taking equal counts in sort order', () => {
        const repeated = Array.from({ length: 12 }, (_, index) => Array.from({ length: 13 - index }, () => `r${String(index).padStart(2, '0')}`)).flat(); // r00 ×13 … r11 ×2
        const singles = Array.from({ length: 15 }, (_, index) => `s${String(14 - index).padStart(2, '0')}`); // s14 … s00, once each
        const columnConfig = auditColumn([...repeated, ...singles]);

        expect(columnConfig.validFrequentValues).toEqual(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`r0${String(index)}`, 13 - index])));
        expect(columnConfig.validLeastFrequentValues).toEqual(Object.fromEntries(Array.from({ length: 10 }, (_, index) => [`s0${String(index)}`, 1])));
        expect([columnConfig.validDistinctValueCount, columnConfig.validSingleValueCount]).toEqual([27, 15]);
    });

    it('counts a number by its value, however it is written', () => {
        const columnConfig = auditColumn(['1', '1.0', '2.50', '2.5', '3']);

        expect(columnConfig.validFrequentValues).toEqual({ '1': 2, '2.5': 2, '3': 1 });
        expect([columnConfig.validDistinctValueCount, columnConfig.validSingleValueCount, columnConfig.validIsUnique]).toEqual([3, 1, false]);
    });

    it('lists the lowest and highest values, and how many fall in each range, for numbers', () => {
        const columnConfig = auditColumn(Array.from({ length: 100 }, (_, index) => String(index + 1)));

        expect(columnConfig.validLowestValues?.slice(0, 2)).toEqual([
            ['1', 1],
            ['2', 1]
        ]);
        expect(columnConfig.validHighestValues?.[0]).toEqual(['100', 1]);
        expect(columnConfig.validLowestValues).toHaveLength(20);
        expect(columnConfig.validValueBins?.reduce((total, bin) => total + bin.count, 0)).toBe(100);
        expect(columnConfig.validValueBins?.length).toBeLessThanOrEqual(20);
    });

    it('lists the ranges of dates as dates', () => {
        const columnConfig = auditColumn(['2026-01-01', '2026-06-15', '2026-12-31']);

        expect(columnConfig.validLowestValues?.[0]).toEqual(['2026-01-01', 1]);
        expect(columnConfig.validValueBins?.[0]?.lowerValue).toMatch(/^\d{4}-\d{2}-\d{2}$/u);
        expect(columnConfig.validValueBins?.reduce((total, bin) => total + bin.count, 0)).toBe(3);
    });

    it('counts the values far beyond the rest apart from the ranges', () => {
        const columnConfig = auditColumn([...Array.from({ length: 200 }, (_, index) => String(index + 1)), '1000000000']);

        expect(columnConfig.validValueBins?.map(({ lowerValue }) => lowerValue)).toEqual(['0', '50', '100', '150']);
        expect(columnConfig.validValueBinOutliers).toEqual({ aboveCount: 2, belowCount: 0, isEstimated: false });
    });

    it('keeps exact lowest and highest values past the limit, with no bins for text', () => {
        const values = Array.from({ length: 5000 }, (_, index) => `value ${String(index).padStart(4, '0')}`);
        const columnConfig = auditColumn([...values, 'value 0000', 'value 4999', 'value 4999']);

        expect([columnConfig.validCountsAreEstimated, columnConfig.validFrequentValues, columnConfig.validIsUnique]).toEqual([true, { 'value 0000': 2 }, false]); // The last value came once the column kept no more.
        expect(Math.abs((columnConfig.validDistinctValueCount ?? 0) - 5000)).toBeLessThan(250);
        expect(columnConfig.validLowestValues?.[0]).toEqual(['value 0000', 2]);
        expect(columnConfig.validHighestValues?.[0]).toEqual(['value 4999', 3]);
        expect(columnConfig.validValueBins).toBeUndefined();
    });

    it('estimates the distinct values past those it keeps, and keeps what it can still prove', () => {
        const values = Array.from({ length: 5001 }, (_, index) => `value ${String(index)}`);

        const uniqueColumn = auditColumn(values);
        const repeatedColumn = auditColumn([...values, 'value 0']);

        expect([
            uniqueColumn.validCountsAreEstimated,
            uniqueColumn.validIsUnique,
            uniqueColumn.validFrequentValues,
            uniqueColumn.validLeastFrequentValues,
            uniqueColumn.validSingleValueCount
        ]).toEqual([true, undefined, {}, {}, undefined]);
        expect(Math.abs((uniqueColumn.validDistinctValueCount ?? 0) - 5001)).toBeLessThan(250);
        expect(repeatedColumn.validIsUnique).toBe(false);
    });

    it('counts exactly a column of up to 4,000 distinct values', () => {
        const names = Array.from({ length: 1500 }, (_, index) => `Indicator ${String(index).padStart(4, '0')}`);
        const repeatedColumn = auditColumn([...names, ...names, ...names]);
        const uniqueColumn = auditColumn(Array.from({ length: 4000 }, (_, index) => String(index)));

        expect([repeatedColumn.validCountsAreEstimated, repeatedColumn.validDistinctValueCount, repeatedColumn.validSingleValueCount]).toEqual([undefined, 1500, 0]);
        expect(repeatedColumn.validFrequentValues?.['Indicator 0000']).toBe(3);
        expect([uniqueColumn.validCountsAreEstimated, uniqueColumn.validDistinctValueCount, uniqueColumn.validIsUnique]).toEqual([undefined, 4000, true]);
        expect(auditColumn(Array.from({ length: 4001 }, (_, index) => String(index))).validCountsAreEstimated).toBe(true);
    });

    it('lists the most frequent values of a column past the limit that repeats its values', () => {
        const names = Array.from({ length: 1500 }, (_, index) => `Indicator ${String(index).padStart(4, '0')}`);
        const columnConfig = auditColumn([...names, ...names, ...names, 'Indicator 1234']);

        expect(Math.abs((columnConfig.validDistinctValueCount ?? 0) - 1500)).toBeLessThan(75);
        expect(columnConfig.validFrequentValues?.['Indicator 1234']).toBe(4);
        expect(Object.keys(columnConfig.validFrequentValues ?? {})).toHaveLength(10);
    });

    it('lists a value that stands out in a column whose values are otherwise all different', () => {
        const values = Array.from({ length: 40_000 }, (_, index) => (index % 10 === 0 ? '0' : String(index * 1.5)));
        const columnConfig = auditColumn(values);

        expect(columnConfig.validFrequentValues).toEqual({ '0': 4000 });
        expect(Math.abs((columnConfig.validDistinctValueCount ?? 0) - 36_001)).toBeLessThan(1800);
    });

    it('lists no frequent value for a column past the limit whose values are all different', () => {
        const columnConfig = auditColumn(Array.from({ length: 30_000 }, (_, index) => `value ${String(index)}`));

        expect([columnConfig.validFrequentValues, columnConfig.validIsUnique]).toEqual([{}, undefined]);
        expect(Math.abs((columnConfig.validDistinctValueCount ?? 0) - 30_000)).toBeLessThan(1500);
    });

    it('estimates only the distinct values that fit the type of a column past the limit', () => {
        const numbers = Array.from({ length: 3000 }, (_, index) => String(index));
        const words = Array.from({ length: 400 }, (_, index) => `word ${String(index)}`);
        const columnConfig = auditColumn([...numbers, ...words]);

        expect(columnConfig.dataTypeId).toBe('numeric');
        expect(Math.abs((columnConfig.validDistinctValueCount ?? 0) - 3000)).toBeLessThan(150);
    });

    it.each([
        ['few distinct values for its records', Array.from({ length: 200 }, (_, index) => ['open', 'shipped', 'delivered', 'returned'][index % 4] ?? ''), true],
        ['identifiers all written to one shape', Array.from({ length: 200 }, (_, index) => `ORD-${String(index).padStart(5, '0')}`), false],
        ['country codes', Array.from({ length: 60 }, (_, index) => ['GB', 'US', 'DE', 'FR', 'ES', 'IT'][index % 6] ?? ''), true],
        ['free text', Array.from({ length: 200 }, (_, index) => `Left with neighbour number ${String(index)} on the corner`), false],
        [
            'names',
            Array.from(
                { length: 200 },
                (_, index) => `${'Abcdefghij'.slice(0, 3 + (index % 7))} ${'Klmnopqrst'.slice(0, 4 + (index % 5))}${String.fromCodePoint(97 + (index % 26))}`
            ),
            false
        ],
        ['too few values to tell', ['open', 'shipped', 'open', 'shipped'], undefined],
        ['numbers', Array.from({ length: 200 }, (_, index) => String(index % 4)), false]
    ])('marks a column of %s as categories, not categories, or leaves it unmarked', (_, values, isCategorical) => {
        expect(auditColumn(values).isCategorical).toBe(isCategorical);
    });

    it('takes more distinct values as categories in a column named as categories are', () => {
        const values = Array.from({ length: 200 }, (_, index) => `${'Group Abcdefghijklmnop'.slice(0, 7 + (index % 15))} ${['east', 'west'][index % 2] ?? ''}`);
        const audit = (label: string): boolean | undefined => {
            const columnAuditor = constructColumnAuditor(true);
            columnAuditor.auditRecords([[label], ...values.map((value) => [value])]);
            return columnAuditor.completeAudit().columnConfigs[0]?.isCategorical;
        };

        expect([audit('Notes'), audit('Customer type')]).toEqual([false, true]);
    });

    it('gives each reading of numbers the values it reads its way with those that read one way only', () => {
        const columnConfig = auditColumn(['7.5', '1.234', '5', '2,500', '7.5', '0.25']);
        const pointReading = columnConfig.numericReadings?.['.'];
        const commaReading = columnConfig.numericReadings?.[','];

        expect(pointReading?.validLowestValues).toEqual([
            ['0.25', 1],
            ['1.234', 1],
            ['5', 1],
            ['7.5', 2],
            ['2500', 1]
        ]);
        expect(commaReading?.validLowestValues).toEqual([
            ['0.25', 1],
            ['2.5', 1],
            ['5', 1],
            ['7.5', 2],
            ['1234', 1]
        ]);
        expect([pointReading?.validMaxDecimals, commaReading?.validMaxDecimals]).toEqual([3, 3]);
        expect([pointReading?.validMaxWholeDigits, commaReading?.validMaxWholeDigits]).toEqual([4, 4]);
        expect(pointReading?.validValueBins?.reduce((total, { count }) => total + count, 0)).toBe(6);
        expect(commaReading?.validValueBins?.reduce((total, { count }) => total + count, 0)).toBe(6);
    });

    it('gives each order of dates the values it reads its way with those that read one way only', () => {
        const columnConfig = auditColumn(['2024-03-01', '01/02/2024', '13/02/2024', '2024-03-01']);

        expect(columnConfig.dateReadings?.monthFirst?.validLowestValues).toEqual([
            ['2024-01-02', 1],
            ['2024-02-13', 1],
            ['2024-03-01', 2]
        ]);
        expect(columnConfig.dateReadings?.dayFirst?.validLowestValues).toEqual([
            ['2024-02-01', 1],
            ['2024-02-13', 1],
            ['2024-03-01', 2]
        ]);
    });

    it('knows a value repeats past its first thousand values, away from the lowest and highest', () => {
        const values = Array.from({ length: 2000 }, (_, index) => `value ${String(index).padStart(4, '0')}`);

        expect(auditColumn(values).validIsUnique).toBe(true);
        expect(auditColumn([...values, 'value 1200']).validIsUnique).toBe(false);
    });

    it('knows a value repeats when it follows itself, past the values the column keeps', () => {
        const values = Array.from({ length: 6000 }, (_, index) => `value ${String(index).padStart(4, '0')}`);
        const columnConfig = auditColumn([...values.slice(0, 5001), 'value 5000', 'value 5000', ...values.slice(5001)]);

        expect(auditColumn(values).validIsUnique).toBeUndefined();
        expect([columnConfig.validIsUnique, columnConfig.validValueCount]).toEqual([false, 6002]);
        expect(columnConfig.validHighestValues?.[0]).toEqual(['value 5999', 1]);
    });

    it('counts a number seen again past the limit as it did the first time', () => {
        const values = Array.from({ length: 3000 }, (_, index) => String(index));
        const columnConfig = auditColumn([...values, ...values, ...values]);

        expect([columnConfig.dataTypeId, columnConfig.validValueCount, columnConfig.validIsUnique]).toEqual(['numeric', 9000, false]);
        expect(columnConfig.validLowestValues?.[0]).toEqual(['0', 3]);
        expect(columnConfig.validHighestValues?.[0]).toEqual(['2999', 3]);
        expect(columnConfig.validValueBins?.reduce((total, { count }) => total + count, 0)).toBe(9000);
        expect(columnConfig.validFormats).toEqual({ '9': 30, '99': 270, '999': 2700, '9999': 6000 });
    });

    it('fills the same items for a preview, leaving out the header', () => {
        const { columnConfigs } = inferDataTypes([constructRecord('id'), constructRecord('1'), constructRecord('2'), constructRecord('')]);
        const columnConfig = assertColumn(columnConfigs[0]);

        expect([countMissingValues(columnConfig), columnConfig.hasMissingValues, columnConfig.validHighestValues?.[0]?.[0]]).toEqual([1, true, '2']);
    });
});

describe('value counts', () => {
    it('tells empty values from blank ones', () => {
        const columnConfig = auditValues([null, '', ' ', '  ', null]); // ',,' and a missing value are empty. '""', '" "' and '  ' are blank.

        expect([columnConfig.emptyValueCount, columnConfig.blankValueCount]).toEqual([2, 3]);
        expect(countMissingValues(columnConfig)).toBe(5);
    });

    it('counts a record too short to reach the column as empty', () => {
        const columnAuditor = constructColumnAuditor(false);
        columnAuditor.auditRecords([constructRecord('a', 'b'), constructRecord('c')]);

        expect(assertColumn(columnAuditor.completeAudit().columnConfigs[1]).emptyValueCount).toBe(1);
    });

    it.each(['NULL', 'null', 'NA', 'na', 'N/A', 'n/a', '#N/A', 'None', String.raw`\N`])("counts '%s' as null, not as a value", (value) => {
        const columnConfig = auditValues([value]);

        expect([columnConfig.nullValueCount, columnConfig.emptyValueCount, columnConfig.blankValueCount]).toEqual([1, 0, 0]);
    });

    it('adds up to the records', () => {
        const { blankValueCount, emptyValueCount, invalidValueCount, nullValueCount, validValueCount } = auditColumn(['1', '2', '3', 'abc', '', null, 'NA']);

        expect([validValueCount, invalidValueCount, blankValueCount, emptyValueCount, nullValueCount]).toEqual([3, 1, 0, 2, 1]);
    });
});

// The values over and over, until there are 'count' of them.
function repeatValues(values: string[], count: number): string[] {
    return Array.from({ length: count }, (_, index) => values[index % values.length] ?? '');
}

describe('text subtypes', () => {
    it('reads a column of email addresses as email', () => {
        const { dataSubtypeId, dataTypeId, inferenceCounts, invalidValueCount } = auditColumn(['ada@example.com', 'grace@example.org', 'katherine@example.net']);

        expect([dataTypeId, dataSubtypeId, invalidValueCount]).toEqual(['string', 'email', 0]);
        expect(inferenceCounts).toEqual({ 'string.email': 3 });
    });

    it('takes a subtype when 95% of the values fit it, and counts the others as invalid', () => {
        const columnConfig = auditColumn([...repeatValues(['ada@example.com', 'grace@example.org'], 19), 'not an email']);

        expect([columnConfig.dataSubtypeId, columnConfig.invalidValueCount, columnConfig.validValueCount]).toEqual(['email', 1, 19]);
        expect(columnConfig.inferenceCounts).toEqual({ 'string.email': 19, 'string.plain': 1 });
        expect(columnConfig.invalidValues['not an email']).toBe('string.plain');
        expect([columnConfig.validMinSize, columnConfig.validMaxSize]).toEqual([15, 17]); // 'not an email' is shorter, but invalid.
    });

    it('stays plain text when fewer than 95% of the values fit', () => {
        const columnConfig = auditColumn([...repeatValues(['ada@example.com'], 18), 'Ada', 'Grace']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId, columnConfig.invalidValueCount]).toEqual(['string', 'plain', 0]);
    });

    it('stops checking a column once too many values have failed every subtype', () => {
        const columnConfig = auditColumn([...repeatValues(['Ada', 'Grace'], 200), ...repeatValues(['ada@example.com'], 4000)]);

        expect(columnConfig.dataSubtypeId).toBe('plain');
    });

    it('reads card numbers written as digits as payment cards, not numbers', () => {
        const columnConfig = auditColumn(['4111111111111111', '5555555555554444', '378282246310005']);

        expect([columnConfig.dataTypeId, columnConfig.dataSubtypeId]).toEqual(['string', 'paymentCard']);
        expect(columnConfig.decimalSeparatorId).toBeUndefined();
    });

    it('reads ISBNs written as digits as ISBNs', () => {
        expect(auditColumn(['9780306406157', '9781861972712', '0306406152']).dataSubtypeId).toBe('isbn');
    });

    it('keeps ordinary numbers as numbers', () => {
        expect(auditColumn(['12', '7', '1999']).dataTypeId).toBe('numeric');
    });

    it('reads capital codes as countries and small letter tags as languages', () => {
        expect(auditColumn(['GB', 'US', 'DE', 'FR']).dataSubtypeId).toBe('countryCode');
        expect(auditColumn(['en', 'de', 'fr', 'en-GB']).dataSubtypeId).toBe('languageCode');
        expect(auditColumn(['EUR', 'GBP', 'USD']).dataSubtypeId).toBe('currencyCode');
    });

    it('prefers the most specific subtype when the values fit several', () => {
        expect(auditColumn(['BTN', 'MKD', 'SLE']).dataSubtypeId).toBe('currencyCode');
    });
});

// Blank, empty and null values together, as the app shows them under missing values.
function countMissingValues(columnConfig: ColumnAuditConfig): number {
    return (columnConfig.blankValueCount ?? 0) + (columnConfig.emptyValueCount ?? 0) + (columnConfig.nullValueCount ?? 0);
}
