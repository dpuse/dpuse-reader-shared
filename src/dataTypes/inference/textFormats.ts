// ── DPUse Framework
import { COUNTRY_CODE_PAIRS } from '@dpuse/dpuse-shared';
import type { DataSubtypeId, StringSubtypeId } from '@dpuse/dpuse-shared';

// ── Local Framework
import { CURRENCY_CODES } from '@/dataTypes/inference/currencyNames';
import { LANGUAGE_CODES } from '@/dataTypes/inference/languageCodes';

// ── Types ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type TextFormatId = Exclude<StringSubtypeId, 'plain'>;

// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// The order a column takes them in when its values fit more than one, most specific first. A currency code comes
// before a country code because 'BTN', 'MKD' and 'SLE' are both, and a column of them is more often money.
export const TEXT_FORMAT_IDS: TextFormatId[] = [
    'uuid',
    'ulid',
    'macAddress',
    'ipv4',
    'ipv6',
    'ipRange',
    'iban',
    'isbn',
    'paymentCard',
    'hexColor',
    'email',
    'url',
    'json',
    'currencyCode',
    'countryCode',
    'languageCode'
];

// Formats that can be written as digits alone, which are read as numbers before any text is checked.
export const DIGIT_TEXT_FORMAT_IDS = new Set<TextFormatId>(['isbn', 'paymentCard']);

const COUNTRY_ALPHA_2_CODES = new Set(COUNTRY_CODE_PAIRS.map(([alpha2Code]) => alpha2Code));
const COUNTRY_CODES = new Set(COUNTRY_CODE_PAIRS.flat());
const CURRENCY_CODE_SET = new Set(CURRENCY_CODES);

const MAX_EMAIL_LENGTH = 254; // The longest address mail servers accept.
const MAX_URL_LENGTH = 2048;
const MAX_IPV4_PREFIX_LENGTH = 32;
const MAX_IPV6_PREFIX_LENGTH = 128;

