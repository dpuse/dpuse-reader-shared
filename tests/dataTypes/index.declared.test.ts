// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── DPUse Framework
import type { ColumnAuditConfig, DeclaredColumnConfig } from '@dpuse/dpuse-shared';

// ── Local Framework
import { constructColumnAuditor, inferDataTypes } from '@/dataTypes';

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// A table as an application exports it: every value quoted, a header record, and codes that read as numbers.
const RECORDS = [
    ['personId', 'birthDate', 'salary'],
    ['007', '1973-03-25', '52000'],
    ['008', 'unknown', '61000.50'],
    ['009', '1982-11-28', '']
];

const DECLARED_COLUMN_CONFIGS: DeclaredColumnConfig[] = [
    { dataSubtypeId: undefined, dataTypeId: 'numeric', label: 'Person', name: 'personId' },
    { dataSubtypeId: 'date', dataTypeId: 'temporal', label: undefined, name: 'birthDate' },
    { dataSubtypeId: undefined, dataTypeId: 'string', label: 'Salary', name: 'salary' }
];

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('declared columns', () => {
    describe('inferDataTypes', () => {
        it('takes each column’s type from the source, however its values read', () => {
            const [personColumn, birthDateColumn, salaryColumn] = inferDataTypes(RECORDS, true, DECLARED_COLUMN_CONFIGS).columnConfigs;

            expect(personColumn).toMatchObject({ dataSubtypeId: 'integer', dataTypeId: 'numeric', isTypeDeclared: true }); // Inferred, a leading zero makes it text.
            expect(birthDateColumn).toMatchObject({ dataSubtypeId: 'date', dataTypeId: 'temporal', isTypeDeclared: true });
            expect(salaryColumn).toMatchObject({ dataSubtypeId: 'plain', dataTypeId: 'string', isTypeDeclared: true, invalidValueCount: 0 });
        });

        it('counts the values that do not read as the declared type as invalid', () => {
            const birthDateColumn = inferDataTypes(RECORDS, true, DECLARED_COLUMN_CONFIGS).columnConfigs[1];

            expect(birthDateColumn).toMatchObject({ invalidValueCount: 1, validValueCount: 2 });
        });

        it('labels a column from the source, and from the header record when the source gives no label', () => {
            const labels = inferDataTypes(RECORDS, true, DECLARED_COLUMN_CONFIGS).columnConfigs.map((columnConfig) => columnConfig.label.en);

            expect(labels.slice(0, 3)).toEqual(['Person', 'birthDate', 'Salary']);
        });

        it('infers the type of a column the source leaves undeclared, and of a column past the declared ones', () => {
            const declaredColumnConfigs: DeclaredColumnConfig[] = [{ dataSubtypeId: undefined, dataTypeId: undefined, label: undefined, name: 'personId' }];

            const columnConfigs = inferDataTypes(RECORDS, true, declaredColumnConfigs).columnConfigs;

            expect(columnConfigs[0]).toMatchObject({ dataTypeId: 'string' });
            expect(columnConfigs[0]?.isTypeDeclared).toBeUndefined();
            expect(columnConfigs[2]).toMatchObject({ dataTypeId: 'numeric' });
            expect(columnConfigs[2]?.isTypeDeclared).toBeUndefined();
        });

        it('gives a column with no values the declared type', () => {
            const records = [['notes'], [null]];
            const declaredColumnConfigs: DeclaredColumnConfig[] = [{ dataSubtypeId: undefined, dataTypeId: 'boolean', label: undefined, name: 'notes' }];

            expect(inferDataTypes(records, true, declaredColumnConfigs).columnConfigs[0]).toMatchObject({ dataTypeId: 'boolean', isTypeDeclared: true });
        });
    });

    describe('constructColumnAuditor', () => {
        it('takes each column’s type and label from the source', () => {
            const columnAuditor = constructColumnAuditor(true, DECLARED_COLUMN_CONFIGS);
            columnAuditor.auditRecords(RECORDS);

            const columnConfigs = columnAuditor.completeAudit().columnConfigs;

            expect(columnConfigs.slice(0, 3).map((columnConfig) => pickDeclaredFields(columnConfig))).toEqual([
                { dataSubtypeId: 'integer', dataTypeId: 'numeric', isTypeDeclared: true, label: 'Person' },
                { dataSubtypeId: 'date', dataTypeId: 'temporal', isTypeDeclared: true, label: 'birthDate' },
                { dataSubtypeId: 'plain', dataTypeId: 'string', isTypeDeclared: true, label: 'Salary' }
            ]);
        });
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

function pickDeclaredFields(columnConfig: ColumnAuditConfig): Pick<ColumnAuditConfig, 'dataSubtypeId' | 'dataTypeId' | 'isTypeDeclared'> & { label: string | undefined } {
    return { dataSubtypeId: columnConfig.dataSubtypeId, dataTypeId: columnConfig.dataTypeId, isTypeDeclared: columnConfig.isTypeDeclared, label: columnConfig.label.en };
}
