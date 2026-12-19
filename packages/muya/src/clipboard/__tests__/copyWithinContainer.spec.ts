// @vitest-environment happy-dom

import type Content from '../../block/base/content';
import type { Muya } from '../../muya';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Muya as MuyaClass } from '../../muya';
import { SelectionDirection } from '../../selection/types';

// Copying a multi-leaf selection that stays inside a single list or block-quote
// must truncate both boundary items to the caret, not carry whole items / the
// whole quote. Regression: `collectSameOutMostBlockState` pushed the whole
// block-quote and sliced list items by index without truncating their text.

vi.mock('../../utils/prism/index', () => ({
    default: {},
    walkTokens: () => null,
    loadedLanguages: new Set(),
    transformAliasToOrigin: (s: string) => s,
    loadLanguage: () => null,
    search: () => [],
}));

const bootedHosts: HTMLElement[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new MuyaClass(host, { markdown } as ConstructorParameters<typeof MuyaClass>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function stubCrossSelection(
    muya: Muya,
    anchorBlock: Content,
    anchorOffset: number,
    focusBlock: Content,
    focusOffset: number,
    direction = SelectionDirection.FORWARD,
) {
    const anchorPath = anchorBlock.path;
    const focusPath = focusBlock.path;
    muya.editor.selection.getTextSelection = () => ({
        anchor: { offset: anchorOffset, block: anchorBlock, path: anchorPath },
        focus: { offset: focusOffset, block: focusBlock, path: focusPath },
        isCollapsed: false,
        isSelectionInSameBlock: false,
        direction,

    });
}

describe('copy within a single list', () => {
    it('truncates both boundary items and keeps fully-selected middle items', () => {
        const muya = bootMuya('- one\n- two\n- three\n');
        const scrollPage = muya.editor.scrollPage!;

        const oneContent = scrollPage.firstContentInDescendant()!;
        const threeContent = scrollPage.lastContentInDescendant()!;

        // after "o" in "one" to after "th" in "three"
        stubCrossSelection(muya, oneContent, 1, threeContent, 2);

        const { text } = muya.editor.clipboard.getClipboardData();

        expect(text).toBe('- ne\n- two\n- th\n');
    });
});

describe('copy within a single block-quote', () => {
    it('truncates both boundary paragraphs, not the whole quote', () => {
        const muya = bootMuya('> alpha\n>\n> beta\n');
        const scrollPage = muya.editor.scrollPage!;

        const alphaContent = scrollPage.firstContentInDescendant()!;
        const betaContent = scrollPage.lastContentInDescendant()!;

        // after "al" in "alpha" to after "be" in "beta"
        stubCrossSelection(muya, alphaContent, 2, betaContent, 2);

        const { text } = muya.editor.clipboard.getClipboardData();

        expect(text).toBe('> pha\n>\n> be\n');
    });
});

describe('reverse container selection (#5753)', () => {
    it.each([
        '- alpha\n- beta\n',
        '* alpha\n* beta\n',
        '1. alpha\n2. beta\n',
        '- [ ] alpha\n- [x] beta\n',
        '- alpha\n  - nested\n- beta\n',
        '> alpha\n>\n> beta\n',
    ])('copies the same text and HTML in both directions: %s', (markdown) => {
        const muya = bootMuya(markdown);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(muya, first, 0, last, last.text.length);
        const forward = muya.editor.clipboard.getClipboardData();
        expect(forward.text).toBe(markdown);
        expect(forward.html).toContain('alpha');
        expect(forward.html).toContain('beta');

        stubCrossSelection(muya, last, last.text.length, first, 0, SelectionDirection.BACKWARD);
        expect(muya.editor.clipboard.getClipboardData()).toEqual(forward);
    });

    it('truncates reversed endpoints and preserves intervening items', () => {
        const muya = bootMuya('- one\n- two\n- three\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(muya, last, 2, first, 1, SelectionDirection.BACKWARD);

        expect(muya.editor.clipboard.getClipboardData().text).toBe('- ne\n- two\n- th\n');
    });
});

describe('reverse selection across outermost blocks', () => {
    it('copies partial endpoints and the intervening list in document order', () => {
        const muya = bootMuya('alpha\n\n- middle\n\nbeta\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        const last = muya.editor.scrollPage!.lastContentInDescendant()!;

        stubCrossSelection(muya, last, 2, first, 2, SelectionDirection.BACKWARD);

        expect(muya.editor.clipboard.getClipboardData().text).toBe('pha\n\n- middle\n\nbe\n');
    });
});

describe('nested list replacements', () => {
    it('copies sibling items relative to their containing list', () => {
        const muya = bootMuya('- P\n  - a\n  - b\n- Q\n');
        const a = muya.editor.scrollPage!.firstContentInDescendant()!.nextContentInContext()!;
        stubCrossSelection(muya, a, 0, a.nextContentInContext()!, 1);
        expect(muya.editor.clipboard.getClipboardData().text).toBe('- a\n- b\n');
    });

    it.each([false, true])('moves surviving children with the joined paragraph (reverse %s)', (reverse) => {
        const muya = bootMuya('- A\n- B\n  - C\n- D\n');
        const a = muya.editor.scrollPage!.firstContentInDescendant()!;
        const b = a.nextContentInContext()!;
        if (reverse)
            stubCrossSelection(muya, b, 0, a, 1, SelectionDirection.BACKWARD);
        else
            stubCrossSelection(muya, a, 1, b, 0);
        muya.editor.clipboard.cutHandler();
        expect(muya.getMarkdown()).toBe('- AB\n  - C\n- D\n');
    });
});

it('joins the end item into a deeper start item with all surviving children', () => {
    const muya = bootMuya('- P\n  - A\n- B\n  - C\n  - D\n- Q\n');
    const a = muya.editor.scrollPage!.firstContentInDescendant()!.nextContentInContext()!;
    stubCrossSelection(muya, a, 1, a.nextContentInContext()!, 0);
    muya.editor.clipboard.cutHandler();
    expect(muya.getMarkdown()).toBe('- P\n  - AB\n    - C\n    - D\n- Q\n');
});

describe('text selections across nested tables', () => {
    it.each(['- label\n  ', '> label\n> '])('keeps a rectangular table inside %s', (prefix) => {
        const indent = prefix.slice(prefix.indexOf('\n') + 1);
        const table = ['| aa | bb |', '| --- | --- |', '| cc | dd |'].join(`\n${indent}`);
        const muya = bootMuya(`${prefix}${table}\n`);
        const label = muya.editor.scrollPage!.firstContentInDescendant()!;
        const aa = label.nextContentInContext()!;
        const bb = aa.nextContentInContext()!;
        const cc = bb.nextContentInContext()!;
        expect([aa.text, bb.text, cc.text]).toEqual(['aa', 'bb', 'cc']);

        stubCrossSelection(muya, aa, 0, label, 1, SelectionDirection.BACKWARD);
        expect(muya.editor.clipboard.getClipboardData().text).toContain('dd');

        stubCrossSelection(muya, bb, 1, cc, 0);
        const { text } = muya.editor.clipboard.getClipboardData();
        expect(text.match(/aa|bb|cc|dd/g)).toEqual(['aa', 'bb', 'cc', 'dd']);
        expect(text).not.toContain('label');
    });
});
