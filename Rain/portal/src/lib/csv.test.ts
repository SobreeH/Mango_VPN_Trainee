import { describe, expect, it } from 'vitest';
import { escapeCsv } from './csv';

describe('escapeCsv', () => {
  it('returns plain strings and numbers unchanged', () => {
    expect(escapeCsv('hello')).toBe('hello');
    expect(escapeCsv(42)).toBe('42');
    expect(escapeCsv(true)).toBe('true');
  });

  it('renders null and undefined as empty cells', () => {
    expect(escapeCsv(null)).toBe('');
    expect(escapeCsv(undefined)).toBe('');
  });

  it('quotes values containing commas, quotes, or newlines (RFC 4180)', () => {
    expect(escapeCsv('a,b')).toBe('"a,b"');
    expect(escapeCsv('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsv('line1\nline2')).toBe('"line1\nline2"');
    expect(escapeCsv('cr\rhere')).toBe('"cr\rhere"');
  });

  it('serializes objects as JSON', () => {
    expect(escapeCsv({ a: 1 })).toBe('"{""a"":1}"');
  });

  it.each([
    ['=SUM(A1:A2)', "'=SUM(A1:A2)"],
    ['+1', "'+1"],
    ['-cmd', "'-cmd"],
    ['@SUM', "'@SUM"],
    ['\t=1', "'\t=1"],
  ])('neutralizes formula injection for %j', (input, expected) => {
    expect(escapeCsv(input)).toBe(expected);
  });

  it('neutralizes formula triggers and still applies quoting', () => {
    expect(escapeCsv('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
  });

  it('does not prefix values where the trigger is not at the start', () => {
    expect(escapeCsv('a=b')).toBe('a=b');
    expect(escapeCsv('x-y')).toBe('x-y');
  });
});
