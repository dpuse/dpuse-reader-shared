// ── External Dependencies & Registrations
import { describe, expect, it } from 'vitest';

// ── DPUse Framework
import { DATA_TYPE_CONFIGS } from '@dpuse/dpuse-shared';

// ── Local Framework
import { isTextFormatId, isTextFormatValue, TEXT_FORMAT_IDS, type TextFormatId } from '@/dataTypes/inference/textFormats';

// ── Tests ────────────────────────────────────────────────────────────────────────────────────────────────────────────

describe('TEXT_FORMAT_IDS', () => {
    // A subtype added to the shared list without a check here fails, so the app never offers one the engine cannot read.
    it('lists every text subtype except plain', () => {
        const stringSubtypeIds = DATA_TYPE_CONFIGS.find(({ id }) => id === 'string')?.subtypeIds.filter((id) => id !== 'plain') ?? [];
        expect(TEXT_FORMAT_IDS.toSorted((first, second) => first.localeCompare(second))).toEqual(stringSubtypeIds.toSorted((first, second) => first.localeCompare(second)));
    });
});

describe('isTextFormatId', () => {
    it('is true only for a text subtype other than plain', () => {
        expect(isTextFormatId('email')).toBe(true);
        expect(isTextFormatId('plain')).toBe(false);
        expect(isTextFormatId('integer')).toBe(false);
        expect(isTextFormatId(undefined)).toBe(false);
    });
});

describe('isTextFormatValue', () => {
    const cases: [TextFormatId, string[], string[]][] = [
        ['countryCode', ['GB', 'USA', 'XK', 'XKX'], ['gb', 'UK', 'ZZ', 'ZZZ', 'G']],
        ['currencyCode', ['EUR', 'GBP', 'USD'], ['eur', 'EU', 'ABC']],
        ['email', ['ada@example.com', 'first.last@mail.example.co.uk'], ['ada@example', 'ada example.com', '@example.com', 'ada@.com', 'ada@example..com']],
        ['hexColor', ['#fff', '#1A2B3C', '#1a2b3c80'], ['1A2B3C', '#12', '#12345', '#GGGGGG']],
        ['iban', ['GB82WEST12345698765432', 'GB82 WEST 1234 5698 7654 32', 'DE89370400440532013000'], ['GB82WEST12345698765433', 'GB82WEST123', '1234567890123456']],
        ['ipRange', ['192.168.0.0/24', '10.0.0.0/8', '2001:db8::/32'], ['192.168.0.0/33', '2001:db8::/129', '192.168.0.0/', '/24']],
        ['ipv4', ['192.168.0.1', '0.0.0.0', '255.255.255.255'], ['256.1.1.1', '1.2.3', '01.2.3.4', '1.2.3.4.5']],
        ['ipv6', ['2001:db8::1', '::1', 'fe80::1ff:fe23:4567:890a', '::ffff:192.0.2.1'], ['2001:db8:::1', '12345::', 'g::1', '1:2']],
        ['isbn', ['9780306406157', '978-0-306-40615-7', '0306406152', '080442957X'], ['9780306406158', '0306406153', '1234567890123']],
        ['json', ['{"a":1}', '[1,2]', '{}'], ['{a:1}', '"text"', '12', '{"a":1']],
        ['languageCode', ['en', 'es', 'en-GB', 'pt_BR'], ['EN', 'xx', 'en-ZZ', 'eng', 'en-gb']],
        ['macAddress', ['00:1A:2B:3C:4D:5E', '00-1a-2b-3c-4d-5e'], ['00:1A:2B:3C:4D', '00:1A-2B:3C:4D:5E', 'GG:1A:2B:3C:4D:5E']],
        ['paymentCard', ['4111111111111111', '4111 1111 1111 1111', '5555-5555-5555-4444', '378282246310005'], ['4111111111111112', '1111111111111117', '411111111111']],
        ['ulid', ['01ARZ3NDEKTSV4RRFFQ69G5FAV'], ['81ARZ3NDEKTSV4RRFFQ69G5FAV', '01ARZ3NDEKTSV4RRFFQ69G5FAI', '01ARZ3NDEKTSV4RRFFQ69G5FA']],
        [
            'url',
            ['https://dpuse.app', 'http://localhost:5173/data?x=1', 'ftp://files.example.com/a', 'www.example.com', 'WWW.EXAMPLE.COM/path'],
            ['dpuse.app', 'report.pdf', 'https://', 'www.example', 'mailto:ada@example.com']
        ],
        [
            'uuid',
            ['3f2b8c1e-9a7d-4e2b-8c1f-0a9b8c7d6e5f', '3F2B8C1E-9A7D-4E2B-8C1F-0A9B8C7D6E5F'],
            ['3f2b8c1e9a7d4e2b8c1f0a9b8c7d6e5f', '3f2b8c1e-9a7d-4e2b-8c1f-0a9b8c7d6e5', 'gf2b8c1e-9a7d-4e2b-8c1f-0a9b8c7d6e5f']
        ]
    ];

    it.each(cases)('reads %s', (textFormatId, matchingValues, otherValues) => {
        for (const value of matchingValues) expect(isTextFormatValue(value, textFormatId), value).toBe(true);
        for (const value of otherValues) expect(isTextFormatValue(value, textFormatId), value).toBe(false);
    });
});
