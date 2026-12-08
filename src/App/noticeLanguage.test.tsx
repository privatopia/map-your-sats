// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { setLocale } from './i18n';
import { useAppState } from './useAppState';

afterEach(() => setLocale('en'));

it('dismisses a notice written in the previous language', () => {
  const { result } = renderHook(() => useAppState());
  act(() => result.current.setNotice('Added 5 trades.'));
  expect(result.current.notice?.message).toBe('Added 5 trades.');
  act(() => setLocale('de'));
  expect(result.current.notice).toBeUndefined();
});

it('keeps an error after a language switch', () => {
  const { result } = renderHook(() => useAppState());
  act(() => result.current.setNotice('Backend failed', { kind: 'error' }));
  act(() => setLocale('de'));
  expect(result.current.notice?.message).toBe('Backend failed');
});
