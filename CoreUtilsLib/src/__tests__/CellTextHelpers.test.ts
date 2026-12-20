import { BaseError, CellValueCoercion, UtilsService, splitCsvList } from '@CoreUtilsLib';

describe('CellValueCoercion.parseJson / toText', () => {
  test('blank and nullish cells yield the fallback', () => {
    expect(CellValueCoercion.parseJson(null, {})).toEqual({});
    expect(CellValueCoercion.parseJson(undefined, [])).toEqual([]);
    expect(CellValueCoercion.parseJson('  ', { a: 1 })).toEqual({ a: 1 });
  });
  test('parses JSON strings, passes non-strings through, rethrows malformed JSON', () => {
    expect(CellValueCoercion.parseJson('{"a":2}', {})).toEqual({ a: 2 });
    expect(CellValueCoercion.parseJson(5, 0)).toBe(5);
    expect(() => CellValueCoercion.parseJson('{', {})).toThrow();
  });
  test('toText', () => {
    expect(CellValueCoercion.toText(null)).toBe('');
    expect(CellValueCoercion.toText(undefined)).toBe('');
    expect(CellValueCoercion.toText(0)).toBe('0');
    expect(CellValueCoercion.toText('x')).toBe('x');
  });
});

describe('StringUtils uncapitalize / capitalizeWords', () => {
  const utils = new UtilsService();
  test('uncapitalize lowers only the first character', () => {
    expect(utils.uncapitalize('ABC Def')).toBe('aBC Def');
    expect(utils.uncapitalize('')).toBe('');
  });
  test('capitalizeWords title-cases every word', () => {
    expect(utils.capitalizeWords('mARIA  rossi')).toBe('Maria  Rossi');
  });
});

describe('DateUtils.parseDateWithFormat with time tokens', () => {
  const utils = new UtilsService();
  test('DD-MM-YYYY HH:mm:ss', () => {
    const d = utils.parseDateWithFormat('05-03-2026 14:07:09', 'DD-MM-YYYY HH:mm:ss')!;
    expect([
      d.getFullYear(),
      d.getMonth(),
      d.getDate(),
      d.getHours(),
      d.getMinutes(),
      d.getSeconds()
    ]).toEqual([2026, 2, 5, 14, 7, 9]);
  });
  test('HH:mm without seconds and existing date-only patterns keep working', () => {
    expect(utils.parseDateWithFormat('05/03/2026 08:30', 'DD/MM/YYYY HH:mm')!.getMinutes()).toBe(
      30
    );
    expect(utils.parseDateWithFormat('05/03/2026', 'DD/MM/YYYY')!.getDate()).toBe(5);
  });
  test('shape mismatches return null', () => {
    expect(utils.parseDateWithFormat('05-03-2026', 'DD-MM-YYYY HH:mm:ss')).toBeNull();
    expect(utils.parseDateWithFormat('05-03-2026 14:07', 'DD-MM-YYYY HH:mm:ss')).toBeNull();
    expect(utils.parseDateWithFormat('xx-03-2026 14:07:09', 'DD-MM-YYYY HH:mm:ss')).toBeNull();
  });
});

test('BaseError.messageOf', () => {
  expect(BaseError.messageOf(new Error('boom'))).toBe('boom');
  expect(BaseError.messageOf('plain')).toBe('plain');
});

test('splitCsvList trims and drops empty entries', () => {
  expect(splitCsvList('A, B ,,C')).toEqual(['A', 'B', 'C']);
});
