// ── Constants ────────────────────────────────────────────────────────────────────────────────────────────────────────

// The currencies in 'dpuse-resources/scripts/dimensions/data/finCurrencies.json'. A one letter symbol such as 'R' or 'L'
// is left out, because it reads as a code rather than as money.

// Single characters that are always money.
export const CURRENCY_SYMBOLS = [
    '؋', '֏', 'ƒ', '$', '₼', '৳', '¥', '₡', '£', '€', '₾', '₵', '₪', '₹', '﷼', '៛', '₩', '₸', '₭', '₮', '₨', '₦', '₱',
    '₲', '₽', '฿', '₺', '₴', '₫', '₣'
];

// ISO 4217 codes, matched in capitals only, because 'top 10' and 'all 5' are words, not money.
export const CURRENCY_CODES = [
    'AED', 'AFN', 'ALL', 'AMD', 'ANG', 'AOA', 'ARS', 'AUD', 'AWG', 'AZN', 'BAM', 'BBD', 'BDT', 'BGN', 'BHD', 'BIF',
    'BMD', 'BND', 'BOB', 'BRL', 'BSD', 'BTN', 'BWP', 'BYN', 'BZD', 'CAD', 'CDF', 'CHF', 'CKD', 'CLP', 'CNY', 'COP',
    'CRC', 'CUC', 'CUP', 'CVE', 'CZK', 'DJF', 'DKK', 'DOP', 'DZD', 'EGP', 'ERN', 'ETB', 'EUR', 'FJD', 'FKP', 'FOK',
    'GBP', 'GEL', 'GGP', 'GHS', 'GIP', 'GMD', 'GNF', 'GTQ', 'GYD', 'HKD', 'HNL', 'HTG', 'HUF', 'IDR', 'ILS', 'IMP',
    'INR', 'IQD', 'IRR', 'ISK', 'JEP', 'JMD', 'JOD', 'JPY', 'KES', 'KGS', 'KHR', 'KID', 'KMF', 'KPW', 'KRW', 'KWD',
    'KYD', 'KZT', 'LAK', 'LBP', 'LKR', 'LRD', 'LSL', 'LYD', 'MAD', 'MDL', 'MGA', 'MKD', 'MMK', 'MNT', 'MOP', 'MRU',
    'MUR', 'MVR', 'MWK', 'MXN', 'MYR', 'MZN', 'NAD', 'NGN', 'NIO', 'NOK', 'NPR', 'NZD', 'OMR', 'PAB', 'PEN', 'PGK',
    'PHP', 'PKR', 'PLN', 'PYG', 'QAR', 'RON', 'RSD', 'RUB', 'RWF', 'SAR', 'SBD', 'SCR', 'SDG', 'SEK', 'SGD', 'SHP',
    'SLE', 'SOS', 'SRD', 'SSP', 'STN', 'SYP', 'SZL', 'THB', 'TJS', 'TMT', 'TND', 'TOP', 'TRY', 'TTD', 'TVD', 'TWD',
    'TZS', 'UAH', 'UGX', 'USD', 'UYU', 'UZS', 'VES', 'VND', 'VUV', 'WST', 'XAF', 'XCD', 'XOF', 'XPF', 'YER', 'ZAR',
    'ZMW', 'ZWL'
];

// Local abbreviations and dollar prefixes, matched exactly as written.
const CURRENCY_ABBREVIATIONS = [
    '.د.ب', '.ރ', 'A$', 'AU$', 'Ar', 'B/.', 'Br', 'Bs.', 'Bs.S.', 'C$', 'CA$', 'Db', 'Esc', 'FC', 'Fr', 'Fr.', 'Ft',
    'HK$', 'KM', 'Ks', 'Kz', 'Kč', 'Le', 'MK', 'MT', 'MX$', 'NT$', 'NZ$', 'Nfk', 'Nu.', 'R$', 'RM', 'Rp', 'Rs', 'Rs.', 'S$',
    'S/', 'Sh', 'T$', 'UM', 'US$', 'Vt', 'ZK', 'den', 'kr', 'lei', "so'm", 'zł', 'ЅМ', 'дин.', 'лв', 'ج.س', 'د.إ',
    'د.ا', 'د.ت', 'د.ج', 'د.ك', 'د.م.', 'ر.س', 'ر.ع.', 'ر.ق', 'ع.د', 'ل.د', 'ل.ل', 'රු'
];

export const CURRENCY_NAMES = new Set([...CURRENCY_CODES, ...CURRENCY_ABBREVIATIONS]);
export const MAX_CURRENCY_NAME_LENGTH = Math.max(...Array.from(CURRENCY_NAMES, (name) => name.length));