const HEX_COLOR_PATTERN = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/iu;
const IBAN_PATTERN = /^[A-Z]{2}\d{2}[\dA-Z]{11,30}$/u;
const IPV4_PART_PATTERN = /^(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/u; // 0 to 255, with no leading zero.
const IPV6_CHARACTERS_PATTERN = /^[\d.:a-f]+$/iu;
const ISBN_10_PATTERN = /^\d{9}[\dX]$/u;
const ISBN_13_PATTERN = /^97[89]\d{10}$/u;
const MAC_ADDRESS_PATTERN = /^[\da-f]{2}([:-])[\da-f]{2}\1[\da-f]{2}\1[\da-f]{2}\1[\da-f]{2}\1[\da-f]{2}$/iu; // The same separator throughout.
const PAYMENT_CARD_PATTERN = /^\d{13,19}$/u;
const ULID_PATTERN = /^[0-7][\dA-HJKMNP-TV-Z]{25}$/iu; // Crockford base 32, which leaves out I, L, O and U.
const SCHEME_URL_PATTERN = /^(?:https?|ftp):\/\/[^\s#/?]\S*$/iu; // A host, then anything without a space.
const WWW_URL_PATTERN = /^www\.[^\s#/?]\S*$/iu;
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu;

// The number ranges real cards start with, each as its first and last prefix: Visa, Mastercard, American Express,
// Diners Club, JCB, Discover and UnionPay. A random number that passes the check digit is far less likely to start this
// way too.
const PAYMENT_CARD_PREFIX_RANGES: [number, number][] = [
    [4, 4],
    [51, 55],
    [2221, 2720],
    [34, 34],
    [37, 37],
    [300, 305],
    [36, 36],
    [38, 39],
    [35, 35],
    [6011, 6011],
    [644, 649],
    [65, 65],
    [62, 62]
];

// Each check rules a value out by its length or first character where it can, because most values fit none of them.
const TEXT_FORMAT_CHECKS: Record<TextFormatId, (trimmedValue: string) => boolean> = {
    countryCode: (trimmedValue) => (trimmedValue.length === 2 || trimmedValue.length === 3) && COUNTRY_CODES.has(trimmedValue), // Capitals only, as ISO writes them, so the words 'and' and 'can' are not countries.
    currencyCode: (trimmedValue) => trimmedValue.length === 3 && CURRENCY_CODE_SET.has(trimmedValue),
    email: isEmail,
    hexColor: (trimmedValue) => trimmedValue.startsWith('#') && HEX_COLOR_PATTERN.test(trimmedValue),
    iban: isIban,
    ipRange: isIpRange,
    ipv4: isIpv4,
    ipv6: isIpv6,
    isbn: isIsbn,
    json: isJson,
    languageCode: isLanguageCode,
    macAddress: (trimmedValue) => trimmedValue.length === 17 && MAC_ADDRESS_PATTERN.test(trimmedValue),
    paymentCard: isPaymentCard,
    ulid: (trimmedValue) => trimmedValue.length === 26 && ULID_PATTERN.test(trimmedValue),
    url: isUrl,
    uuid: (trimmedValue) => trimmedValue.length === 36 && UUID_PATTERN.test(trimmedValue)
};

// ── Actions ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export function isTextFormatId(dataSubtypeId: DataSubtypeId | undefined): dataSubtypeId is TextFormatId {
    return dataSubtypeId !== undefined && Object.hasOwn(TEXT_FORMAT_CHECKS, dataSubtypeId);
}

export function isTextFormatValue(trimmedValue: string, textFormatId: TextFormatId): boolean {
    return TEXT_FORMAT_CHECKS[textFormatId](trimmedValue);
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────────

// Often written in groups of four, such as 'GB82 WEST 1234 5698 7654 32'. The check digits make a chance match very
// unlikely: the code read as one number, with its first four characters moved to the end, leaves 1 when divided by 97.
function isIban(trimmedValue: string): boolean {
    const iban = trimmedValue.replaceAll(' ', '').toUpperCase();
    if (!IBAN_PATTERN.test(iban)) return false;
    const rearrangedIban = iban.slice(4) + iban.slice(0, 4);
    let remainder = 0;
    for (const character of rearrangedIban) {
        const value = Number.parseInt(character, 36); // A digit is itself, and A to Z are 10 to 35.
        remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97;
    }
    return remainder === 1;
}

function isIpRange(trimmedValue: string): boolean {
    const slashIndex = trimmedValue.indexOf('/');
    if (slashIndex <= 0) return false;
    const address = trimmedValue.slice(0, slashIndex);
    const prefixText = trimmedValue.slice(slashIndex + 1);
    if (!/^\d{1,3}$/u.test(prefixText)) return false;
    const prefixLength = Number(prefixText);
    return isIpv4(address) ? prefixLength <= MAX_IPV4_PREFIX_LENGTH : isIpv6(address) && prefixLength <= MAX_IPV6_PREFIX_LENGTH;
}

// Four numbers from 0 to 255, such as '192.168.0.1'.
function isIpv4(trimmedValue: string): boolean {
    if (trimmedValue.length > 15) return false;
    const parts = trimmedValue.split('.');
    return parts.length === 4 && parts.every((part) => IPV4_PART_PATTERN.test(part));
}

// The rules for shortening an IPv6 address with '::' are long, so the browser's own URL parser checks it.
function isIpv6(trimmedValue: string): boolean {
    if (trimmedValue.length < 2 || trimmedValue.length > 45 || !trimmedValue.includes(':') || !IPV6_CHARACTERS_PATTERN.test(trimmedValue)) return false;
    try {
        return new URL(`http://[${trimmedValue}]`).hostname !== '';
    } catch {
        return false;
    }
}

// Often written with hyphens, such as '978-0-306-40615-7'. ISBN-10 weighs its digits 10 down to 1 and ISBN-13
// alternates 1 and 3, and the totals divide by 11 and 10.
function isIsbn(trimmedValue: string): boolean {
    const isbn = trimmedValue.replaceAll(/[\s-]/gu, '');
    return ISBN_13_PATTERN.test(isbn)
        ? sumWeightedDigits(isbn, (index) => (index % 2 === 0 ? 1 : 3)) % 10 === 0
        : ISBN_10_PATTERN.test(isbn) && sumWeightedDigits(isbn, (index) => 10 - index) % 11 === 0;
}

// Only objects and arrays, because a lone number, word or quoted string is valid JSON too.
function isJson(trimmedValue: string): boolean {
    const isObject = trimmedValue.startsWith('{') && trimmedValue.endsWith('}');
    const isArray = trimmedValue.startsWith('[') && trimmedValue.endsWith(']');
    if (!isObject && !isArray) return false;
    try {
        JSON.parse(trimmedValue);
        return true;
    } catch {
        return false;
    }
}

// One '@' between a name and a domain of at least two parts, such as 'ada@example.com'. Mail servers accept far more
// than this, but a stricter check would turn away real addresses.
function isEmail(trimmedValue: string): boolean {
    if (trimmedValue.length > MAX_EMAIL_LENGTH || /\s/u.test(trimmedValue)) return false;
    const atIndex = trimmedValue.indexOf('@');
    if (atIndex <= 0 || atIndex !== trimmedValue.lastIndexOf('@')) return false;
    const domainParts = trimmedValue.slice(atIndex + 1).split('.');
    return domainParts.length >= 2 && domainParts.every((part) => part !== '');
}

// Such as 'en', 'en-GB' or 'pt_BR'. Small letters only, as language tags write them, so country codes such as 'DE'
// are not languages. A region after the language must be a country.
function isLanguageCode(trimmedValue: string): boolean {
    if (!LANGUAGE_CODES.has(trimmedValue.slice(0, 2))) return false;
    if (trimmedValue.length === 2) return true;
    const separator = trimmedValue.charAt(2);
    return trimmedValue.length === 5 && (separator === '-' || separator === '_') && COUNTRY_ALPHA_2_CODES.has(trimmedValue.slice(3));
}

// Often written in groups, such as '4111 1111 1111 1111'. The Luhn check digit catches most mistyped numbers, but one
// random number in ten passes it, so the number must also start the way real cards do.
function isPaymentCard(trimmedValue: string): boolean {
    const cardNumber = trimmedValue.replaceAll(/[\s-]/gu, '');
    if (!PAYMENT_CARD_PATTERN.test(cardNumber) || !hasPaymentCardPrefix(cardNumber)) return false;
    let total = 0;
    for (let index = 0; index < cardNumber.length; index++) {
        const digit = Number(cardNumber.at(-1 - index)); // Counted from the right, where the check digit is.
        const doubledDigit = digit * 2;
        const luhnDigit = doubledDigit > 9 ? doubledDigit - 9 : doubledDigit; // A doubled digit over 9 has its two digits added.
        total += index % 2 === 0 ? digit : luhnDigit; // Every second digit is doubled.
    }
    return total % 10 === 0;
}

// A web address with its scheme, such as 'https://dpuse.app', or one starting 'www.'. A bare name such as 'report.pdf'
// is not one, because it cannot be told apart from a file name.
function isUrl(trimmedValue: string): boolean {
    if (trimmedValue.length > MAX_URL_LENGTH) return false;
    const start = trimmedValue.slice(0, 4).toLowerCase();
    const hasScheme = start === 'http' || start.startsWith('ftp');
    const host = trimmedValue.split(/[#/?]/u, 1)[0] ?? '';
    return hasScheme ? SCHEME_URL_PATTERN.test(trimmedValue) : start === 'www.' && WWW_URL_PATTERN.test(trimmedValue) && host.includes('.', 4); // A name after 'www.' needs a dot of its own, as in 'www.example.com'.
}

function hasPaymentCardPrefix(cardNumber: string): boolean {
    return PAYMENT_CARD_PREFIX_RANGES.some(([firstPrefix, lastPrefix]) => {
        const prefix = Number(cardNumber.slice(0, String(firstPrefix).length));
        return prefix >= firstPrefix && prefix <= lastPrefix;
    });
}

// An 'X' in the last place of an ISBN-10 stands for 10.
function sumWeightedDigits(digits: string, weigh: (index: number) => number): number {
    let total = 0;
    for (let index = 0; index < digits.length; index++) {
        const character = digits.charAt(index);
        total += (character === 'X' ? 10 : Number(character)) * weigh(index);
    }
    return total;
}
