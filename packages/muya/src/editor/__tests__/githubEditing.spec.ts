// @vitest-environment happy-dom
import { marked } from 'marked';
import { afterEach, describe, expect, it } from 'vitest';
import { Muya } from '../../muya';
import { createTextSelectionState } from '../../selection/state';

const editors: Muya[] = [];

function boot(markdown: string, softNewlineAsSpace = false, githubParagraphBreaks = true) {
    window.MUYA_VERSION = 'test';
    const host = document.createElement('div');
    document.body.append(host);
    const muya = new Muya(host, { markdown, softNewlineAsSpace, githubParagraphBreaks });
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

describe('empty top-level paragraphs in GitHub documents', () => {
    function press(muya: Muya, key = 'Enter') {
        const block = muya.editor.selection.getTextSelection()!.focus.block;
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        block.domNode!.dispatchEvent(event);
        muya.flush();
        expect(event.defaultPrevented).toBe(true);
    }

    function typeText(muya: Muya, text: string) {
        const block = muya.editor.selection.getTextSelection()!.focus.block;
        muya.transact(() => {
            block.text = text;
        });
        muya.flush();
    }

    it.each([1, 2, 10])('creates one insertion point for %i Enter presses', (count) => {
        const muya = boot('A');
        caret(muya, 1);
        press(muya);
        const history = muya.getHistory();
        for (let i = 1; i < count; i++)
            press(muya);
        expect(muya.getHistory()).toEqual(history);
        expect(muya.getState()).toEqual([{ name: 'paragraph', text: 'A' }, { name: 'paragraph', text: '' }]);
        expect(muya.getMarkdown(true)).toBe('A');
        expect(muya.getMarkdown()).toBe('A\n');
        typeText(muya, 'B');
        expect(muya.getMarkdown(true)).toBe('A\n\nB');
        expect(boot(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
    });

    it('leaves standalone Muya paragraph spacing unchanged when disabled', () => {
        const muya = boot('A', false, false);
        caret(muya, 1);
        press(muya);
        press(muya);
        typeText(muya, 'B');
        expect(muya.getMarkdown()).toBe('A\n\n\n\nB\n');
    });

    it('keeps a blank document empty and creates no undo entry', () => {
        const muya = boot('');
        caret(muya, 0);
        press(muya);
        press(muya);
        expect(muya.getState()).toHaveLength(1);
        expect(muya.getHistory().stack.undo).toHaveLength(0);
        expect(muya.getMarkdown(true)).toBe('');
        expect(muya.getMarkdown()).toBe('');
    });

    it('preserves source gaps, wraps and trailing newlines through temporary edits and undo', () => {
        const source = 'A\nB\n\n\nC\\\nD\n';
        const muya = boot(source);
        caret(muya, 3);
        press(muya);
        press(muya);
        expect(muya.getMarkdown(true)).toBe(source);
        expect(muya.getMarkdown()).toBe('A B\n\nC  \nD\n');
        muya.undo();
        expect(muya.getState()).toHaveLength(2);
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getState()).toHaveLength(3);
        expect(muya.getMarkdown(true)).toBe(source);
        press(muya, 'Backspace');
        expect(muya.getState()).toHaveLength(2);
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(3);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('reuses the same gap from either side and keeps the following source cursor aligned', () => {
        const muya = boot('A\n\nB\nC');
        const first = caret(muya, 1);
        press(muya);
        first.setCursor(1, 1, true);
        press(muya);
        expect(muya.getState()).toHaveLength(3);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        last.setCursor(2, 2, true);
        const cursor = muya.getCursorOffset()!;
        expect(cursor.focus).toEqual({ line: 3, ch: 0 });
        expect(muya.setCursorByOffset(cursor)).toBe(true);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('B C');
        muya.editor.scrollPage!.lastContentInDescendant()!.setCursor(0, 0, true);
        press(muya);
        expect(muya.getState()).toHaveLength(3);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('');
        typeText(muya, '한글');
        expect(muya.getMarkdown(true)).toBe('A\n\n한글\n\nB\nC');
    });

    it('maps a trailing insertion point to the preceding text in source mode', () => {
        const muya = boot('A\nB');
        caret(muya, 3);
        press(muya);
        expect(muya.getCursorOffset()?.focus).toEqual({ line: 1, ch: 1 });
        expect(muya.getMarkdown(true)).toBe('A\nB');
    });

    it('keeps a single leading insertion point and original source until typing', () => {
        const muya = boot('A\nB\n');
        caret(muya, 0);
        press(muya);
        press(muya);
        expect(muya.getState()).toHaveLength(2);
        expect(muya.getMarkdown(true)).toBe('A\nB\n');
        typeText(muya, '앞');
        expect(muya.getMarkdown(true)).toBe('앞\n\nA\nB\n');
    });

    it('removes a leading empty paragraph with Backspace without touching the following text', () => {
        const muya = boot('A\nB');
        caret(muya, 0);
        press(muya);
        caret(muya, 0);
        press(muya, 'Backspace');
        expect(muya.getState()).toEqual([{ name: 'paragraph', text: 'A B' }]);
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(0);
        expect(muya.getMarkdown(true)).toBe('A\nB');
    });

    it('keeps nested empty paragraphs and existing Enter behavior in quotes and lists', () => {
        const muya = boot('> A\n\n- B');
        caret(muya, 1);
        press(muya);
        expect(muya.getMarkdown()).toContain('> A\n>');
        press(muya);
        expect(muya.getState().map(block => block.name)).toEqual(['block-quote', 'paragraph', 'bullet-list']);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        last.setCursor(1, 1, true);
        press(muya);
        expect(muya.getMarkdown()).toContain('- B\n- ');
    });
});
