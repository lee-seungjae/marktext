// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import loadRenderer from '../../utils/diagram';
import { MarkdownToHtml } from '../markdownToHtml';
import { MarkdownToState } from '../markdownToState';
import StateToMarkdown from '../stateToMarkdown';

vi.mock('../../utils/diagram', () => ({ default: vi.fn() }));

const options = { githubFormatting: true };
const parser = new MarkdownToState(options);
const unsupported = ['plantuml', 'flowchart', 'sequence', 'vega-lite'];

describe('diagrams in GitHub documents', () => {
    it.each(unsupported)('round-trips %s as literal code including the original fence and info', (lang) => {
        const source = `~~~~${lang} title=x\n첫 줄\n다음 줄\n~~~~\n`;
        const states = parser.generate(source);
        expect(states).toMatchObject([{ name: 'code-block', meta: { lang: `${lang} title=x` } }]);
        expect(new StateToMarkdown({ listIndentation: 1 }).generate(states)).toBe(source);
    });

    it('still recognizes Mermaid diagram fences', () => {
        const states = parser.generate('```mermaid\ngraph LR\nA-->B\n```');
        expect(states).toMatchObject([{ name: 'diagram', meta: { type: 'mermaid' } }]);
    });

    it('exports code without loading a renderer or embedding a remote image', async () => {
        const source = unsupported.map(lang => `> ~~~${lang}\n> A -> B\n> ~~~`).join('\n\n');
        const html = await new MarkdownToHtml(source, { options }).renderHtml();
        expect(loadRenderer).not.toHaveBeenCalled();
        const doc = new DOMParser().parseFromString(html, 'text/html');
        expect(doc.querySelector('img')).toBeNull();
        for (const lang of unsupported)
            expect(doc.querySelector(`blockquote pre code.language-${lang}`)?.textContent?.trim()).toBe('A -> B');
    });
});
