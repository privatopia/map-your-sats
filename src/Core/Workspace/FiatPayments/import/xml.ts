// A small XML reader for bank statements. Written here because the core runs without a DOM
// (tests, workers) and statements need only elements, attributes and text. It expands the five
// predefined entities and character references and nothing else: a document type declaration is
// refused, so no external or recursive entity can be loaded.

export interface XmlElement {
  /** Local name, without a namespace prefix. */
  name: string;
  attributes: Record<string, string>;
  children: XmlElement[];
  /** Concatenated text directly inside the element, trimmed. */
  text: string;
}

const MAX_DEPTH = 64;
const MAX_ELEMENTS = 500_000;

const PREDEFINED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    }
    const value = PREDEFINED[name];
    if (value === undefined) throw new Error(`Unknown XML entity &${name};`);
    return value;
  });
}

const localName = (qualified: string) => qualified.slice(qualified.indexOf(':') + 1);

/** Parses `text` into its root element. Throws on markup it cannot read. */
export function parseXml(text: string): XmlElement {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const stack: { element: XmlElement; qualified: string; text: string[] }[] = [];
  let root: XmlElement | undefined;
  let count = 0;
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf('<', index);
    const textEnd = open < 0 ? source.length : open;
    if (textEnd > index) {
      const chunk = source.slice(index, textEnd);
      if (stack.length) stack[stack.length - 1].text.push(decodeEntities(chunk));
      else if (chunk.trim()) throw new Error('Text outside the XML root element.');
    }
    if (open < 0) break;
    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4);
      if (end < 0) throw new Error('Unterminated XML comment.');
      index = end + 3;
    } else if (source.startsWith('<![CDATA[', open)) {
      const end = source.indexOf(']]>', open + 9);
      if (end < 0 || !stack.length) throw new Error('Misplaced XML CDATA section.');
      stack[stack.length - 1].text.push(source.slice(open + 9, end));
      index = end + 3;
    } else if (source.startsWith('<?', open)) {
      const end = source.indexOf('?>', open + 2);
      if (end < 0) throw new Error('Unterminated XML declaration.');
      index = end + 2;
    } else if (source.startsWith('<!', open)) {
      throw new Error('XML document type declarations are not accepted.');
    } else if (source[open + 1] === '/') {
      const end = source.indexOf('>', open);
      if (end < 0) throw new Error('Unterminated XML end tag.');
      const name = source.slice(open + 2, end).trim();
      const top = stack.pop();
      if (!top || top.qualified !== name) throw new Error(`Unexpected XML end tag </${name}>.`);
      top.element.text = top.text.join('').trim();
      index = end + 1;
    } else {
      const end = tagEnd(source, open);
      const raw = source.slice(open + 1, end);
      const selfClosing = raw.endsWith('/');
      const body = selfClosing ? raw.slice(0, -1) : raw;
      const nameMatch = /^[^\s/>]+/.exec(body);
      if (!nameMatch) throw new Error('XML tag without a name.');
      const qualified = nameMatch[0];
      const attributes: Record<string, string> = {};
      const attributePattern = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
      for (const match of body.slice(qualified.length).matchAll(attributePattern))
        attributes[match[1]] = decodeEntities(match[3] ?? match[4] ?? '');
      const element: XmlElement = {
        name: localName(qualified),
        attributes,
        children: [],
        text: '',
      };
      if (++count > MAX_ELEMENTS) throw new Error('The XML file has too many elements.');
      if (stack.length) stack[stack.length - 1].element.children.push(element);
      else if (root) throw new Error('More than one XML root element.');
      else root = element;
      if (!selfClosing) {
        if (stack.length >= MAX_DEPTH) throw new Error('The XML file is nested too deeply.');
        stack.push({ element, qualified, text: [] });
      }
      index = end + 1;
    }
  }
  if (stack.length) throw new Error(`Unclosed XML element <${stack[stack.length - 1].qualified}>.`);
  if (!root) throw new Error('No XML root element.');
  return root;
}

/** The position of the `>` closing the tag that starts at `open`, skipping quoted values. */
function tagEnd(source: string, open: number): number {
  let quote = '';
  for (let index = open + 1; index < source.length; index++) {
    const char = source[index];
    if (quote) {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") quote = char;
    else if (char === '>') return index;
  }
  throw new Error('Unterminated XML tag.');
}

/** The first child element named `name`. */
export const child = (element: XmlElement | undefined, name: string) =>
  element?.children.find((candidate) => candidate.name === name);

/** Every child element named `name`. */
export const childrenNamed = (element: XmlElement | undefined, name: string) =>
  element?.children.filter((candidate) => candidate.name === name) ?? [];

/** The element at a path of child names, such as `['BookgDt', 'Dt']`. */
export function at(element: XmlElement | undefined, ...path: string[]): XmlElement | undefined {
  let current = element;
  for (const name of path) current = child(current, name);
  return current;
}

/** The trimmed text at a path, or '' when absent. */
export const textAt = (element: XmlElement | undefined, ...path: string[]) =>
  at(element, ...path)?.text ?? '';
