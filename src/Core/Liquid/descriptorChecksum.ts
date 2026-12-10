/**
 * Output descriptor checksum (BIP-380). Elements descriptors, including `ct(...)`, use the same
 * algorithm and character set as Bitcoin descriptors.
 */
const INPUT_CHARSET =
  '0123456789()[],\'/*abcdefgh@:$%{}IJKLMNOPQRSTUVWXYZ&+-.;<=>?!^_|~ijklmnopqrstuvwxyzABCDEFGH`#"\\ ';
const CHECKSUM_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const GENERATOR = [0xf5dee51989n, 0xa9fdca3312n, 0x1bab10e32dn, 0x3706b1677an, 0x644d626ffdn];

function polymod(checksum: bigint, value: number): bigint {
  const top = checksum >> 35n;
  let next = ((checksum & 0x7ffffffffn) << 5n) ^ BigInt(value);
  for (let bit = 0; bit < 5; bit++) if ((top >> BigInt(bit)) & 1n) next ^= GENERATOR[bit];
  return next;
}

/** The eight-character checksum of a descriptor without its `#`, or undefined when the text
 * contains a character descriptors cannot hold. */
export function descriptorChecksum(descriptor: string): string | undefined {
  let checksum = 1n;
  let classes = 0;
  let count = 0;
  for (const character of descriptor) {
    const position = INPUT_CHARSET.indexOf(character);
    if (position < 0) return undefined;
    checksum = polymod(checksum, position & 31);
    classes = classes * 3 + (position >> 5);
    if (++count === 3) {
      checksum = polymod(checksum, classes);
      classes = 0;
      count = 0;
    }
  }
  if (count > 0) checksum = polymod(checksum, classes);
  for (let index = 0; index < 8; index++) checksum = polymod(checksum, 0);
  checksum ^= 1n;
  let result = '';
  for (let index = 0; index < 8; index++)
    result += CHECKSUM_CHARSET[Number((checksum >> BigInt(5 * (7 - index))) & 31n)];
  return result;
}
