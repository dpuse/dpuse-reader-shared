// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── Local Framework
import { classifyValue, isVoidValue } from '@/dataTypes/inference/classification';
import { constructDefaultColumnAuditConfig, infer } from '@/dataTypes/inference';
import { valueCases, whitespaceCodePoints } from '~/tests/fixtures/inferenceCases.json';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

interface InferenceCase {
    expected: boolean | number | string;
    format?: string; // The pattern the value matched.
    formatId?: string; // How the value is written, where it differs from the pattern it matched, such as 'M/d/yyyy'.
    typeKey: string;
    value: string;
}

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

const FIRST_SURROGATE_CODE_POINT = 0xd8_00;
const LAST_SURROGATE_CODE_POINT = 0xdf_ff;
const LAST_CODE_POINT = 0x10_ff_ff;

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

// The cases are data, so that any other implementation of inference can be held to the same results.
describe('infer', () => {
    it.each(valueCases as InferenceCase[])("reads '$value' as $typeKey", ({ expected, format, typeKey, value }) => {
        const result = infer(value.trim(), constructDefaultColumnAuditConfig());
        const resultFormat = result.dataTypeId === 'temporal' ? result.format : undefined;

        expect(result.dataSubtypeId === undefined ? result.dataTypeId : `${result.dataTypeId}.${result.dataSubtypeId}`).toBe(typeKey);
        expect(resultFormat).toBe(format);
        expect(describeValue(result.inferredValue, resultFormat)).toBe(expected);
    });
});

// A void value is left out, because only a whole column counts it, and 'infer' is not asked about those.
describe('classifyValue', () => {
    const cases = (valueCases as InferenceCase[]).filter(({ value }) => !isVoidValue(value.trim()));

    it.each(cases)("agrees that '$value' is $typeKey", ({ format, formatId, typeKey, value }) => {
        const classification = classifyValue(value);

        expect(classification?.typeKey).toBe(typeKey);
        if (format != null) expect(classification?.formatId).toBe(formatId ?? format);
    });

    it.each(['', ' '.repeat(3), null, 'NULL', 'N/A'])("takes '%s' as void", (value) => {
        expect(classifyValue(value)).toBeUndefined();
    });

    // More digits than any number holds, so it would read as infinity.
    it.each([`${'9'.repeat(400)}.5`, `-${'9'.repeat(400)}.25`, `${'9'.repeat(400)}.125`, `${'9'.repeat(400)},5`, '1.5e400'])(
        'reads a decimal too large to be a number as text',
        (value) => {
            expect(classifyValue(value)?.typeKey).toBe('string.plain');
            expect(infer(value, constructDefaultColumnAuditConfig()).dataTypeId).toBe('string');
        }
    );
});

// A value is trimmed, and split where it holds a space, by what JavaScript takes as whitespace. Another language takes
// a different set: Rust also trims U+0085 and leaves U+FEFF. The fixture lists the set, so that every implementation
// uses the same one, and JavaScript is checked against the list here.
describe('whitespace', () => {
    it.each([
        ["'trim'", (character: string): boolean => character.trim() === ''],
        [String.raw`'\s'`, (character: string): boolean => /\s/.test(character)],
        [String.raw`'\s' with the 'u' flag`, (character: string): boolean => /\s/u.test(character)]
    ])('is the same set of characters for %s', (_, isWhitespace) => {
        expect(listCodePoints(isWhitespace)).toStrictEqual(whitespaceCodePoints);
    });
});

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// A date with a time zone is compared as an instant. Any other date is compared by its UTC parts, because it is taken as UTC.
// Every code point a check accepts. Half of a surrogate pair is left out, because it is not a character.
function listCodePoints(isAccepted: (character: string) => boolean): number[] {
    const codePoints: number[] = [];
    for (let codePoint = 0; codePoint <= LAST_CODE_POINT; codePoint++) {
        const isSurrogate = codePoint >= FIRST_SURROGATE_CODE_POINT && codePoint <= LAST_SURROGATE_CODE_POINT;
        if (!isSurrogate && isAccepted(String.fromCodePoint(codePoint))) codePoints.push(codePoint);
    }
    return codePoints;
}

function describeValue(value: unknown, format: string | undefined): unknown {
    if (value instanceof Date) return format != null && /z$/iu.test(format) ? value.toISOString() : describeUtcDate(value);
    return typeof value === 'bigint' ? `${String(value)}n` : value;
}

function pad(part: number, length = 2): string {
    return String(part).padStart(length, '0');
}

function describeUtcDate(date: Date): string {
    const dayText = `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
    return `${dayText} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}.${pad(date.getUTCMilliseconds(), 3)}`;
}
