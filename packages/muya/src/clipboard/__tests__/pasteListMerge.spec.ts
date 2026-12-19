// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { createTextSelectionState } from '../../selection/state';
import { SelectionDirection } from '../../selection/types';
import { cutListRange, pasteListRange } from '../listRange';

// muyajs `pasteCtrl` list MERGE: pasting a same-type, same-marker list into a
// list item merges the first pasted item inline into the current item, appends
// the remaining pasted items to the list, and reconciles loose/tight.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

vi.mock('../../utils/paste', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../utils/paste')>();
    return { ...actual, normalizePastedHTML: async (html: string) => html };
});

const bootedHosts: HTMLElement[] = [];
let hadVersion = false;
let originalVersion: string | undefined;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string, githubFormatting = false): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown, githubFormatting, githubParagraphBreaks: githubFormatting } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function contentBlocks(muya: Muya): Content[] {
    const out: Content[] = [];
    let c: Content | null = muya.editor.scrollPage!.firstContentInDescendant();
    while (c) {
        out.push(c);
        c = c.nextContentInContext() ?? null;
    }
    return out;
}

function pasteEvent(text: string) {
    return {
        preventDefault() {},
        stopPropagation() {},
        clipboardData: { getData: (t: string) => (t === 'text/plain' ? text : ''), files: [], items: [] },
    } as unknown as ClipboardEvent;
}

async function paste(muya: Muya, block: Content, start: number, end: number, text: string): Promise<string> {
    const path = block.path;
    muya.editor.selection.getTextSelection = () => ({
        anchor: { offset: start, block, path },
        focus: { offset: end, block, path },
        isCollapsed: start === end,
        isSelectionInSameBlock: true,
        direction: SelectionDirection.FORWARD,

    });
    await muya.editor.clipboard.pasteHandler(pasteEvent(text), text, '');
    await new Promise(r => setTimeout(r, 40));
    return muya.getMarkdown();
}

describe('paste — same-type list merges into the enclosing list (A5, muyajs parity)', () => {
    it('merges the first pasted item inline and appends the rest', async () => {
        const muya = bootMuya('- a\n');
        const block = contentBlocks(muya)[0]; // list-item paragraph 'a'
        expect(await paste(muya, block, 1, 1, '- x\n- y')).toBe('- ax\n- y\n');
    });

    it('does NOT fold the first item for a task list — appends all (muyajs parity)', async () => {
        const muya = bootMuya('- [ ] a\n');
        const block = contentBlocks(muya)[0]; // task-list-item content 'a'
        // muyajs never inline-folds a task item; 'a' stays, x and y are new items.
        expect(await paste(muya, block, 1, 1, '- [ ] x\n- [ ] y')).toBe(
            '- [ ] a\n- [ ] x\n- [ ] y\n',
        );
    });

    it('reconciles tight + loose into a loose list', async () => {
        const muya = bootMuya('- a\n');
        const block = contentBlocks(muya)[0];
        // a loose pasted list (blank line between items)
        expect(await paste(muya, block, 1, 1, '- x\n\n- y')).toBe('- ax\n\n- y\n');
    });

    it('does not merge when the bullet marker differs', async () => {
        const muya = bootMuya('- a\n');
        const block = contentBlocks(muya)[0];
        const md = await paste(muya, block, 1, 1, '* x');
        expect(md).not.toContain('- ax');
    });

    it('merges into the cursor paragraph of a loose item, not the first paragraph', async () => {
        // Loose item with two paragraphs; cursor in the SECOND ("second"@2).
        const muya = bootMuya('- a\n\n  second\n');
        const blocks = contentBlocks(muya);
        const second = blocks.find(b => b.text === 'second')!;
        // 'a' must survive; 'second'@2 -> 'se' + 'x', tail 'cond' sews to 'y'.
        expect(await paste(muya, second, 2, 2, '- x\n- y')).toBe('- a\n\n  sex\n\n- ycond\n');
    });

    it('places the caret after the folded text on a single-item merge', async () => {
        const muya = bootMuya('- abc\n');
        const block = contentBlocks(muya)[0];
        await paste(muya, block, 3, 3, '- X'); // end of 'abc'
        const { selection } = muya.editor;
        expect(muya.editor.activeContentBlock?.text).toBe('abcX');
        expect(selection.anchor?.offset).toBe(4);
        expect(selection.focus?.offset).toBe(4);
    });

    // #3549 — pasting into a non-last item must keep the pasted items in order
    // right after the anchor item, not append them to the end of the list.
    it('inserts pasted items after the anchor item, not at the list end', async () => {
        const muya = bootMuya('- Item A\n- \n- Item B\n');
        const empty = contentBlocks(muya).find(b => b.text === '')!;
        expect(await paste(muya, empty, 0, 0, '- Item 1\n- Item 2\n- Item 3')).toBe(
            '- Item A\n- Item 1\n- Item 2\n- Item 3\n- Item B\n',
        );
    });

    it('keeps order for an ordered list pasted into the middle', async () => {
        const muya = bootMuya('1. A\n2. \n3. B\n');
        const empty = contentBlocks(muya).find(b => b.text === '')!;
        expect(await paste(muya, empty, 0, 0, '1. one\n2. two')).toBe(
            '1. A\n2. one\n3. two\n4. B\n',
        );
    });
});

