// @vitest-environment happy-dom
import { marked } from 'marked';
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { createTextSelectionState } from '../../selection/state';

const editors: Muya[] = [];

function boot(markdown: string, softNewlineAsSpace = false) {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const muya = new Muya(host, { markdown, softNewlineAsSpace, githubParagraphBreaks: true });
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
        if (shiftKey) {
            expect(block.text).toBe('A\nB');
            expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(2);
        }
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

describe('logical paragraph breaks', () => {
    it.each(['  ', '    ', '\\'])('never exposes %j as editable syntax', (marker) => {
        const source = `one${marker}\ntwo\n\nunchanged\ntext`;
        const muya = boot(source, true);
        const block = caret(muya, 3);
        expect(block.text).toBe('one\ntwo');
        expect(block.domNode!.textContent).toBe('one\ntwo');
        expect(block.domNode!.querySelector('.mu-hard-line-break')).not.toBeNull();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.transact(() => {
            block.text = block.text.slice(0, 2) + block.text.slice(3);
        });
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('on  \ntwo\n\nunchanged\ntext');
        expect(boot(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe('on  \ntwo\n\nunchanged\ntext');
    });

    it('copies selected breaks in context without changing code or adjacent text', () => {
        const muya = boot('xA  \nB `C\nD` y');
        const block = caret(muya, 0);
        const point = (offset: number) => ({ block, path: block.path, offset });
        const copy = (start: number, end: number) => {
            muya.setSelection(createTextSelectionState(point(start), point(end)));
            return muya.editor.clipboard.getClipboardData();
        };
        expect(copy(1, 4).text).toBe('A  \nB');
        expect(copy(4, 1).html).toContain('<br');
        expect(copy(2, 3).text).toBe('  \n');
        expect(copy(6, 9).text).toBe('C\nD');
    });

    it.each([
        ['> A\\\n> B', '> A  \n> B'],
        ['- A\\\n  B', '- A  \n  B'],
        ['*A  \nB*', '*A  \nB*'],
    ])('serializes breaks inside %j', (source, expected) => {
        const muya = boot(source);
        expect(caret(muya, 0).text).toBe(expected.startsWith('*') ? '*A\nB*' : 'A\nB');
        expect(muya.getMarkdown()).toBe(`${expected}\n`);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('copies a selection across paragraphs with both break spellings', () => {
        const muya = boot('xxA\\\nB\n\nC  \nDyy');
        const first = caret(muya, 2);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        muya.setSelection(createTextSelectionState(
            { block: first, path: first.path, offset: 2 },
            { block: last, path: last.path, offset: 3 },
        ));
        const { text, html } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('A  \nB\n\nC  \nD\n');
        expect(html.match(/<br/g)).toHaveLength(2);
    });

    it('keeps the literal backslash when a repeated Shift+Enter splits the paragraph', () => {
        const muya = boot('A\\B');
        const block = caret(muya, 2);
        for (let i = 0; i < 2; i++) {
            block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
            muya.flush();
        }
        expect(muya.getMarkdown(true)).toBe('A\\\n\nB');
    });

    it('retains literal backslashes before a newly inserted break', () => {
        const muya = boot('A\\B');
        const block = caret(muya, 2);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        muya.flush();
        expect(block.text).toBe('A\\\nB');
        expect(muya.getMarkdown(true)).toBe('A\\  \nB');
        expect(boot(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
    });
});

describe('source mode positions around paragraph breaks', () => {
    it.each([
        [1, 0, 1],
        [2, 1, 0],
        [3, 1, 1],
        [4, 2, 0],
        [5, 2, 1],
    ])('maps logical offset %i through original soft and hard breaks', (offset, line, ch) => {
        const source = 'A\nB\\\nC';
        const muya = boot(source);
        caret(muya, offset);
        const position = { line, ch };
        const cursor = { anchor: position, focus: position };
        expect(muya.getCursorOffset()).toEqual(cursor);
        expect(muya.setCursorByOffset(cursor)).toBe(true);
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(offset);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each(['A  \nB', 'A\\\nB'])('places source carets inside the marker at the end of the first line of %j', (source) => {
        const muya = boot(source);
        const cursor = { anchor: { line: 0, ch: 2 }, focus: { line: 0, ch: 3 } };
        expect(muya.setCursorByOffset(cursor)).toBe(true);
        expect(muya.editor.selection.getTextSelection()?.anchor.offset).toBe(1);
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(1);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('counts source wraps and extra blank lines before the edited block', () => {
        const muya = boot('A\nB\n\n\nC  \nD');
        const block = muya.editor.scrollPage!.lastContentInDescendant()!;
        block.setCursor(0, 2, true);
        expect(muya.getCursorOffset()).toEqual({ anchor: { line: 4, ch: 0 }, focus: { line: 5, ch: 0 } });
    });
});
