// ── External Dependencies & Registrations
import { describe, expect, test } from 'vitest';

// ── DPUse Framework
import type { InferenceSummary, ParsedRecord } from '@dpuse/dpuse-shared';

// ── Local Framework
import { constructColumnAuditor } from '@/dataTypes';

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const RECORD_COUNT = 100_000;
const CHUNK_SIZE = 10_000; // As many records as a parser hands over at a time.

// The kinds of column real files hold, each as a shape of its own, because a change that speeds up one kind can slow
// another: repeated values are served from what the audit already knows, and values that are all different are not.
// The values follow fixed patterns, so every run audits the same records.
const SHAPES: { name: string; records: ParsedRecord[] }[] = [
    { name: 'mixed columns', records: constructRecords(constructMixedRecord) },
    { name: 'measurements, nearly all different', records: constructRecords(constructMeasurementRecord) },
    { name: 'repeated values', records: constructRecords(constructRepeatedRecord) },
    { name: 'identifiers and text', records: constructRecords(constructTextRecord) },
    { name: 'dates and times', records: constructRecords(constructTemporalRecord) },
    { name: 'money and written numbers', records: constructRecords(constructMoneyRecord) }
];

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('constructColumnAuditor', () => {
    test.for(SHAPES)(`audits ${String(RECORD_COUNT)} records of $name, a chunk at a time`, { timeout: 120_000 }, async ({ name, records }, { bench }) => {
        const columnCount = records[0]?.length ?? 0;
        expect(auditRecords(records).columnConfigs.length).toBeGreaterThanOrEqual(columnCount); // A unit column is added for each column of amounts.
        await bench(name, () => auditRecords(records)).run({ iterations: 5, time: 0, warmupIterations: 1, warmupTime: 0 });
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function auditRecords(records: ParsedRecord[]): InferenceSummary {
    const columnAuditor = constructColumnAuditor(true);
    for (let start = 0; start < records.length; start += CHUNK_SIZE) columnAuditor.auditRecords(records.slice(start, start + CHUNK_SIZE));
    return columnAuditor.completeAudit();
}

// A header, then the records.
function constructRecords(constructRecord: (index: number) => ParsedRecord): ParsedRecord[] {
    const records = Array.from({ length: RECORD_COUNT }, (_, index) => constructRecord(index));
    const header: ParsedRecord = (records[0] ?? []).map((_, columnIndex) => `column${String(columnIndex + 1)}`);
    return [header, ...records];
}

function pad(value: number, length = 2): string {
    return String(value).padStart(length, '0');
}

// A number from 0 to 1 that depends only on the record and column, so the values are spread but the same every run.
function spread(index: number, columnIndex: number): number {
    const value = Math.sin(index * 12.9898 + columnIndex * 78.233) * 43_758.5453;
    return value - Math.floor(value);
}

function constructMixedRecord(index: number): ParsedRecord {
    const day = pad((index % 28) + 1);
    const month = pad((index % 12) + 1);
    const hour = pad(index % 24);
    const minute = pad(index % 60);
    return [
        String(index + 1),
        `ORD-${pad(index, 7)}`,
        `Customer ${String(index % 5000)}`,
        `customer${String(index % 5000)}@example.com`,
        ['GB', 'US', 'DE', 'FR', 'NA'][index % 5] ?? null,
        ['London', 'New York', 'Berlin', 'Paris', 'Windhoek'][index % 5] ?? null,
        `2024-${month}-${day}`,
        `2024-${month}-${day}T${hour}:${minute}:00Z`,
        `${hour}:${minute}`,
        String(((index * 37) % 100_000) / 100),
        `$${((index * 13) % 9000).toLocaleString('en-US')}.${pad(index % 100)}`,
        `${String(index % 50)}%`,
        String(index % 250),
        index % 2 === 0 ? 'true' : 'false',
        ['open', 'shipped', 'delivered', 'returned'][index % 4] ?? null,
        `+44 20 7946 ${pad(index % 10_000, 4)}`,
        `https://example.com/orders/${String(index)}`,
        index % 3 === 0 ? `Left at the door, signed by resident number ${String(index % 100)}` : '',
        index % 10 === 0 ? null : `REF${String(index % 1000)}`,
        index % 7 === 0 ? 'NULL' : String((index % 5) + 1)
    ];
}

// As a file of statistics has them: long decimals that hardly repeat, some values missing, and a few with three
// decimal places, which could also be read as thousands.
function constructMeasurementRecord(index: number): ParsedRecord {
    return Array.from({ length: 20 }, (_, columnIndex) => {
        const value = spread(index, columnIndex);
        if (value < 0.3) return null;
        const size = 10 ** (columnIndex % 7);
        return (index + columnIndex) % 25 === 0 ? (value * 900 + 1).toFixed(3) : String(value * size);
    });
}

function constructRepeatedRecord(index: number): ParsedRecord {
    return [
        ['GB', 'US', 'DE', 'FR', 'NA'][index % 5] ?? null,
        ['London', 'New York', 'Berlin', 'Paris', 'Windhoek'][index % 5] ?? null,
        ['open', 'shipped', 'delivered', 'returned'][index % 4] ?? null,
        index % 2 === 0 ? 'true' : 'false',
        ['Yes', 'No'][index % 2] ?? null,
        String(index % 250),
        String((index % 40) * 2.5),
        `${String(index % 50)}%`,
        `2024-${pad((index % 12) + 1)}-${pad((index % 28) + 1)}`,
        `${pad((index % 28) + 1)}/${pad((index % 12) + 1)}/2024`,
        `Indicator number ${String(index % 1500)}`,
        `IND.${String(index % 1500)}.ZS`,
        `Department ${String(index % 30)}`,
        index % 7 === 0 ? 'NULL' : String((index % 5) + 1),
        index % 10 === 0 ? null : `REF${String(index % 900)}`
    ];
}

function constructTextRecord(index: number): ParsedRecord {
    return [
        String(index + 1),
        `ORD-${pad(index, 7)}`,
        `Customer ${String(index)}`,
        `customer${String(index)}@example.com`,
        `+44 20 7946 ${pad(index % 10_000, 4)}`,
        `https://example.com/orders/${String(index)}`,
        `Left at the door, signed by resident number ${String(index)}`,
        `${pad(index % 256, 1)}.${pad(index % 199, 1)}.${pad(index % 7, 1)}.1`,
        `${pad(index, 8)}-aaaa-4bbb-8ccc-${pad(index, 12)}`,
        `SKU ${String(index % 7919)} / ${String(index % 13)}`
    ];
}

function constructTemporalRecord(index: number): ParsedRecord {
    const day = pad((index % 28) + 1);
    const month = pad((index % 12) + 1);
    const year = String(1990 + (index % 35));
    const hour = pad(index % 24);
    const minute = pad(index % 60);
    const second = pad((index * 7) % 60);
    return [
        `${year}-${month}-${day}`,
        `${year}-${month}-${day}T${hour}:${minute}:${second}Z`,
        `${year}-${month}-${day} ${hour}:${minute}:${second}`,
        `${day}/${month}/${year}`,
        `${month}/${day}/${year} ${hour}:${minute}`,
        `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][index % 12] ?? 'Jan'} ${year}`,
        `${hour}:${minute}:${second}`,
        `${String((index % 12) + 1)}:${minute} ${index % 2 === 0 ? 'AM' : 'PM'}`,
        `${year}${month}${day}`
    ];
}

function constructMoneyRecord(index: number): ParsedRecord {
    const amount = ((index * 7919) % 10_000_000) / 100;
    return [
        `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2 })}`,
        `${amount.toLocaleString('de-DE', { minimumFractionDigits: 2 })} €`,
        `${amount.toFixed(2)} USD`,
        amount.toLocaleString('en-US'),
        `${((index % 2000) / 10).toFixed(1)}%`,
        index % 9 === 0 ? `(${amount.toFixed(2)})` : amount.toFixed(2),
        (amount * 1e6).toExponential(8),
        Math.floor(amount).toLocaleString('en-US').replaceAll(',', ' '),
        `${String(index % 999)},${pad(index % 1000, 3)}`
    ];
}
