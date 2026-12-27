/**
 * Boolean inference tests.
 */

// Vendor dependencies.
import { describe, it } from 'vitest';

// Framework dependencies.
import { testBoolean, testNumber, testString } from '~/tests/support/inference';

// Positive tests.
describe('Recognizes boolean values', () => {
    it('String(true) as boolean', () => testBoolean(String(true), true));
    it('String(false) as boolean', () => testBoolean(String(false), false));
    it("'true' as boolean", () => testBoolean('true', true));
    it("'false' as boolean", () => testBoolean('false', false));
    it("'True' as boolean", () => testBoolean('True', true));
    it("'False' as boolean", () => testBoolean('False', false));
    it("'TRUE' as boolean", () => testBoolean('TRUE', true));
    it("'FALSE' as boolean", () => testBoolean('FALSE', false));
    it("'yes' as boolean", () => testBoolean('yes', true));
    it("'no' as boolean", () => testBoolean('no', false));
    it("'Yes' as boolean", () => testBoolean('Yes', true));
    it("'No' as boolean", () => testBoolean('No', false));
    it("'YES' as boolean", () => testBoolean('YES', true));
    it("'NO' as boolean", () => testBoolean('NO', false));
    it("'on' as boolean", () => testBoolean('on', true));
    it("'off' as boolean", () => testBoolean('off', false));
    it("'On' as boolean", () => testBoolean('On', true));
    it("'Off' as boolean", () => testBoolean('Off', false));
    it("'ON' as boolean", () => testBoolean('ON', true));
    it("'OFF' as boolean", () => testBoolean('OFF', false));
});

// Negative tests.
describe('Rejects non-boolean values', () => {
    describe('Padded quoted words', () => {
        it("' true ' as string", () => testString(' true ', ' true '));
        it("' false ' as string", () => testString(' false ', ' false '));
    });
    describe('Similar words', () => {
        it("'truthy' as string", () => testString('truthy', 'truthy'));
        it("'falsy' as string", () => testString('falsy', 'falsy'));
        it("'yesss' as string", () => testString('yesss', 'yesss'));
        it("'nope' as string", () => testString('nope', 'nope'));
        it("'online' as string", () => testString('online', 'online'));
        it("'offline' as string", () => testString('offline', 'offline'));
    });
    describe('Numeric boolean-like', () => {
        it("'1' as integer", () => testNumber('1', 'integer'));
        it("'0' as integer", () => testNumber('0', 'integer'));
    });
    describe('Single-character abbreviations', () => {
        it("'T' as string", () => testString('T', 'T'));
        it("'F' as string", () => testString('F', 'F'));
        it("'t' as string", () => testString('t', 't'));
        it("'f' as string", () => testString('f', 'f'));
        it("'Y' as string", () => testString('Y', 'Y'));
        it("'N' as string", () => testString('N', 'N'));
        it("'y' as string", () => testString('y', 'y'));
        it("'n' as string", () => testString('n', 'n'));
    });
    describe('Status/state words', () => {
        it("'enabled' as string", () => testString('enabled', 'enabled'));
        it("'disabled' as string", () => testString('disabled', 'disabled'));
        it("'Enabled' as string", () => testString('Enabled', 'Enabled'));
        it("'Disabled' as string", () => testString('Disabled', 'Disabled'));
        it("'ENABLED' as string", () => testString('ENABLED', 'ENABLED'));
        it("'DISABLED' as string", () => testString('DISABLED', 'DISABLED'));
        it("'active' as string", () => testString('active', 'active'));
        it("'inactive' as string", () => testString('inactive', 'inactive'));
        it("'Active' as string", () => testString('Active', 'Active'));
        it("'Inactive' as string", () => testString('Inactive', 'Inactive'));
        it("'ACTIVE' as string", () => testString('ACTIVE', 'ACTIVE'));
        it("'INACTIVE' as string", () => testString('INACTIVE', 'INACTIVE'));
    });
    describe('Action verbs', () => {
        it("'pass' as string", () => testString('pass', 'pass'));
        it("'fail' as string", () => testString('fail', 'fail'));
        it("'Pass' as string", () => testString('Pass', 'Pass'));
        it("'Fail' as string", () => testString('Fail', 'Fail'));
        it("'PASS' as string", () => testString('PASS', 'PASS'));
        it("'FAIL' as string", () => testString('FAIL', 'FAIL'));
        it("'ok' as string", () => testString('ok', 'ok'));
        it("'ko' as string", () => testString('ko', 'ko'));
        it("'OK' as string", () => testString('OK', 'OK'));
        it("'KO' as string", () => testString('KO', 'KO'));
        it("'checked' as string", () => testString('checked', 'checked'));
        it("'unchecked' as string", () => testString('unchecked', 'unchecked'));
        it("'selected' as string", () => testString('selected', 'selected'));
        it("'unselected' as string", () => testString('unselected', 'unselected'));
        it("'enable' as string", () => testString('enable', 'enable'));
        it("'disable' as string", () => testString('disable', 'disable'));
        it("'activate' as string", () => testString('activate', 'activate'));
        it("'deactivate' as string", () => testString('deactivate', 'deactivate'));
    });
    describe('Informal variants', () => {
        it("'yep' as string", () => testString('yep', 'yep'));
        it("'nah' as string", () => testString('nah', 'nah'));
    });
    describe('Localized variants', () => {
        it("'oui' as string", () => testString('oui', 'oui'));
        it("'non' as string", () => testString('non', 'non'));
        it("'si' as string", () => testString('si', 'si'));
        it("'ja' as string", () => testString('ja', 'ja'));
        it("'nein' as string", () => testString('nein', 'nein'));
        it("'sim' as string", () => testString('sim', 'sim'));
        it("'não' as string", () => testString('não', 'não'));
    });
});
