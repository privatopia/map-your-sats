// BigInt literals the React Compiler dropped. oxc-transform-react 0.152 compiles a literal
// such as `0n` inside a memoized component to `undefined` without a diagnostic, so the
// compiled output is compared with its source. See check-react-compiler.mjs.

// Numeric BigInt literals outside comments and quoted strings. Template text is kept: the
// compiler copies it unchanged, so it counts alike on both sides.
const BIGINT_LITERAL = /(?<![\w$.])(?:0[xX][\da-fA-F_]+|0[oO][0-7_]+|0[bB][01_]+|\d[\d_]*)n\b/g;
function bigintLiterals(code) {
  const stripped = code
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1')
    .replace(/'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"/g, '""');
  return stripped.match(BIGINT_LITERAL)?.length ?? 0;
}

/** How many BigInt literals of `source` are missing from its compiled `output`. */
export function lostBigintLiterals(source, output) {
  return Math.max(0, bigintLiterals(source) - bigintLiterals(output));
}
