import { describe, expect, it } from 'vitest';
import {
  formatMilesCOP,
  parseMilesCOP,
  roundToColombianCash50,
} from '../lib/colombianCurrency';

describe('colombianCurrency ($50 COP & separadores de miles)', () => {
  it('aproxima valores al múltiplo de $50 COP más cercano', () => {
    expect(roundToColombianCash50(46281)).toEqual({
      original: 46281,
      rounded: 46300,
      adjustment: 19,
    });
    expect(roundToColombianCash50(46274)).toEqual({
      original: 46274,
      rounded: 46250,
      adjustment: -24,
    });
    expect(roundToColombianCash50(46275)).toEqual({
      original: 46275,
      rounded: 46300,
      adjustment: 25,
    });
    expect(roundToColombianCash50(31560)).toEqual({
      original: 31560,
      rounded: 31550,
      adjustment: -10,
    });
    expect(roundToColombianCash50(50000)).toEqual({
      original: 50000,
      rounded: 50000,
      adjustment: 0,
    });
  });

  it('formatea y parsea valores con puntos separadores de miles', () => {
    expect(formatMilesCOP(50000)).toBe('50.000');
    expect(formatMilesCOP('1250000')).toBe('1.250.000');
    expect(formatMilesCOP('')).toBe('');
    expect(parseMilesCOP('50.000')).toBe(50000);
    expect(parseMilesCOP('1.250.000')).toBe(1250000);
    expect(parseMilesCOP('')).toBe(0);
  });
});
