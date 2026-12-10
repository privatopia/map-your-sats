import { describe, expect, it } from 'vitest';
import { assistantToolFunction } from '../tools/contracts';
import {
  ASSISTANT_REFERENCE_NAMES,
  MAX_REFERENCE_CHARS,
  READ_REFERENCE_TOOL,
  assistantReferenceIndex,
  availableAssistantReferenceNames,
  createReadReferenceTool,
  isValidAssistantReferenceText,
  readAssistantReference,
} from './index';
import faqDocument from '../../../../docs/faq.md?raw';
import privacyDocument from '../../../../docs/privacy.md?raw';
import { CORE_TOOL_NAMES } from '../tools/coreToolNames';
import {
  ASSISTANT_REFERENCE_SOURCES,
  TAX_METHODS_TEXT,
  describesAssistant,
  markdownSection,
} from './sources';

/** Documents that answer "what leaves my computer" and must describe the assistant first. */
const privacyDocuments = { privacy: privacyDocument, faq: faqDocument } as const;
const documentation = (['privacy', 'faq', 'provenance'] as const).filter(
  (name) => name === 'provenance' || describesAssistant(privacyDocuments[name]),
);

describe('assistant reference texts', () => {
  it('reads every documentation reference by name, plain and bounded', () => {
    for (const name of documentation) {
      const reference = readAssistantReference(name);
      expect(reference?.name).toBe(name);
      expect(isValidAssistantReferenceText(reference?.content ?? '')).toBe(true);
      expect(reference?.content.length).toBeLessThanOrEqual(MAX_REFERENCE_CHARS);
    }
  });

  it('cuts Provenance from the user guide up to the next section', () => {
    const content = readAssistantReference('provenance')?.content ?? '';
    expect(content.startsWith('## Provenance\n')).toBe(true);
    expect(content).toContain('### Possible own wallets');
    expect(content).not.toContain('## Graph and Flow');
  });

  it('refuses any other name, paths included', () => {
    for (const name of [
      'tax-methods',
      ...(['privacy', 'faq'] as const).filter((name) => !documentation.includes(name)),
      'Privacy',
      '../privacy',
      'docs/privacy.md',
      '/etc/passwd',
      'user-guide',
      '',
      undefined,
      42,
      { name: 'faq' },
    ])
      expect(readAssistantReference(name)).toBeUndefined();
  });

  it('keeps the tax method slot empty and unoffered until its text is written', () => {
    expect(TAX_METHODS_TEXT).toBeNull();
    expect(ASSISTANT_REFERENCE_SOURCES['tax-methods']()).toBeNull();
    expect(ASSISTANT_REFERENCE_NAMES).toContain('tax-methods');
    expect(availableAssistantReferenceNames()).toEqual(['index', ...documentation]);
    expect(assistantReferenceIndex()).not.toContain('tax-methods');
  });

  it('lists exactly the readable references in the index', () => {
    const index = readAssistantReference('index')?.content ?? '';
    expect(isValidAssistantReferenceText(index)).toBe(true);
    for (const name of availableAssistantReferenceNames()) expect(index).toContain(`- ${name}:`);
  });

  it('offers the readable names as the only argument values', () => {
    const tool = createReadReferenceTool();
    expect(tool.name).toBe(READ_REFERENCE_TOOL);
    expect(tool.name).toBe(CORE_TOOL_NAMES.readReference);
    expect(tool.kind).toBe('read');
    expect(tool.egresses).toBe(false);
    const parameters = assistantToolFunction(tool).function.parameters as {
      properties: { name: { enum: string[] } };
      required: string[];
    };
    expect(parameters.properties.name.enum).toEqual(availableAssistantReferenceNames());
    expect(parameters.required).toEqual(['name']);
    expect(tool.parameters.safeParse({ name: 'provenance' }).success).toBe(true);
    for (const args of [
      { name: 'tax-methods' },
      { name: '../faq' },
      { name: 'provenance', path: 'x' },
    ])
      expect(tool.parameters.safeParse(args).success).toBe(false);
  });

  it('projects only the name and content on every tier', () => {
    const tool = createReadReferenceTool();
    const reference = { ...readAssistantReference('provenance')!, extra: 'dropped' };
    for (const tier of tool.tiers)
      expect(tool.project(reference, tier)).toEqual({
        name: 'provenance',
        content: reference.content,
      });
  });

  it('throws when a section the references rely on is missing', () => {
    expect(() => markdownSection('# Guide\n\n## Other\ntext', 'Provenance')).toThrow(
      'Section "Provenance" is missing.',
    );
    expect(markdownSection('## A\r\none\r\n### B\r\ntwo\r\n## C\r\n', 'A')).toBe(
      '## A\none\n### B\ntwo',
    );
  });
});

describe('privacy and FAQ references wait for an assistant section', () => {
  it('offers the privacy and FAQ documents only once they describe the assistant', () => {
    for (const [name, document] of Object.entries(privacyDocuments)) {
      const offered = availableAssistantReferenceNames().includes(name as 'privacy' | 'faq');
      expect(offered).toBe(describesAssistant(document));
      expect(readAssistantReference(name) !== undefined).toBe(offered);
      expect(assistantReferenceIndex().includes(`- ${name}:`)).toBe(offered);
    }
  });

  it('does not offer the current documents, which leave out the assistant', () => {
    expect(describesAssistant(privacyDocument)).toBe(false);
    expect(describesAssistant(faqDocument)).toBe(false);
    expect(availableAssistantReferenceNames()).toEqual(['index', 'provenance']);
    expect(readAssistantReference('privacy')).toBeUndefined();
    expect(readAssistantReference('faq')).toBeUndefined();
    const enumValues = (
      assistantToolFunction(createReadReferenceTool()).function.parameters as {
        properties: { name: { enum: string[] } };
      }
    ).properties.name.enum;
    expect(enumValues).not.toContain('privacy');
    expect(enumValues).not.toContain('faq');
  });

  it('needs a section headed with the assistant that names every tier', () => {
    const tiers =
      'A local model stays here. TEE encrypts to an enclave. A cloud provider reads it.';
    expect(describesAssistant(`# Doc\n\n## The assistant\n\n${tiers}\n`)).toBe(true);
    expect(describesAssistant(`# Doc\n\n## Other\n\n${tiers}\n`)).toBe(false);
    expect(describesAssistant('# Doc\n\n## The assistant\n\nA local model only.\n')).toBe(false);
    expect(describesAssistant(`# Doc\n\n## The assistant\n\nSoon.\n\n## Later\n\n${tiers}\n`)).toBe(
      false,
    );
  });
});
