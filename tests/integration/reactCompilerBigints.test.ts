import { readFileSync } from 'node:fs';
import { transformSync } from 'oxc-transform-react';
import { describe, expect, it } from 'vitest';
import { lostBigintLiterals } from '../../scripts/reactCompilerBigints.mjs';

const compile = (source: string) => transformSync('probe.tsx', source, {}).code;

describe('BigInt literals under the React Compiler', () => {
  it('reports a literal a memoized component loses', () => {
    const source = `export function Amount({ a }: { a: bigint }) {
  return <b>{a < 0n ? '−' : '+'}</b>;
}`;
    expect(lostBigintLiterals(source, compile(source))).toBe(1);
  });

  it('accepts literals outside components, in strings and in comments', () => {
    const source = `const ZERO = 0n; // 1n
function sign(a: bigint) { return a < 0n ? -1n : 1n; }
export function Amount({ a }: { a: bigint }) {
  return <b title="10n">{sign(a) < 0 ? '−' : '+'}</b>;
}`;
    expect(lostBigintLiterals(source, compile(source))).toBe(0);
  });

  it('finds none lost in the Liquid panel of Flow', () => {
    const file = 'src/App/Workspace/Workbenches/Graph/Explorer/FlowLiquidPanel.tsx';
    const source = readFileSync(file, 'utf8');
    expect(lostBigintLiterals(source, transformSync(file, source, {}).code)).toBe(0);
  });
});
