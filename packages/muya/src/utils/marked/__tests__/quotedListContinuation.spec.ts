// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { getClipBoardHtml } from '../getClipboardHtml';
import { getHighlightHtml } from '../getHighlightHtml';
import { lexBlock } from '../lexBlock';

describe('quoted lists following an item label', () => {
    const source = '- alpha\n  > 9) beta\n  next\n- delta\n';

    it('keeps a lazy continuation inside the quoted list on import', () => {
        const tokens = lexBlock(source);
        expect(tokens[0]).toMatchObject({
            type: 'list',
            items: [
                { tokens: [
                    { type: 'text', text: 'alpha' },
                    { type: 'blockquote', tokens: [
                        { type: 'list', start: 9, items: [{ text: 'beta\nnext' }] },
                    ] },
                ] },
                { text: 'delta' },
            ],
        });
    });

    for (const render of [getClipBoardHtml, getHighlightHtml]) {
        it(`preserves the start number and continuation in ${render.name}`, () => {
            const html = render(source);
            expect(html).toContain('<ol start="9">');
            expect(html).toContain('beta\nnext');
            expect(html).toContain('delta');
        });
    }

    it('still treats a noninitial number after a plain label as text', () => {
        expect(lexBlock('- alpha\n  9) beta')[0]).toMatchObject({
            items: [{ tokens: [{ type: 'text', text: 'alpha\n9) beta' }] }],
        });
    });
});
