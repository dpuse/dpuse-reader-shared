// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── DPUse Framework
import type { ColumnReadingConfig, ParsedRecord } from '@dpuse/dpuse-shared';

// ── Local Framework
import { classifyRecordValues, convertValue, deriveValue } from '@/dataTypes/conversion';

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('classifyRecordValues', () => {
    it('says a currency column’s value is there only when the number has a currency', () => {
        const columnConfigs = [
            { dataTypeId: 'numeric', decimalSeparatorId: undefined } as ColumnReadingConfig,
            { dataTypeId: 'string', derivedFromColumnIndex: 0 } as ColumnReadingConfig
        ];
        const parsedRecords: ParsedRecord[] = [['USD 5'], ['5']];

        expect(classifyRecordValues(parsedRecords, columnConfigs)).toEqual([
            ['valid', 'valid'],
            ['valid', 'empty']
        ]);
    });

    it('gives the unit of a number written with one, and none for any other value', () => {
        const columnConfig = { dataTypeId: 'string', derivedFromColumnIndex: 0 } as ColumnReadingConfig;
        const values = ['USD 5', '5 €', '12%', ' 50 % ', '5', '-1,234.5', '1 234', ' 7 ', '1.5e3', '12 apples', '1.2.3', '', null];

        expect(values.map((value) => deriveValue([value], columnConfig))).toEqual(['USD', '€', '%', '%', null, null, null, null, null, null, null, null, null]);
    });

    it('reads a plain number as the same value as one written with decoration', () => {
        const columnConfig = { dataSubtypeId: 'decimal', dataTypeId: 'numeric', decimalSeparatorId: '.' } as ColumnReadingConfig;
        const values = ['5', '-5.25', '+0.5', '12.345', '1,234.5', '5.', '.5', '12a', `${'9'.repeat(400)}.5`, '1e3', ' 7 ', '007'];

        expect(values.map((value) => convertValue(value, columnConfig))).toEqual([5, -5.25, 0.5, 12.345, 1234.5, 5, 0.5, null, null, 1000, 7, 7]);
    });

    it('tells values that fit their column from those that do not', () => {
        expect(classifyRecordValues([buildRecord('12'), buildRecord('abc')], [buildColumn('numeric')])).toEqual([['valid'], ['invalid']]);
    });

    it('takes any value as fitting text', () => {
        expect(classifyRecordValues([buildRecord('abc')], [buildColumn('string')])).toEqual([['valid']]);
    });

    it('tells blank, empty and null values apart', () => {
        const records = [[''], buildRecord(''), buildRecord(' '.repeat(3)), buildRecord(null), buildRecord('NULL')];

        expect(classifyRecordValues(records, [buildColumn('numeric')])).toEqual([['blank'], ['empty'], ['blank'], ['empty'], ['null']]);
    });

    it('counts a value past the end of a short record as empty', () => {
        expect(classifyRecordValues([buildRecord('1')], [buildColumn('numeric'), buildColumn('numeric')])).toEqual([['valid', 'empty']]);
    });
});

describe('convertValue', () => {
    it('keeps whole numbers beyond ±2^53 exact, as bigints', () => {
        const column = { dataSubtypeId: 'bigint', dataTypeId: 'numeric' } as ColumnReadingConfig;

        expect(convertValue('9007199254740993', column)).toBe(9_007_199_254_740_993n);
        expect(convertValue('42', column)).toBe(42);
    });

    it('does not fit a value with a fraction into a column of whole numbers', () => {
        expect(convertValue('1.5', { dataSubtypeId: 'integer', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBeNull();
        expect(convertValue('2.5', { dataSubtypeId: 'bigint', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBeNull();
        expect(convertValue('1.5', { dataSubtypeId: 'decimal', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBe(1.5);
        expect(convertValue('3', { dataSubtypeId: 'integer', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBe(3);
    });

    it.each(['14.254177627300376', '-0.000000000000000001', '+0.1234567890123456789012345', '123456789012345678.9'])(
        'reads the long decimal %s as JavaScript reads it, rounded only as any number is',
        (value) => {
            expect(convertValue(value, { dataSubtypeId: 'decimal', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBe(Number(value));
            expect(convertValue(value, { dataSubtypeId: 'integer', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBeNull();
        }
    );

    it('reads a long decimal written with a comma, or with three digits after the point, in the column’s way', () => {
        const commaColumn = { dataSubtypeId: 'decimal', dataTypeId: 'numeric', decimalSeparatorId: ',' } as ColumnReadingConfig;

        expect(convertValue('14,254177627300376', commaColumn)).toBe(Number('14.254177627300376'));
        expect(convertValue('12345678901234567.123', { dataSubtypeId: 'decimal', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBe(Number('12345678901234567.123'));
    });

    it('keeps a whole number longer than 15 characters exact, as a bigint', () => {
        expect(convertValue('1234567890123456789', { dataSubtypeId: 'bigint', dataTypeId: 'numeric' } as ColumnReadingConfig)).toBe(1_234_567_890_123_456_789n);
    });

    it('reads compact dates and date-times in a date column, as UTC', () => {
        const column = { dataSubtypeId: 'dateTime', dataTypeId: 'temporal' } as ColumnReadingConfig;

        expect(convertValue('20260101', column)).toEqual(new Date('2026-01-01T00:00:00Z'));
        expect(convertValue('20260101123045', column)).toEqual(new Date('2026-01-01T12:30:45Z'));
        expect(convertValue('20260101T123045', column)).toEqual(new Date('2026-01-01T12:30:45Z'));
        expect(convertValue('20260101T123045Z', column)).toEqual(new Date('2026-01-01T12:30:45Z'));
        expect(convertValue('20260230', column)).toBeNull();
        expect(convertValue('20260101246000', column)).toBeNull();
    });
});

describe('classifyRecordValues for text subtypes', () => {
    it('marks text not written the subtype’s way as invalid, and keeps loading it as written', () => {
        const columnConfig = { dataSubtypeId: 'email', dataTypeId: 'string' } as ColumnReadingConfig;

        expect(classifyRecordValues([buildRecord('ada@example.com'), buildRecord('not an email'), buildRecord('')], [columnConfig])).toEqual([['valid'], ['invalid'], ['empty']]);
        expect(convertValue('not an email', columnConfig)).toBe('not an email');
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function buildColumn(dataTypeId: ColumnReadingConfig['dataTypeId']): ColumnReadingConfig {
    return { dataTypeId } as ColumnReadingConfig;
}

function buildRecord(...values: (string | null)[]): ParsedRecord {
    return values.map((value) => (value === '' ? null : value)); // Unquoted, so an empty value is read as null, as ',,' is.
}