describe('github list paste', () => {
    it('keeps text pasted after Tab between two lists outside both lists', async () => {
        const muya = bootMuya('- 앞\n\n&nbsp;\n\n- 뒤\n', true);
        const gap = contentBlocks(muya)[1];
        gap.text = '    ';
        muya.flush();
        const saved = await paste(muya, gap, 4, 4, '붙임');
        expect(saved).toBe('- 앞\n\n```\n붙임\n```\n\n- 뒤\n');
        expect(muya.getState().map(block => block.name)).toEqual(['bullet-list', 'code-block', 'bullet-list']);
    });

    it('keeps pasted numbers nested when inserted before the first character of a task', async () => {
        const raw = '- [x] parent\n\n- [ ] next\n';
        const muya = bootMuya(raw, true);
        const expected = '- [x] &nbsp;\n  1. one\n  2. twoparent\n- [ ] next\n';
        expect(await paste(muya, contentBlocks(muya)[0], 0, 0, '1. one\n2. two')).toBe(expected);
        expect(muya.editor.jsonState.markdownToState(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it('omits an unselected ancestor in plain text and preserves the destination parent checkbox', () => {
        const source = '- [x] Parent\n  - [ ] A\n  - [x] B\n- [ ] C\n';
        const muya = bootMuya(source, true);
        const [parent, a, b, c] = contentBlocks(muya);
        const selection = {
            anchor: { offset: 0, block: b, path: b.path },
            focus: { offset: 1, block: c, path: c.path },
            isCollapsed: false,
            isSelectionInSameBlock: false,
            direction: SelectionDirection.FORWARD,
        };
        muya.editor.selection.getTextSelection = () => selection;
        const copied = muya.editor.clipboard.getClipboardData();
        expect(copied.text).toBe('- [x] B\n- [ ] C\n');
        const target = bootMuya('- [ ] Top\n  - [ ] X\n  - [ ] Y\n- [x] Z\n', true);
        const [, , y, z] = contentBlocks(target);
        target.transact(() => {
            expect(pasteListRange(target.editor.clipboard, {
                ...selection,
                anchor: { offset: 0, block: y, path: y.path },
                focus: { offset: 1, block: z, path: z.path },
            }, copied.states!)).toBe(true);
        });
        expect(target.getMarkdown()).toBe('- [ ] Top\n  - [ ] X\n  - [x] B\n- [ ] C\n');
        expect(parent.text).toBe('Parent');
        expect(a.text).toBe('A');
        target.undo();
        expect(target.getMarkdown()).toBe('- [ ] Top\n  - [ ] X\n  - [ ] Y\n- [x] Z\n');
    });

    it.each([
        ['copy', '- 앞\n  - 가나\n\n중간\n\n1. 다라\n   - 자식\n2. 뒤\n\n끝\n'],
        ['cut', '- 앞\n  - 가나\n\n중간\n\n1. 다라\n   - 자식\n2. 뒤\n\n끝\n'],
        ['copy', '> 앞\n>\n> 가나\n\n중간\n\n- 다라\n  - 자식\n- 뒤\n'],
        ['cut', '- 앞\n- 가나\n\n중간\n\n> 다라\n>\n> 뒤\n'],
        ['copy', '앞\n\n가나\n\n중간\n\n- 다라\n  - 자식\n- 뒤\n'],
        ['cut', '- [ ] 앞\n- [x] 가나\n\n중간\n\n다라\n\n뒤\n'],
    ])('preserves both open edges on %s and paste of %j', async (mode, raw) => {
        const muya = bootMuya(raw, true);
        const { selection, clipboard } = muya.editor;
        const [, left, , right] = contentBlocks(muya);
        selection.setSelection(createTextSelectionState(
            { block: right, offset: 1, path: right.path },
            { block: left, offset: 1, path: left.path },
        ));
        const data = new Map<string, string>();
        const event = pasteEvent('');
        Object.assign(event.clipboardData!, {
            setData: (key: string, value: string) => data.set(key, value),
            getData: (key: string) => data.get(key) ?? '',
        });
        clipboard.copyHandler(event);
        if (mode === 'cut')
            cutListRange(clipboard);
        const beforePaste = muya.getMarkdown();
        await clipboard.pasteHandler(event);
        expect(muya.getMarkdown()).toBe(raw);
        const caret = selection.getTextSelection()!;
        expect(caret.anchor.block.text).toBe('다라');
        expect(caret.anchor.offset).toBe(1);
        if (mode === 'cut') {
            muya.undo();
            expect(muya.getMarkdown()).toBe(beforePaste);
            muya.redo();
            expect(muya.getMarkdown()).toBe(raw);
        }
    });

    it('keeps empty boundary paragraphs private when copying between two line ends', () => {
        const muya = bootMuya('처음\n\n- 선택\n  - 자식\n\n끝\n', true);
        const [left, , , right] = contentBlocks(muya);
        muya.editor.selection.setSelection(createTextSelectionState(
            { block: left, offset: 2, path: left.path },
            { block: right, offset: 0, path: right.path },
        ));
        const { text, states } = muya.editor.clipboard.getClipboardData();
        expect(text).toBe('- 선택\n  - 자식\n');
        expect(states?.map(block => block.name)).toEqual(['paragraph', 'bullet-list', 'paragraph']);
        expect(states?.[0]).toEqual({ name: 'paragraph', text: '' });
        expect(states?.[2]).toEqual({ name: 'paragraph', text: '' });
    });

    it('uses destination spacing when the incoming list is loose', async () => {
        const muya = bootMuya('- a\n- b\n', true);
        const block = contentBlocks(muya)[0];
        expect(await paste(muya, block, 1, 1, '- x\n\n- y')).toBe('- ax\n- y\n- b\n');
    });

    it('replaces a task label with sibling bullets and keeps its children with the suffix', async () => {
        const muya = bootMuya('- [ ] a\n- [x] b\n  - child\n- [ ] c\n', true);
        const block = contentBlocks(muya)[1];
        const result = await paste(muya, block, 0, 1, '- x\n- y');
        expect(result).toBe('- [ ] a\n- x\n- y\n  - child\n- [ ] c\n');
        expect(muya.editor.activeContentBlock?.text).toBe('y');
    });

    it('replaces a whole task list with a numbered list', async () => {
        const muya = bootMuya('- [x] a\n', true);
        const result = await paste(muya, contentBlocks(muya)[0], 0, 1, '1. x\n2. y');
        expect(result).toBe('1. x\n2. y\n');
    });

    it('keeps children with the original suffix when pasting at the start', async () => {
        const muya = bootMuya('- A\n- B\n  - C\n- D\n', true);
        const block = contentBlocks(muya)[1];
        expect(await paste(muya, block, 0, 0, '- X\n- Y')).toBe('- A\n- X\n- YB\n  - C\n- D\n');
    });
});

describe('task paste across a range', () => {
    it.each([false, true])('keeps the unselected children after the pasted tasks (reverse %s)', async (reverse) => {
        const source = '- [x] A\n- [ ] BC\n  - child\n- [ ] D\n';
        const muya = bootMuya(source, true);
        const [a, b] = contentBlocks(muya);
        const start = { block: a, offset: 1, path: a.path };
        const end = { block: b, offset: 1, path: b.path };
        muya.editor.selection.setSelection(createTextSelectionState(reverse ? end : start, reverse ? start : end));
        const incoming = '- [ ] X\n- [x] Y';
        await muya.editor.clipboard.pasteHandler(pasteEvent(incoming), incoming, '');
        const expected = '- [x] A\n- [ ] X\n- [x] YC\n  - child\n- [ ] D\n';
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.editor.activeContentBlock?.text).toBe('YC');
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(1);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });
});
