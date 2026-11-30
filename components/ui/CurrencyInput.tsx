'use client';

import React, { forwardRef } from 'react';
import { formatMilesCOP, parseMilesCOP } from '@/lib/colombianCurrency';

export interface CurrencyInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'type'> {
  value: number | string | null | undefined;
  onValueChange: (numericValue: number, rawDigits: string) => void;
  allowEmpty?: boolean;
}

/**
 * Input de moneda COP que muestra siempre los puntos separadores de miles
 * en vivo mientras el cajero escribe (ej: 15.000, 50.000, 1.200.000).
 */
export const CurrencyInput = forwardRef<HTMLInputElement, CurrencyInputProps>(
  ({ value, onValueChange, allowEmpty = true, onFocus, ...rest }, ref) => {
    const rawStr =
      value === null || value === undefined
        ? ''
        : typeof value === 'number'
          ? value === 0 && allowEmpty
            ? ''
            : String(Math.max(0, Math.round(value)))
          : String(value).replace(/\D+/g, '');

    const displayValue =
      rawStr === ''
        ? ''
        : allowEmpty && rawStr === '0'
          ? '0'
          : formatMilesCOP(rawStr);

    return (
      <input
        {...rest}
        ref={ref}
        type="text"
        inputMode="numeric"
        value={displayValue}
        onFocus={(e) => {
          onFocus?.(e);
        }}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D+/g, '');
          if (!digits) {
            onValueChange(0, '');
            return;
          }
          const cleanedDigits = digits.replace(/^0+(?=\d)/, '');
          const numeric = parseMilesCOP(cleanedDigits);
          onValueChange(numeric, cleanedDigits);
        }}
      />
    );
  }
);

CurrencyInput.displayName = 'CurrencyInput';
