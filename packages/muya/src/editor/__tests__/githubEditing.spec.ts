// @vitest-environment happy-dom
import { marked } from 'marked';
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { createTextSelectionState } from '../../selection/state';

const editors: Muya[] = [];

function boot(markdown: string) {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const muya = new Muya(host, { markdown, githubParagraphBreaks: true });
    muya.init();
    editors.push(muya);
    return muya;
}

afterEach(() => {
    for (const editor of editors.splice(0)) {
        editor.destroy();
        editor.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
});

function caret(muya: Muya, offset: number) {
    const block = muya.editor.scrollPage!.firstContentInDescendant()!;
    const point = { block, path: block.path, offset };
    muya.setSelection(createTextSelectionState(point, point));
    return block;
}

describe('editing GitHub documents', () => {
    it.each([
        ['A\nB', 'A B'],
        ['한글 \n  문단', '한글 문단'],
        ['A  \nB', 'A  \nB'],
        ['A\\\nB', 'A  \nB'],
        ['A\n\nB', 'A\n\nB'],
        ['*A\nB* and `C\nD`', '*A B* and `C\nD`'],
        ['> A\n> B', '> A B'],
        ['- A\n  B\n  - C\n    D', '- A B\n  - C D'],
        ['1. A\n   B', '1. A B'],
        ['- [ ] A\n  B', '- [ ] A B'],
        ['```js\nA\nB\n```', '```js\nA\nB\n```'],
        ['    A\n    B', '    A\n    B'],
        ['<div>\nA\nB\n</div>', '<div>\nA\nB\n</div>'],
        ['[ref]: /url\n  "title"', '[ref]: /url\n  "title"'],
    ])('parses %j', (source, expected) => {
        const muya = boot(source);
        expect(muya.getMarkdown()).toBe(`${expected}\n`);
        const state = muya.getState();
        muya.setContent(muya.getMarkdown());
        expect(muya.getState()).toEqual(state);
    });

    it('leaves composing Enter to the IME', () => {
        const muya = boot('한글');
        const block = caret(muya, 1);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
        muya.flush();
        expect(muya.getMarkdown()).toBe('한글\n');
    });

    it.each([false, true])('splits, undoes and redoes with shift=%s', (shiftKey) => {
        const muya = boot('AB');
        const block = caret(muya, 1);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey, bubbles: true, cancelable: true }));
        muya.flush();
        const saved = shiftKey ? 'A  \nB\n' : 'A\n\nB\n';
        expect(muya.getMarkdown()).toBe(saved);
        expect(muya.getMarkdown(true)).toBe(saved.slice(0, -1));
        muya.undo();
        expect(muya.getMarkdown()).toBe('AB\n');
        muya.redo();
        expect(muya.getMarkdown()).toBe(saved);
    });

    it.each([
        ['A\r\nB', '', 'A B'],
        ['**A**\nB', '', '**A** B'],
        ['A\nB\nC', '<p>A<br>B</p><p>C</p>', 'A  \nB\n\nC'],
    ])('pastes %j', async (text, html, expected) => {
        const muya = boot('');
        caret(muya, 0);
        const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer() });
        await muya.editor.clipboard.pasteHandler(event, text, html);
        muya.flush();
        expect(muya.getMarkdown()).toBe(`${expected}\n`);
    });
});

describe('source snapshots', () => {
    it('preserves the original, rewrites only the changed paragraph and restores on undo', () => {
        const source = 'A\nB\\\nC\n\n\n한글\n문단\n\n|a|b|\n|-|-|\n|1|2|';
        const muya = boot(source);
        expect(muya.getMarkdown(true)).toBe(source);
        const block = caret(muya, 0);
        muya.transact(() => {
            block.text = `new ${block.text}`;
        });
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).toBe('new A B  \nC\n\n\n한글\n문단\n\n|a|b|\n|-|-|\n|1|2|');
        expect(boot(saved).getState()).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('tracks source handoff, equivalent source edits and external reload', () => {
        const muya = boot('other');
        muya.replaceContent('A\nB');
        expect(muya.getMarkdown()).toBe('A B\n');
        expect(muya.getMarkdown(true)).toBe('A\nB');
        muya.replaceContent('A B');
        expect(muya.getMarkdown(true)).toBe('A B');
        muya.setContent('외부\n편집\n');
        expect(muya.getMarkdown()).toBe('외부 편집\n');
        expect(muya.getMarkdown(true)).toBe('외부\n편집\n');
    });
});

it.each(['assets/uuid.png', ''])('pastes only a resolved local bitmap path %j', async (src) => {
    const muya = boot('note');
    caret(muya, 4);
    const file = new File(['png'], 'image.png', { type: 'image/png' });
    muya.options.clipboardBitmap = async (image) => {
        expect(image).toBe(file);
        expect(muya.getMarkdown(true)).toBe('note');
        return src;
    };
    const clipboardData = new DataTransfer();
    clipboardData.items.add(file);
    await muya.editor.clipboard.pasteHandler(new ClipboardEvent('paste', { clipboardData }));
    muya.flush();
    const saved = src ? 'note![](assets/uuid.png)' : 'note';
    expect(muya.getMarkdown(true)).toBe(saved);
    expect(boot(saved).getState()).toEqual(muya.getState());
    if (src) {
        muya.undo();
        expect(muya.getMarkdown(true)).toBe('note');
    }
});

it('keeps badge links and explicit breaks equivalent in GFM', () => {
    const badges = '[![A](a.png)](/a)\n[![B](b.png)](/b)\n[![C](c.png)](/c)';
    const source = `${badges}\n\n첫 줄\\\n둘째 줄  \n셋째 줄`;
    const muya = boot(source);
    const html = (markdown: string) => marked.parse(markdown, { async: false, gfm: true, breaks: false });
    expect(html(muya.getMarkdown())).toBe(html(source).replaceAll('</a>\n<a', '</a> <a'));
    expect(html(muya.getMarkdown()).match(/<br>/g)).toHaveLength(2);
});

it('keeps front matter, math, table, thematic break and heading structure', () => {
    const source = '---\ntitle: 문서\nauthor: A\n---\n\n# Title\n\n$$\nx\ny\n$$\n\n---\n\n|a|b|\n|---|---|\n|1|2|\n';
    const muya = boot(source);
    expect(muya.getState().map(state => state.name)).toEqual(['frontmatter', 'atx-heading', 'math-block', 'thematic-break', 'table']);
    expect(muya.getMarkdown(true)).toBe(source);
    expect(boot(muya.getMarkdown()).getState()).toEqual(muya.getState());
});

it('does not save an accidental soft break after removing a marker', () => {
    const muya = boot('one  \ntwo\n\nunchanged\ntext');
    const block = caret(muya, 3);
    muya.transact(() => {
        block.text = 'one \ntwo';
    });
    muya.flush();
    expect(muya.getMarkdown(true)).toBe('one two\n\nunchanged\ntext');
    expect(block.text).toBe('one \ntwo');
});
