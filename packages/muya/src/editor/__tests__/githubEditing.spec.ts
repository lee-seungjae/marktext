// @vitest-environment happy-dom
import { marked } from 'marked';
import { afterEach, describe, expect, it } from 'vitest';
import { pastePlainText } from '../../clipboard/paste';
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
    it('drops a paste waiting for the previous document to finish composing', async () => {
        const muya = boot('first');
        const block = caret(muya, 5);
        block.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        const paste = pastePlainText(muya.editor.clipboard, '붙임');
        expect(muya.getMarkdown()).toBe('first\n');
        muya.setContent('second', true);
        await paste;
        expect(muya.editor.isComposing).toBe(false);
        expect(muya.getMarkdown()).toBe('second\n');
    });

    it.each(['---', '# title', 'title\n=====', '```js\nbody\n```'])('keeps Tab navigation inside %s without editing', (source) => {
        const muya = boot(source);
        muya.options.githubFormatting = true;
        const block = caret(muya, source.startsWith('#') ? 2 : 0);
        const before = muya.getMarkdown(true);
        const selection = muya.editor.selection.getTextSelection()!.focus;
        for (const shiftKey of [false, true]) {
            const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
            block.domNode!.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(true);
            const focus = muya.editor.selection.getTextSelection()!.focus;
            expect(focus.block).toBe(block);
            expect(focus.offset).toBe(selection.offset);
            expect(muya.getMarkdown(true)).toBe(before);
        }
        const shortcut = new KeyboardEvent('keydown', { key: 'Tab', ctrlKey: true, bubbles: true, cancelable: true });
        block.domNode!.dispatchEvent(shortcut);
        expect(shortcut.defaultPrevented).toBe(false);
    });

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

    it.each([
        ['가나\n===\n', 'setextheading.content'],
        ['```가나\nbody\n```\n', 'language-input'],
        ['```\n가나\n```\n', 'codeblock.content'],
        ['| 가나 |\n| --- |\n| text |\n', 'table.cell.content'],
    ])('deletes selected text at IME start in %s', (source, name) => {
        for (const data of ['', '한']) {
            const muya = boot(source);
            const first = muya.editor.scrollPage!.firstContentInDescendant()!;
            const block = first.blockName === name ? first : first.nextContentInContext()!;
            expect(block.blockName).toBe(name);
            block.setCursor(0, 1, true);
            block.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
            expect(document.getSelection()?.isCollapsed).toBe(true);
            expect(block.text).toBe('나');
            expect(muya.getMarkdown(true)).not.toContain('가나');
            const commit = new CompositionEvent('compositionend', { data, bubbles: true });
            // happy-dom omits CompositionEvent.data.
            Object.defineProperty(commit, 'data', { value: data });
            block.domNode!.dispatchEvent(commit);
            muya.flush();
            const expected = `${data}나`;
            expect(block.text).toBe(expected);
            expect(muya.getMarkdown(true)).toContain(expected);
            if (name === 'language-input')
                expect(block.parent!.getState()).toMatchObject({ meta: { lang: expected } });
            muya.undo();
            expect(muya.getMarkdown(true)).toContain('가나');
        }
    });

    it('leaves composing Enter to the IME', () => {
        const muya = boot('한글');
        const block = caret(muya, 1);
        block.domNode!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, isComposing: true }));
        block.domNode!.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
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

    it('pastes rich underlining as ins while leaving HTML in code literal', async () => {
        const muya = boot('');
        muya.options.githubFormatting = true;
        caret(muya, 0);
        const event = new ClipboardEvent('paste', { clipboardData: new DataTransfer() });
        const html = '<p><u>선</u> <ins>글</ins> <code>&lt;u&gt;</code></p>';
        await muya.editor.clipboard.pasteHandler(event, '선 글 <u>', html);
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('<ins>선</ins> <ins>글</ins> `<u>`');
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

    it('retains the marker line and other source wraps when GitHub alerts are toggled', () => {
        const source = '> [!NOTE]\n> 본문\n> 다음 줄\n\n원문\n유지';
        const muya = boot(source);
        for (const githubAlerts of [true, false, true]) {
            muya.setOptions({ githubAlerts }, true);
            expect(muya.getState()[0].name).toBe(githubAlerts ? 'github-alert' : 'block-quote');
            expect(muya.getMarkdown(true)).toBe(source);
        }
    });

    it('preserves a pending final paragraph across extension changes', () => {
        const muya = boot('문단');
        const block = caret(muya, 2);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        muya.flush();
        muya.setOptions({ footnote: true }, true);
        expect(muya.getState()).toEqual([{ name: 'paragraph', text: '문단' }, { name: 'paragraph', text: '' }]);
        expect(muya.getMarkdown(true)).toBe('문단');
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

    it('uses the upstream marker handling when a second Shift+Enter splits a paragraph', () => {
        for (const github of [false, true]) {
            const muya = boot('A\\B', false, github);
            const block = caret(muya, 2);
            for (let i = 0; i < 2; i++) {
                block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
                muya.flush();
            }
            expect(muya.getState()).toEqual([{ name: 'paragraph', text: 'A' }, { name: 'paragraph', text: 'B' }]);
        }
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

    it.each([1, 2, 3, 10])('preserves the native model after %i Enters and writes only additional blanks', (count) => {
        const muya = boot('A');
        caret(muya, 1);
        for (let i = 0; i < count; i++)
            press(muya);
        const live = muya.getState();
        const history = muya.getHistory();
        const expected = `A${'\n\n&nbsp;'.repeat(count - 1)}`;
        expect(live).toHaveLength(count + 1);
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.getState()).toEqual(live);
        expect(muya.getHistory()).toEqual(history);
        typeText(muya, 'B');
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(`${expected}\n\nB`);
        expect(marked.parse(saved, { async: false, gfm: true }).match(/<p>/g)).toHaveLength(count + 1);
        expect(boot(saved).getState()).toEqual(muya.getState());
    });

    it.each([1, 2, 3])('keeps the upstream state and history depth after %i splits', (count) => {
        const split = (github: boolean) => {
            const muya = boot('AB', false, github);
            caret(muya, 1);
            for (let i = 0; i < count; i++)
                press(muya);
            return muya;
        };
        const original = split(false);
        const muya = split(true);
        expect(muya.getState()).toEqual(original.getState());
        expect(muya.getHistory().stack.undo).toHaveLength(original.getHistory().stack.undo.length);
        expect(original.getMarkdown()).toBe(`A${'\n\n'.repeat(count)}B\n`);
        const saved = `A\n\n${'&nbsp;\n\n'.repeat(count - 1)}B`;
        expect(muya.getMarkdown(true)).toBe(saved);
        muya.undo();
        expect(muya.getState()).toHaveLength(count);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(saved);
        expect(boot(saved).getState()).toEqual(muya.getState());
    });

    it.each([
        ['EE', 'A\n\n&nbsp;\n\nB'],
        ['SS', 'A\n\nB'],
        ['SE', 'A  \n&nbsp;\n\nB'],
        ['ES', 'A\n\n&nbsp;  \nB'],
        ['SSS', 'A\n\n&nbsp;  \nB'],
    ])('preserves native Enter and Shift+Enter combinations %s through reload', (keys, expected) => {
        const muya = boot('AB');
        caret(muya, 1);
        for (const key of keys) {
            const block = muya.editor.selection.getTextSelection()!.focus.block;
            block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: key === 'S', bubbles: true }));
            muya.flush();
        }
        const live = muya.getState();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(boot(expected).getState()).toEqual(live);
    });

    it.each(['&nbsp;\n\nX', 'X\n\n&nbsp;', 'X\n\n&nbsp;\n\n&nbsp;', 'X\n\nY  \n&nbsp;'])('preserves existing boundary spacers in %j when editing elsewhere', (source) => {
        const muya = boot(source);
        expect(muya.getMarkdown(true)).toBe(source);
        const page = muya.editor.scrollPage!;
        const block = source.startsWith('X') ? page.firstContentInDescendant()! : page.lastContentInDescendant()!;
        muya.transact(() => {
            block.text = '한글';
        });
        muya.flush();
        const edited = source.replace('X', '한글');
        expect(muya.getMarkdown(true)).toBe(edited);
        expect(boot(edited).getState()).toEqual(muya.getState());
    });

    it.each([
        ['첫째\n\n다음', '&nbsp;\n\n다음'],
        ['> 첫째\n>\n> 다음', '> &nbsp;\n>\n> 다음'],
        ['- 첫째\n  - 다음', '- &nbsp;\n  - 다음'],
    ])('keeps a whitespace-only opening paragraph before the next block in %j', (source, expected) => {
        const muya = boot(source);
        caret(muya, 0);
        typeText(muya, '    ');
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(expected);
        const reopened = boot(saved);
        const first = caret(reopened, 0);
        expect(first.text).toBe('');
        expect(first.nextContentInContext()?.text).toBe('다음');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('keeps an untouched blank document empty', () => {
        for (const source of ['', '\n', '\n\n', '   \n']) {
            const muya = boot(source);
            expect(muya.getMarkdown(true)).toBe(source);
        }
    });

    it('retains original wraps and line endings on both sides of inserted blanks and on undo', () => {
        const source = 'A\nB\n\n\nC\\\nD\n';
        const muya = boot(source);
        caret(muya, 3);
        press(muya);
        expect(muya.getMarkdown(true)).toBe('A\nB\n\n&nbsp;\n\nC\\\nD\n');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getState()).toHaveLength(3);
        press(muya, 'Backspace');
        expect(muya.getState()).toHaveLength(2);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('round-trips empty paragraphs through source changes and external reload', () => {
        const source = '앞\n\n&nbsp;\n\n&nbsp;\n\n뒤';
        const muya = boot('before');
        muya.replaceContent(source);
        const state = muya.getState();
        expect(state).toEqual(['앞', '', '', '뒤'].map(text => ({ name: 'paragraph', text })));
        expect(muya.getMarkdown(true)).toBe(source);
        muya.setContent(source);
        expect(muya.getState()).toEqual(state);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        last.setCursor(1, 1, true);
        expect(muya.getCursorOffset()?.focus).toEqual({ line: 6, ch: 1 });
        const focus = { line: 2, ch: 3 };
        expect(muya.setCursorByOffset({ anchor: focus, focus })).toBe(true);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('');
        typeText(muya, '한글');
        expect(muya.getMarkdown(true)).toBe('앞\n\n한글\n\n&nbsp;\n\n뒤');
    });

    it.each(['A&nbsp;B', 'A\n&nbsp;\nB', '`&nbsp;`', '```\n&nbsp;\n```', '> &nbsp;', '- &nbsp;', '<div>\n&nbsp;\n</div>'])('preserves entities outside an isolated spacer in %j', (source) => {
        const muya = boot(source);
        expect(JSON.stringify(muya.getState())).toContain('&nbsp;');
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each([
        ['A\n\nB', 'A  \n&nbsp;  \nB'],
        ['A\n\n\nB', 'A  \n&nbsp;  \n&nbsp;  \nB'],
        ['A\n', 'A  \n&nbsp;'],
        ['\nB', '&nbsp;  \nB'],
    ])('round-trips an empty line of one paragraph %j', (text, encoded) => {
        const muya = boot('AB\n\nother');
        caret(muya, 0);
        typeText(muya, text);
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(`${encoded}\n\nother`);
        expect(boot(saved).getState()).toEqual(muya.getState());
    });

    it.each([
        ['A\n    \nB', 'A  \n&nbsp;  \nB', 'A\n\nB'],
        ['A\n  \n\t\nB', 'A  \n&nbsp;  \n&nbsp;  \nB', 'A\n\n\nB'],
        ['A\n   ', 'A  \n&nbsp;', 'A\n'],
        ['  \nB', '&nbsp;  \nB', '\nB'],
    ])('retains explicit breaks around a whitespace-only line in %j', (text, encoded, normalized) => {
        const muya = boot('AB\n\nother');
        caret(muya, 0);
        typeText(muya, text);
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(`${encoded}\n\nother`);
        expect(caret(boot(saved), 0).text).toBe(normalized);
    });

    it('keeps a pending final break off disk and maps it to the original last line', () => {
        const muya = boot('A\nB');
        const block = caret(muya, 3);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('A\nB');
        expect(muya.getCursorOffset()?.focus).toEqual({ line: 1, ch: 1 });
        expect(block.text).toBe('A B\n');
        const pending = muya.getPendingEnd();
        muya.setContent(muya.getMarkdown(true), false, pending);
        expect(muya.getState()).toEqual([{ name: 'paragraph', text: 'A B\n' }]);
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

describe('gitHub document boundaries', () => {
    const blocks = [
        '## 제목',
        '제목\n===',
        '- 하나\n  - 둘\n- 셋',
        '- [x] 체크',
        '1. 순서',
        '> 인용',
        '```js\nconst x = 1\n```',
        '| A | B |\n| --- | --- |\n| C | D |',
        '$$\nx + y\n$$',
        '---',
    ];

    function press(muya: Muya, key: string, index: number, atEnd = false, offset = 0) {
        const parent = muya.editor.scrollPage!.find(index)!;
        if (!parent.isParent())
            throw new Error('Expected a document block');
        const content = atEnd || parent.blockName === 'code-block'
            ? parent.lastContentInDescendant()!
            : parent.firstContentInDescendant()!;
        const point = { block: content, path: content.path, offset: atEnd ? content.text.length : offset };
        muya.setSelection(createTextSelectionState(point, point));
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        content.domNode!.dispatchEvent(event);
        muya.flush();
        expect(event.defaultPrevented).toBe(true);
    }

    it.each(blocks)('removes only the empty paragraph before %j in either direction', (md) => {
        for (const key of ['Delete', 'Backspace']) {
            const muya = boot(`&nbsp;\n\n${md}\n\n뒤`);
            const before = muya.getState();
            press(muya, key, key === 'Delete' ? 0 : 1);
            expect(muya.getState()).toEqual(before.slice(1));
            expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(md.startsWith('##') ? 3 : 0);
            muya.undo();
            expect(muya.getState()).toEqual(before);
            muya.redo();
            expect(muya.getState()).toEqual(before.slice(1));
        }
    });

    it.each(['Delete', 'Backspace'])('applies pending indentation between quoted paragraphs via %s', (key) => {
        const muya = boot('- 항목\n  > 앞\n  >\n  > 뒤\n- 다음');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!.nextContentInContext()!;
        first.text = '    ';
        const target = key === 'Delete' ? first : first.nextContentInContext()!;
        const offset = key === 'Delete' ? first.text.length : 0;
        target.setCursor(offset, offset, true);
        muya.flush();
        const before = muya.getState();
        target.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).toBe('- 항목\n  >     뒤\n- 다음');
        expect(muya.getState()).toEqual(boot(saved).getState());
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(saved);
    });

    it.each(['Delete', 'Backspace'])('applies pending code indentation on a paragraph join via %s', (key) => {
        const muya = boot('앞\n\n&nbsp;\n\n텍스트\n\n뒤');
        muya.options.tabSize = 4;
        press(muya, 'Tab', 1);
        const before = muya.getState();
        press(muya, key, key === 'Delete' ? 1 : 2, key === 'Delete');
        const saved = muya.getMarkdown(true);
        expect(saved).toBe('앞\n\n    텍스트\n\n뒤');
        expect(muya.getState()).toEqual(boot(saved).getState());
        const focus = muya.editor.selection.getTextSelection()!.focus;
        expect(focus.block.text).toBe('텍스트');
        expect(focus.offset).toBe(0);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(saved);
    });

    it.each(blocks)('does not pull %j into a preceding paragraph', (md) => {
        const muya = boot(`앞\n\n${md}\n\n뒤`);
        const before = muya.getState();
        expect(before).toHaveLength(3);
        press(muya, 'Delete', 0, true);
        expect(muya.getState()).toEqual(before);
    });

    it.each([
        '```js\ncode\n```',
        '```\n\n```',
        '    code',
        '| A | B |\n| --- | --- |\n| C | D |',
        '$$\nx + y\n$$',
        '---',
        '> ```\n> code\n> ```',
    ])('keeps a paragraph separate after %j', (md) => {
        const muya = boot(`${md}\n\n뒤`);
        const before = muya.getState();
        press(muya, 'Delete', 0, true);
        press(muya, 'Backspace', 1);
        expect(muya.getState()).toEqual(before);
    });

    it.each([
        ['- 하나\n  - 둘\n- 셋\n- 넷\n- 이건 루즈', '이건 루즈'],
        ['- 하나\n  - 둘', '둘'],
        ['1. 순서', '순서'],
        ['- [x] 체크', '체크'],
        ['> 인용', '인용'],
        ['> - 목록', '목록'],
        ['## 제목', '제목'],
        ['## 제목 ##', '제목'],
        ['제목\n===', '제목'],
    ])('joins a following paragraph into %j from either side', (md, tail) => {
        for (const key of ['Delete', 'Backspace']) {
            const source = `${md}\n\n빈 문단\n\n그대로`;
            const muya = boot(source);
            press(muya, key, key === 'Delete' ? 0 : 1, key === 'Delete');
            const expected = `${md.replace(tail, `${tail}빈 문단`)}\n\n그대로`;
            expect(muya.getMarkdown(true)).toBe(expected);
            const focus = muya.editor.selection.getTextSelection()!.focus;
            expect(focus.block.text.slice(focus.offset)).toMatch(/^빈 문단/);
            muya.undo();
            expect(muya.getMarkdown(true)).toBe(source);
            muya.redo();
            expect(muya.getMarkdown(true)).toBe(expected);
            const state = muya.getState();
            muya.setContent(expected);
            expect(muya.getState()).toEqual(state);
        }
    });

    it.each(['Delete', 'Backspace'])('preserves hard breaks when joining into a heading with %s', (key) => {
        const muya = boot('## 제목 ##\n\n첫째  \n둘째');
        press(muya, key, key === 'Delete' ? 0 : 1, key === 'Delete');
        expect(muya.getMarkdown(true)).toBe('## 제목첫째<br/>둘째 ##');
    });

    it.each(blocks)('removes an empty paragraph after %j', (md) => {
        for (const key of ['Delete', 'Backspace']) {
            const muya = boot(`${md}\n\n&nbsp;\n\n뒤`);
            const before = muya.getState();
            press(muya, key, key === 'Delete' ? 0 : 1, true);
            expect(muya.getState()).toEqual([before[0], before[2]]);
        }
    });

    it('removes one blank at the visible heading start and keeps the heading level', () => {
        const muya = boot('&nbsp;\n\n&nbsp;\n\n## 제목\n\n- 하나\n  - 둘');
        const before = muya.getState();
        press(muya, 'Backspace', 2, false, 3);
        expect(muya.getState()).toEqual(before.slice(1));
        press(muya, 'Delete', 0);
        expect(muya.getState()).toEqual(before.slice(2));
    });

    it.each(['Delete', 'Backspace'])('still joins ordinary paragraphs with %s', (key) => {
        const muya = boot('앞\n\n뒤');
        press(muya, key, key === 'Delete' ? 0 : 1, key === 'Delete');
        expect(muya.getMarkdown(true)).toBe('앞뒤');
    });

    it('keeps individual undo steps for successive blank removals', () => {
        const muya = boot('&nbsp;\n\n&nbsp;\n\n## 제목');
        const before = muya.getState();
        press(muya, 'Delete', 0);
        press(muya, 'Delete', 0);
        muya.undo();
        expect(muya.getState()).toEqual(before.slice(1));
        muya.undo();
        expect(muya.getState()).toEqual(before);
    });

    it('keeps heading demotion when no blank precedes it', () => {
        const muya = boot('앞\n\n## 제목');
        press(muya, 'Backspace', 1);
        expect(muya.getMarkdown(true)).toBe('앞\n\n제목');
    });

    it('still joins items inside one list', () => {
        const muya = boot('- 하나\n- 둘\n  - 셋');
        const block = caret(muya, 2);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- 하나둘\n  - 셋');
    });
});

describe('inline code in regenerated GitHub lists', () => {
    it.each(['', '   '])('does not let a closing code span become a fence after indent removal (%j)', (extra) => {
        const indent = `      ${extra}`;
        const source = `- A\n${indent}\`\`\`\n${indent}B\n${indent}\`\`\`\n  3. C\n- D\n`;
        const muya = boot(source);
        expect(muya.getMarkdown(true)).toBe(source);
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;
        last.text += 'x';
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).toContain('Dx');
        muya.setContent(saved);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        expect(first.text).toContain('3. C');
        expect(first.text).toContain('```');
        expect(first.nextContentInContext()?.text).toBe('Dx');
    });

    it.each([
        '* Z\n* A\n  9) B\n      ```\n      F\n      ```\n  11) G\n',
        '* Z\n* A\n  9) B\n         * D\n\n         * \n      10) H\n          ```\n          F\n          ```\n      11) G\n          - [ ] I\n  12) J\n',
    ])('keeps the text after a closing span when regenerating %j', (source) => {
        const muya = boot(source);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        first.text += 'x';
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).not.toContain('&nbsp;');
        muya.setContent(saved);
        const text = [];
        for (let block = muya.editor.scrollPage!.firstContentInDescendant(); block; block = block.nextContentInContext() ?? null) {
            if (block.blockName === 'paragraph.content')
                text.push(block.text);
        }
        expect(text.join('')).toContain('G');
    });
});

describe('source preservation at changed list boundaries', () => {
    it.each(['- ', '* ', '9) '])('keeps the paragraph outside a newly filled %j item', (marker) => {
        const source = `${marker}\n\n${' '.repeat(marker.length)}outside\nwrapped\n`;
        const muya = boot(source);
        expect(muya.getState()).toHaveLength(2);
        expect(muya.getMarkdown(true)).toBe(source);
        muya.editor.scrollPage!.firstContentInDescendant()!.text = 'label';
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(`${marker}label\n\noutside\nwrapped\n`);
        expect(boot(saved).getState()[1]).toMatchObject({ name: 'paragraph', text: 'outside wrapped' });
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each(['  title\n-', '  ## title'])('keeps an indented heading outside a filled list for %j', (heading) => {
        const source = `- \n\n${heading}\n`;
        const muya = boot(source);
        const before = muya.getState()[1].name;
        expect(before).toMatch(/heading$/);
        expect(muya.getMarkdown(true)).toBe(source);
        muya.editor.scrollPage!.firstContentInDescendant()!.text = 'label';
        muya.flush();
        expect(boot(muya.getMarkdown(true)).getState()[1]?.name).toBe(before);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('retains the original indent at an untouched boundary', () => {
        const source = '- \n\n  outside\n\nend\n';
        const muya = boot(source);
        muya.editor.scrollPage!.lastContentInDescendant()!.text = 'edited';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(source.replace('end', 'edited'));
    });
});
