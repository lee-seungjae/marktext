// @vitest-environment happy-dom
import type Format from '../block/base/format';
import type Parent from '../block/base/parent';
import type TaskListCheckbox from '../block/gfm/taskListCheckbox';
import type { IBulletListState, IOrderListState, ITaskListState } from '../state/types';
import * as json1 from 'ot-json1';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScrollPage } from '../block/scrollPage';
import { Muya } from '../muya';
import { SelectionDirection, SelectionType } from '../selection/types';
import { asDoc } from '../state';
import { MarkdownToState } from '../state/markdownToState';
import ExportMarkdown from '../state/stateToMarkdown';
import { ChangeSource } from '../types';

type TList = IBulletListState | IOrderListState | ITaskListState;
const instances: Muya[] = [];

beforeEach(() => {
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    for (const muya of instances.splice(0)) {
        muya.destroy();
        muya.domNode.remove();
    }
    document.getSelection()?.removeAllRanges();
    vi.restoreAllMocks();
});

function boot(markdown: string, preferLooseListItem = false, fancyLists = false, githubFormatting = false) {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, preferLooseListItem, fancyLists, githubFormatting, githubParagraphBreaks: githubFormatting });
    instances.push(muya);
    muya.init();
    return muya;
}

function expectLoose(muya: Muya, loose: boolean) {
    expect((muya.getState()[0] as TList).meta.loose).toBe(loose);
    expect(muya.domNode.querySelector('ul, ol')!.classList.contains('mu-tight-list')).toBe(!loose);
    const reopened = new MarkdownToState().generate(muya.getMarkdown());
    expect((reopened[0] as TList).meta.loose).toBe(loose);
}

function parentAt(muya: Muya, path: (string | number)[]): Parent {
    const block = muya.editor.scrollPage!.queryBlock(path);
    if (!block?.isParent())
        throw new Error('Expected a parent block');
    return block;
}

describe('list looseness across editing and history', () => {
    it('accounts for fancy-list separators when normalizing a containing item', () => {
        const muya = boot('- parent\n  a. x\n', false, true);
        const before = muya.getState();
        const owner = parentAt(muya, [0, 'children', 0]);
        const [nested] = new MarkdownToState({ fancyLists: true }).generate('i. y\n');
        muya.transact(() => {
            owner.append(ScrollPage.loadBlock(nested.name).create(muya, nested), ChangeSource.User);
        });
        muya.flush();
        expect((muya.getState()[0] as TList).meta.loose).toBe(true);
        const markdown = muya.getMarkdown();
        expect(markdown).toContain('\n  <!-- -->\n');
        const reopened = new MarkdownToState({ fancyLists: true }).generate(markdown);
        expect((reopened[0] as TList).meta.loose).toBe(true);
        expect(new ExportMarkdown({ fancyLists: true }).generate(reopened)).toBe(markdown);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.getMarkdown()).toBe(markdown);
    });

    it('does not export or reparse a nested task list when a checkbox is toggled', () => {
        const muya = boot('- [ ] a\n  - nested\n- [ ] b\n');
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        const serialize = vi.spyOn(ExportMarkdown.prototype, 'generate');
        const checkbox = parentAt(muya, [0, 'children', 1]).attachments.head as TaskListCheckbox;
        checkbox.update(true, ChangeSource.User);
        muya.flush();
        expect((muya.getState()[0] as ITaskListState).children[1].meta.checked).toBe(true);
        expect(parse).not.toHaveBeenCalled();
        expect(serialize).not.toHaveBeenCalled();
        expectLoose(muya, false);
        muya.undo();
        expect((muya.getState()[0] as ITaskListState).children[1].meta.checked).toBe(false);
        expect(parentAt(muya, [0, 'children', 1]).getState()).toEqual((muya.getState()[0] as ITaskListState).children[1]);
        expect((checkbox.domNode as HTMLInputElement).checked).toBe(false);
        muya.redo();
        expect((checkbox.domNode as HTMLInputElement).checked).toBe(true);
    });

    it.each([
        '- a\n- c\n',
        '1. a\n2. c\n',
        '- [ ] a\n- [x] c\n',
        '1. [ ] a\n2. [x] c\n',
    ])('inserts a paragraph and restores tightness with one undo: %s', (markdown) => {
        const muya = boot(markdown);
        const before = muya.getState();
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after', 'b');
        muya.flush();

        expectLoose(muya, true);
        const after = muya.getState();
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expectLoose(muya, false);
        muya.redo();
        expect(muya.getState()).toEqual(after);
        expectLoose(muya, true);
    });

    it('normal Enter stays tight, while joining items into two paragraphs becomes loose', () => {
        const muya = boot('- a\n- c\n');
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(1, 1, true);
        first.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        muya.flush();
        expectLoose(muya, false);
        muya.editor.history.cutoff();

        const empty = muya.editor.selection.anchorBlock!;
        empty.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        const second = muya.editor.selection.anchorBlock!;
        second.text = 'b';
        muya.flush();
        expectLoose(muya, true);
        muya.undo();
        expectLoose(muya, false);
        muya.redo();
        expectLoose(muya, true);
    });

    it('rechecks a new paragraph when typing starts in a later transaction', () => {
        const muya = boot('- a\n- c\n');
        parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after');
        muya.flush();
        expectLoose(muya, false);
        const beforeTyping = muya.getState();
        muya.editor.history.cutoff();
        const second = parentAt(muya, [0, 'children', 1, 'children', 1]).firstContentInDescendant()!;
        second.text = 'b';
        muya.flush();
        expectLoose(muya, true);
        muya.undo();
        expect(muya.getState()).toEqual(beforeTyping);
        expectLoose(muya, false);
        muya.redo();
        expectLoose(muya, true);
    });

    it('normalizes an API operation and includes its metadata in the same history entry', () => {
        const muya = boot('- a\n- c\n');
        const before = muya.getState();
        muya.editor.updateContents(
            json1.insertOp([0, 'children', 0, 'children', 1], asDoc({ name: 'paragraph', text: 'b' })),
            null,
            ChangeSource.User,
        );
        expectLoose(muya, true);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expectLoose(muya, false);
        muya.redo();
        expectLoose(muya, true);
    });

    it('keeps a fenced code insertion tight', () => {
        const muya = boot('- a\n- c\n');
        muya.editor.updateContents(
            json1.insertOp([0, 'children', 0, 'children', 1], asDoc({
                name: 'code-block',
                meta: { type: 'fenced', lang: '' },
                text: 'x',
            })),
            null,
            ChangeSource.User,
        );
        expectLoose(muya, false);
    });

    it.each([
        '- a\n- [ ] task\n- end\n',
        '1. a\n2. [ ] task\n3. end\n',
    ])('promotes every run of a mixed plain and task list: %s', (markdown) => {
        const muya = boot(markdown);
        const before = muya.getState();
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after', 'b');
        muya.flush();
        expect(muya.getState().map(state => (state as TList).meta.loose)).toEqual([true, true, true]);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
        muya.redo();
        expect(muya.getState().map(state => (state as TList).meta.loose)).toEqual([true, true, true]);
    });

    it('updates newly adjacent logical lists when their separating paragraph is removed', () => {
        const muya = boot('- a\n\n- b\n\nseparator\n\n- c\n- d\n');
        const before = muya.getState();
        muya.editor.updateContents(json1.removeOp([1]), null, ChangeSource.User);
        expect(muya.getState().map(state => (state as TList).meta.loose)).toEqual([true, true]);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(1);
    });

    it('reconciles surrounding lists when typing converts a paragraph to a loose list (#831)', () => {
        const muya = boot('- a\n- b\n\n-zar\n\n- c\n- d\n', true);
        const before = muya.getState();
        const content = parentAt(muya, [1]).firstContentInDescendant()! as Format;
        content.setCursor(1, 1, true);
        content.text = '- zar';
        content.checkInlineUpdate();
        muya.flush();
        expect(muya.getState().every(state => (state as TList).meta.loose)).toBe(true);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        expect((new MarkdownToState().generate(muya.getMarkdown())[0] as TList).meta.loose).toBe(true);
        muya.undo();
        expect(muya.getState()).toEqual(before);
    });

    it.each([
        ['- a\n- b\n- c\n', false],
        ['- a\n\n- b\n\n- c\n', true],
        ['1. a\n2. b\n3. c\n', false],
        ['1. a\n\n2. b\n\n3. c\n', true],
    ] as const)('inherits existing spacing when converting an item to a task: %s', (markdown, loose) => {
        const muya = boot(markdown, !loose);
        const before = muya.getState();
        const content = parentAt(muya, [0, 'children', 1]).firstContentInDescendant()! as Format;
        content.setCursor(1, 1, true);
        content.text = '[ ] b';
        content.checkInlineUpdate();
        muya.flush();
        const states = muya.getState();
        expect(states.map(state => (state as TList).meta.loose)).toEqual([loose, loose, loose]);
        const reopened = new MarkdownToState().generate(muya.getMarkdown());
        const spacing = (list: TList) => ({ name: list.name, loose: list.meta.loose });
        expect((reopened as TList[]).map(spacing)).toEqual((states as TList[]).map(spacing));
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(loose ? 0 : 3);
        muya.undo();
        expect(muya.getState()).toEqual(before);
    });

    it('keeps lists with different markers independent', () => {
        const muya = boot('- a\n- c\n\n* other\n* end\n');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after', 'b');
        muya.flush();
        expect(muya.getState().map(state => (state as TList).meta.loose)).toEqual([true, false]);
        expect(new MarkdownToState().generate(muya.getMarkdown())).toEqual(muya.getState());
    });

    it('does not promote an outer list when only its nested list needs loose spacing', () => {
        const muya = boot('- outer\n  - a\n  - c\n- end\n');
        const nested = parentAt(muya, [0, 'children', 0, 'children', 1]);
        nested.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after', 'b');
        muya.flush();
        const outer = muya.getState()[0] as TList;
        const inner = outer.children[0].children[1] as TList;
        expect(outer.meta.loose).toBe(false);
        expect(inner.meta.loose).toBe(true);
        expect(new MarkdownToState().generate(muya.getMarkdown())).toEqual(muya.getState());
    });

    it.each([
        ['- a\n\n- c\n', true],
        ['- a\n  ```\n  x\n  ```\n- c\n', false],
    ] as const)('preserves spacing without parsing ordinary text edits: %s', (markdown, loose) => {
        const muya = boot(markdown);
        const parse = vi.spyOn(MarkdownToState.prototype, 'generate');
        muya.editor.scrollPage!.firstContentInDescendant()!.text = 'changed';
        muya.flush();
        expect(parse).not.toHaveBeenCalled();
        expectLoose(muya, loose);
    });

    it.each([
        [0, '둘', '둘\n\n  - 셋', '둘\n  - 셋'],
        [1, '다섯', '다섯\n  - 여섯', '다섯\n\n  - 여섯'],
    ] as const)('toggles only the nested list in item %i', (index, text, before, after) => {
        const source = '- 하나\n\n  - 둘\n\n  - 셋\n\n- 넷\n\n  - 다섯\n  - 여섯\n';
        const muya = boot(source);
        const list = parentAt(muya, [0, 'children', index, 'children', 1]);
        list.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.updateParagraph('loose-list-item');
        muya.flush();

        const expected = source.replace(before, after);
        expect(muya.getMarkdown()).toBe(expected);
        expect(muya.editor.activeContentBlock?.text).toBe(text);
        expect(muya.editor.selection.anchor?.offset).toBe(1);
        muya.undo();
        expect(muya.getMarkdown()).toBe(source);
        muya.redo();
        expect(muya.getMarkdown()).toBe(expected);
    });

    it('does not let the menu force an unrepresentable tight list', () => {
        const muya = boot('- a\n\n  b\n\n- c\n');
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.updateParagraph('loose-list-item');
        muya.flush();
        expectLoose(muya, true);
    });

    it('applies normalization only after a complete batch of moves', () => {
        const muya = boot('- a\n- c\n');
        const first = parentAt(muya, [0, 'children', 0]);
        const block = parentAt(muya, [0, 'children', 1, 'children', 0]).clone();
        first.append(block, ChangeSource.User);
        block.remove();
        muya.flush();
        expectLoose(muya, false);
    });

    it('toggles every run of a mixed logical list through the menu', () => {
        const muya = boot('- a\n\n- [ ] task\n\n- end\n');
        const before = muya.getState();
        muya.editor.scrollPage!.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.updateParagraph('loose-list-item');
        muya.flush();
        expect(muya.getState().map(state => (state as TList).meta.loose)).toEqual([false, false, false]);
        expect(muya.getMarkdown()).toBe('- a\n- [ ] task\n- end\n');
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(0);
        muya.redo();
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
    });

    it('reconciles looseness after pasting a loose list into a tight list', async () => {
        const muya = boot('- a\n- b\n- c\n');
        const before = muya.getState();
        const block = parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!;
        block.setCursor(1, 1, true);
        const path = block.path;
        const selection = vi.spyOn(muya.editor.selection, 'getTextSelection').mockImplementation(() => ({
            anchor: { offset: 1, block, path },
            focus: { offset: 1, block, path },
            isCollapsed: true,
            isSelectionInSameBlock: true,
            direction: SelectionDirection.FORWARD,

        }));
        const event = {
            preventDefault() {},
            stopPropagation() {},
            clipboardData: { getData: () => '', files: [], items: [] },
        } as unknown as ClipboardEvent;
        await muya.editor.clipboard.pasteHandler(event, '- d\n\n- e\n', '');
        selection.mockRestore();
        muya.flush();
        const states = muya.getState();
        expect(muya.getMarkdown()).toContain('bd');
        expect(muya.getMarkdown()).toContain('e');
        const reopened = new MarkdownToState().generate(muya.getMarkdown());
        expect(reopened).toEqual(states);
        const loose = (states[0] as TList).meta.loose;
        for (const list of states as TList[])
            expect(list.meta.loose).toBe(loose);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(loose ? 0 : states.length);
        muya.undo();
        expect(muya.getState()).toEqual(before);
    });

    it('rechecks boundaries when editing HTML changes its termination rule', () => {
        const muya = boot('- a\n  <!-- x -->\n  body\n- c\n');
        const before = muya.getState();
        const html = muya.editor.scrollPage!.queryBlock([0, 'children', 0, 'children', 1, 'text'])!;
        if (!html.isContent())
            throw new Error('Expected HTML content');
        html.text = '<div>x</div>';
        muya.flush();
        expectLoose(muya, true);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expectLoose(muya, false);
    });
});

describe('compact lists in GitHub documents', () => {
    const open = (source: string) => boot(source, false, false, true);

    it.each(['- ', '1. ', '- [ ] ', '- [x] ', '- parent\n  - '])('keeps indentation in the label of %s', (marker) => {
        const muya = open(`${marker}사아\n`);
        const label = muya.editor.scrollPage!.lastContentInDescendant()! as Format;
        label.text = ' 사아';
        label.setCursor(1, 1, true);
        label.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.editor.selection.getTextSelection()!.focus.block.blockName).toBe('paragraph.content');
        expect(label.text).toMatch(/^ {4,}사아$/);
        label.text = '    가사아';
        label.setCursor(5, 5, true);
        label.checkInlineUpdate();
        muya.flush();
        expect(muya.editor.scrollPage!.lastContentInDescendant() === label).toBe(true);
        expect(label.text).toBe('    가사아');
    });

    it('still converts a separately indented paragraph below the label to code', () => {
        const muya = open('- alpha\n\n  body\n');
        const body = muya.editor.scrollPage!.lastContentInDescendant()! as Format;
        body.text = '    body';
        body.setCursor(4, 4, true);
        body.checkInlineUpdate();
        muya.flush();
        const code = muya.editor.scrollPage!.lastContentInDescendant()!;
        expect(code.blockName).toBe('codeblock.content');
        expect(code.text).toBe('body');
    });

    it('creates a sibling when the label has no children', () => {
        const muya = open('- alpha\n- delta\n');
        const empty = enterAfterAlpha(muya);
        empty.text = 'x';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- alpha\n- x\n- delta\n');
    });

    it.each([
        ['alpha', 5, 3, 'alp'],
        ['alpha', 3, 5, 'alp'],
        ['alpha', 0, 5, ''],
        ['alpha', 5, 0, ''],
    ] as const)('enters the first child after selecting %s from %i to %i', (text, anchor, focus, remaining) => {
        const source = `- ${text}\n  - bravo\n- delta\n`;
        const muya = open(source);
        const label = muya.editor.scrollPage!.firstContentInDescendant()!;
        label.setCursor(anchor, focus, true);
        label.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        muya.flush();
        const empty = muya.editor.selection.getTextSelection()!.focus.block;
        expect(muya.getMarkdown(true)).toBe(`- ${remaining || '&nbsp;'}\n  - &nbsp;\n  - bravo\n- delta\n`);
        empty.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(`- ${remaining || '&nbsp;'}\n  - bravo\n- delta\n`);
        const caret = muya.editor.selection.getTextSelection()!.focus;
        expect(caret.block.text).toBe(remaining);
        expect(caret.offset).toBe(remaining.length);
    });

    const childCases = [
        ['bullet-list', '  - bravo\n    - charlie'],
        ['order-list', '  1. bravo'],
        ['task-list', '  - [x] bravo'],
        ['code-block', '\n      code'],
        ['code-block', '  ```js\n  code\n  ```'],
        ['block-quote', '  > quote'],
        ['table', '  | a | b |\n  | --- | --- |\n  | c | d |'],
        ['atx-heading', '  # heading'],
        ['paragraph', '\n  continuation'],
    ] as const;

    function enterAfterAlpha(muya: Muya) {
        const label = muya.editor.scrollPage!.firstContentInDescendant()!;
        label.setCursor(5, 5, true);
        label.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        muya.flush();
        return muya.editor.selection.getTextSelection()!.focus.block;
    }

    it.each(childCases)('enters the first child before %s in %j and preserves ownership on reload', (kind, child) => {
        const source = `- alpha\n${child}\n- delta\n`;
        const muya = open(source);
        const original = (muya.getState()[0] as TList).children[0].children[1];
        const empty = enterAfterAlpha(muya);
        const nested = parentAt(muya, [0, 'children', 0, 'children', 1]);
        expect(nested.blockName).toBe(kind.endsWith('-list') ? kind : 'bullet-list');
        expect(empty === nested.firstContentInDescendant()).toBe(true);
        expect(empty.text).toBe('');
        for (const text of ['', 'x']) {
            if (text)
                empty.text = text;
            muya.flush();
            const md = muya.getMarkdown(true);
            const reopened = open(md);
            const outer = reopened.getState()[0] as TList;
            expect(outer.children).toHaveLength(2);
            const blocks = outer.children[0].children;
            expect(blocks[0]).toMatchObject({ name: 'paragraph', text: 'alpha' });
            const list = blocks[1] as TList;
            expect(list.name).toBe(nested.blockName);
            expect(list.children[0].children).toEqual([{ name: 'paragraph', text }]);
            if (kind.endsWith('-list')) {
                expect(list.children).toHaveLength(2);
                expect(list.children[1].children[0]).toMatchObject({ text: 'bravo' });
                if (list.name === 'task-list')
                    expect(list.children.map(item => item.meta?.checked)).toEqual([false, true]);
            }
            else {
                expect(list.children).toHaveLength(1);
                if (original.name === 'code-block')
                    expect(blocks[2]).toMatchObject({ name: kind, text: original.text, meta: { lang: original.meta.lang } });
                else
                    expect(blocks[2]).toEqual(original);
            }
            expect(reopened.getMarkdown(true)).toBe(md);
        }
    });

    for (const nested of [false, true]) {
        const position = nested ? 'first nested bullet' : 'sibling';
        it.each(childCases)(`removes a blank ${position} following %s without appending a paragraph: %j`, (kind, child) => {
            const muya = open(`- alpha\n${child}\n${nested ? '  - beta\n' : ''}- delta\n`);
            const next = nested
                ? parentAt(muya, [0, 'children', 0]).lastContentInDescendant()!
                : parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!;
            expect(next.text).toBe(nested ? 'beta' : 'delta');
            next.setCursor(0, 0, true);
            const before = muya.getState();
            for (const key of ['Enter', 'Backspace']) {
                const block = muya.editor.selection.getTextSelection()!.focus.block;
                if (key === 'Backspace')
                    expect(block.text).toBe('');
                block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
                muya.flush();
            }
            expect(muya.getState()).toEqual(before);
            const focus = muya.editor.selection.getTextSelection()!.focus;
            const expected = kind === 'paragraph' ? 'continuation' : nested && kind === 'bullet-list' ? 'bravo' : 'alpha';
            expect(focus.block.text).toBe(expected);
            expect(focus.offset).toBe(expected.length);
        });
    }

    it.each(childCases)('restores the original %s and label caret after Enter then Backspace in %j', (_, child) => {
        const source = `- alpha\n${child}\n- delta\n`;
        const muya = open(source);
        const before = muya.getState();
        const empty = enterAfterAlpha(muya);
        empty.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState()).toEqual(before);
        const focus = muya.editor.selection.getTextSelection()!.focus;
        expect(focus.block.text).toBe('alpha');
        expect(focus.offset).toBe(5);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each([
        '- alpha\n  - bravo\n    - charlie\n- delta\n',
        '1. alpha\n   1. bravo\n2. delta\n',
        '- [x] alpha\n  - [ ] bravo\n- [ ] delta\n',
    ])('restores the label before the child tree after Enter then Backspace in %j', (source) => {
        const muya = open(source);
        const before = muya.getState();
        const label = muya.editor.scrollPage!.firstContentInDescendant()!;
        label.setCursor(5, 5, true);
        for (const key of ['Enter', 'Backspace']) {
            const block = muya.editor.selection.getTextSelection()!.focus.block;
            if (key === 'Backspace')
                expect(block.text).toBe('');
            block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            muya.flush();
        }
        expect(muya.getState()).toEqual(before);
        const focus = muya.editor.selection.getTextSelection()!.focus;
        expect(focus.block.text).toBe('alpha');
        expect(focus.offset).toBe(5);
        expectLoose(muya, false);
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each([
        ['- alpha\n  - \n- charlie\n', '- alpha\n- charlie\n'],
        ['- [x] alpha\n  - [ ] \n- [ ] charlie\n', '- [x] alpha\n- [ ] charlie\n'],
        ['1. alpha\n   1. &nbsp;\n2. charlie\n', '1. alpha\n2. charlie\n'],
        ['- alpha\n  - &nbsp;\n  - next\n- charlie\n', '- alpha\n  - next\n- charlie\n'],
    ])('backspace removes the empty child without leaving a paragraph in %j', (source, expected) => {
        const muya = open(source);
        const child = parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        child.setCursor(0, 0, true);
        child.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        const after = open(expected).getState();
        expect(muya.getState()).toEqual(after);
        const focus = muya.editor.selection.getTextSelection()!.focus;
        expect(focus.block.text).toBe('alpha');
        expect(focus.offset).toBe(5);
        expect(muya.getMarkdown(true)).toBe(expected);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getState()).toEqual(after);
    });

    it.each([
        ['- alpha\n  - \n', '- alpha\n- \n'],
        ['- alpha\n  - \n- charlie\n', '- alpha\n- \n- charlie\n'],
        ['- alpha\n  -', '- alpha\n- '],
    ])('loads a bare child like an explicit empty child in %j', (source, expected) => {
        const muya = open(source);
        const explicit = source.replace(/\n {2}- */, '\n  - &nbsp;');
        expect(muya.getState()).toEqual(open(explicit).getState());
        expect(muya.getMarkdown(true)).toBe(source);
        const child = parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        child.setCursor(0, 0, true);
        child.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each(['- alpha', '- [x] alpha', '1. alpha'])('loads consecutive child bullets as one list under %s', (label) => {
        const indent = label.startsWith('1.') ? '   ' : '  ';
        const source = `${label}\n${indent}- \n${indent}- bravo\n${indent}- charlie\n`;
        const muya = open(source);
        expect(muya.getMarkdown(true)).toBe(source);
        expect(muya.getState()).toEqual(open(source.replace('- \n', '- &nbsp;\n')).getState());
        const parent = parentAt(muya, [0]).firstContentInDescendant()!;
        parent.text += 'x';
        muya.flush();
        expect(open(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each(['* bravo', '1. bravo', '- [ ] bravo'])('keeps the different list after a bare dash separate for %s', (next) => {
        const muya = open(`- alpha\n  - \n  ${next}\n`);
        expect((muya.getState()[0] as TList).children[0].children).toHaveLength(3);
    });

    it.each(['- child', '> quote', '- [ ] task'])('preserves the indentation below a bare dash before %s', (nested) => {
        const source = `- alpha\n  - \n    ${nested}\n  - next\n`;
        const muya = open(source);
        expect(muya.getMarkdown(true)).toBe(source);
        expect(muya.getState()).toEqual(open(source.replace('- \n', '- &nbsp;\n')).getState());
        const parent = parentAt(muya, [0]).firstContentInDescendant()!;
        parent.text += 'x';
        muya.flush();
        expect(open(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
    });

    it('keeps a bare dash in the same loose child list across a blank line', () => {
        const source = '- alpha\n  - \n\n  - bravo\n';
        const muya = open(source);
        const children = (muya.getState()[0] as TList).children[0].children;
        expect(children).toHaveLength(2);
        expect(children[1]).toMatchObject({ name: 'bullet-list', meta: { loose: true } });
        expect(muya.getMarkdown(true)).toBe(source);
        parentAt(muya, [0]).firstContentInDescendant()!.text += 'x';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- alphax\n  - &nbsp;\n  - bravo\n');
        expect(open(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
    });

    it('keeps Setext headings outside the single-dash list exception', () => {
        expect(open('alpha\n-\n').getState()[0].name).toBe('setext-heading');
        for (const muya of [open('- alpha\n  ---\n'), open('- alpha\n  =\n'), boot('- alpha\n  - \n')])
            expect((muya.getState()[0] as TList).children[0].children[0].name).toBe('setext-heading');
    });

    it.each(['- ', '1. '])('avoids indented code when splitting %s before four spaces', (marker) => {
        const source = `${marker}앞    뒤\n`;
        const muya = open(source);
        const block = parentAt(muya, [0]).firstContentInDescendant()!;
        block.setCursor(1, 1, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        muya.flush();
        const expected = `${marker}앞\n${marker === '- ' ? '- ' : '2. '}뒤\n`;
        expect(muya.getMarkdown(true)).toBe(expected);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it('does not widen a list marker when an edited label starts with spaces', () => {
        const muya = open('- 원래\n  - 자식\n');
        muya.transact(() => {
            parentAt(muya, [0]).firstContentInDescendant()!.text = '  새글';
        });
        expect(muya.getMarkdown(true)).toBe('- 새글\n  - 자식\n');
    });

    it.each([
        ['- 앞\n- 뒤\n', '  뒤', 0, 'Backspace', '- 앞\n\n뒤\n'],
        ['1. 앞    뒤\n   1. 자식\n', '앞    뒤', 1, 'Enter', '1. 앞\n2. 뒤\n   1. 자식\n'],
    ] as const)('keeps an indented paragraph in its parent after editing %s', (source, text, offset, key, expected) => {
        const muya = open(source);
        const list = parentAt(muya, [0]);
        const block = key === 'Backspace' ? list.lastContentInDescendant()! : list.firstContentInDescendant()!;
        block.text = text;
        block.setCursor(offset, offset, true);
        muya.flush();
        const before = muya.getState();
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it('restores authored spacing on undo even when metadata keys move', () => {
        const raw = '- 앞\n  - 자식\n\n- 뒤\n  - 다음\n\n끝\n';
        const muya = open(raw);
        const before = muya.getState();
        muya.transact(() => {
            parentAt(muya, [0]).firstContentInDescendant()!.text = '수정';
        });
        const edited = muya.getMarkdown(true);
        expect(edited).toBe('- 수정\n  - 자식\n- 뒤\n  - 다음\n\n끝\n');
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expect(muya.getMarkdown(true)).toBe(raw);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(edited);
        muya.undo();
        muya.transact(() => {
            parentAt(muya, [1]).firstContentInDescendant()!.text = '마침';
        });
        expect(muya.getMarkdown(true)).toBe(raw.replace('끝', '마침'));
    });

    it('joins a whole run in one transaction and preserves a backwards range across the join', () => {
        const muya = open('- a\n\nseparator\n\n- d\n\nend\n');
        const before = muya.getState();
        const [middle] = new MarkdownToState().generate('- b\n- c\n');
        const point = (index: number, offset: number) => ({ path: [index, 'children', 0, 'children', 0, 'text'], offset });
        const selection = { kind: SelectionType.TEXT, anchor: point(2, 1), focus: point(0, 0) } as const;
        muya.setSelection(selection);
        muya.editor.updateContents(json1.replaceOp([1], asDoc(before[1]), asDoc(middle)), selection, ChangeSource.User);
        const after = muya.getState();
        expect(after).toHaveLength(2);
        expect(muya.getMarkdown(true)).toBe('- a\n- b\n- c\n- d\n\nend\n');
        expect(parentAt(muya, [0]).getState()).toEqual(after[0]);
        expect(muya.getSelectionState()).toEqual({
            ...selection,
            anchor: { path: [0, 'children', 3, 'children', 0, 'text'], offset: 1 },
        });
        muya.undo();
        expect(muya.getState()).toEqual(before);
        expect(muya.getSelectionState()).toEqual(selection);
        muya.redo();
        expect(muya.getState()).toEqual(after);
        expect(parentAt(muya, [0]).getState()).toEqual(after[0]);
    });

    it('merges nested siblings in an inserted subtree before joining its parent and shifting the trailing caret', () => {
        const muya = open('- a\n\n끝\n');
        const before = muya.getState();
        const [list] = new MarkdownToState().generate('- b\n  - c\n') as TList[];
        const [child] = new MarkdownToState().generate('- d\n');
        list.children[0].children.push(child);
        const end = { path: [2, 'text'], offset: 1 };
        muya.editor.updateContents(json1.insertOp([1], asDoc(list)), { kind: SelectionType.TEXT, anchor: end, focus: end }, ChangeSource.User);
        expect(muya.getMarkdown(true)).toBe('- a\n- b\n  - c\n  - d\n\n끝\n');
        expect(muya.domNode.querySelectorAll('ul')).toHaveLength(2);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('끝');
        expect(parentAt(muya, [0]).getState()).toEqual(muya.getState()[0]);
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.domNode.querySelectorAll('ul')).toHaveLength(2);
    });

    it('keeps an image selection on the same item when a separator is removed', () => {
        const raw = '![](assets/test.png)';
        const muya = open(`- a\n\nseparator\n\n- ${raw}\n`);
        const image = {
            kind: SelectionType.IMAGE,
            path: [1, 'children', 0, 'children', 0, 'text'],
            range: { start: 0, end: raw.length },
            raw,
        } as const;
        muya.editor.updateContents(json1.removeOp([1]), image, ChangeSource.User);
        expect(muya.getSelectionState()).toEqual({ ...image, path: [0, 'children', 1, 'children', 0, 'text'] });
    });

    it('keeps the selected rectangle of a table following a merged list', () => {
        const muya = open('- a\n\nseparator\n\n- b\n\n| A | B |\n| --- | --- |\n| C | D |\n');
        const table = {
            kind: SelectionType.TABLE,
            tablePath: [2],
            anchor: { row: 1, column: 1 },
            focus: { row: 0, column: 0 },
        } as const;
        muya.editor.updateContents(json1.removeOp([1]), table, ChangeSource.User);
        expect(muya.getSelectionState()).toEqual({ ...table, tablePath: [1] });
    });

    it('finds both boundaries after earlier removals in a single live edit', () => {
        const muya = open('- a\n\nx\n\n- b\n\nend\n\n- c\n\ny\n\n- d\n');
        const before = muya.getState();
        const last = parentAt(muya, [6]).firstContentInDescendant()!;
        muya.transact(() => {
            parentAt(muya, [5]).remove();
            parentAt(muya, [1]).remove();
            last.setCursor(1, 1, true);
        });
        expect(muya.getState()).toHaveLength(3);
        expect(muya.getMarkdown(true)).toBe('- a\n- b\n\nend\n\n- c\n- d\n');
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('d');
        muya.undo();
        expect(muya.getState()).toEqual(before);
    });

    it.each(['1. 앞\n2. \n', '- 앞\n- \n'])('does not duplicate the space of a final empty item in %j', (source) => {
        const muya = open(source);
        expect(muya.getMarkdown(true)).toBe(source);
        muya.editor.scrollPage!.firstContentInDescendant()!.text = '수정';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(source.replace('앞', '수정'));
    });

    it.each([
        ['Delete', 1, '뒤', 0],
        ['Backspace', 1, '앞', 1],
        ['Delete', 0, '앞', 1],
        ['Backspace', 2, '뒤', 0],
    ] as const)('joins lists on %s at block %i without losing the caret or descendants', (key, index, text, offset) => {
        const raw = '- 앞\n\n&nbsp;\n\n- 뒤\n  - 자식\n- 끝\n';
        const muya = open(raw);
        const before = muya.getState();
        const content = parentAt(muya, [index]).firstContentInDescendant()!;
        const pos = index === 0 ? content.text.length : 0;
        content.setCursor(pos, pos, true);
        content.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState()).toHaveLength(1);
        expect(muya.getMarkdown(true)).toBe('- 앞\n- 뒤\n  - 자식\n- 끝\n');
        const focus = muya.editor.selection.getTextSelection()!.focus;
        expect(focus.block.text).toBe(text);
        expect(focus.offset).toBe(offset);
        const after = muya.getState();
        muya.undo();
        expect(muya.getState()).toEqual(before);
        muya.redo();
        expect(muya.getState()).toEqual(after);
    });

    it.each([
        ['- [x] 앞', '- [ ] 뒤', '- [x] 앞\n- [ ] 뒤\n', 1],
        ['3. 앞', '1. 뒤', '3. 앞\n4. 뒤\n', 1],
        ['- 앞', '* 뒤', '- 앞\n* 뒤\n', 2],
        ['- 앞', '- [x] 뒤', '- 앞\n- [x] 뒤\n', 2],
        ['- 앞', '1. 뒤', '- 앞\n1. 뒤\n', 2],
    ] as const)('respects list compatibility across a blank between %s and %s', (left, right, expected, count) => {
        const muya = open(`${left}\n\n&nbsp;\n\n${right}\n`);
        const blank = parentAt(muya, [1]).firstContentInDescendant()!;
        blank.setCursor(0, 0, true);
        blank.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState()).toHaveLength(count);
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each([
        ['- a\n\n- b\n', '- 수정\n- b\n'],
        ['1. a\n\n2. b\n', '1. 수정\n2. b\n'],
        ['- [x] a\n\n- [ ] b\n', '- [x] 수정\n- [ ] b\n'],
        ['- a\n\n- [ ] b\n\n- c\n', '- 수정\n- [ ] b\n- c\n'],
        ['> - a\n>\n> - b\n', '> - 수정\n> - b\n'],
        ['- a\n\n  - b\n\n  - c\n\n- d\n', '- 수정\n  - b\n  - c\n- d\n'],
        ['- a\n\n- b\n\n# title\n\n* c\n\n* d\n', '- 수정\n- b\n\n# title\n\n* c\n\n* d\n'],
        ['- a\n\n  second\n\n- b\n', '- 수정\n\n  second\n\n- b\n'],
        ['- a\n\n  3. third\n\n- b\n', '- 수정\n\n  3. third\n\n- b\n'],
    ])('compacts connected lists when the structure permits it: %s', (source, expected) => {
        const muya = open(source);
        expect(muya.getMarkdown(true)).toBe(source);
        muya.editor.scrollPage!.firstContentInDescendant()!.text = '수정';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each([
        [0],
        [0, 'children', 0, 'children', 1],
        [0, 'children', 0, 'children', 1, 'children', 0, 'children', 1],
        [0, 'children', 1, 'children', 1],
    ].map(path => ({ path })))('compacts all branches from $path, including tight leaves', ({ path }) => {
        const source = '- a\n\n  1. b\n     - c\n     - d\n  2. e\n\n- f\n\n  - g\n\n  - h\n';
        const unrelated = '\n* separate\n\n* list\n';
        const muya = open(source + unrelated);
        const leaf = parentAt(muya, path).firstContentInDescendant()!;
        const expected = source.replaceAll('\n\n', '\n').replace(leaf.text, '수정') + unrelated;
        leaf.text = '수정';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(4);
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source + unrelated);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each([
        ['- [ ] a\n\n- b\n', 1, 0],
        ['- a\n\n- [ ] b\n', 1, 0],
        ['- a\n\n- [ ] b\n', 0, 1],
        ['- [ ] a\n\n- b\n\n  more\n', 1, 0],
    ] as const)('compacts the surviving mixed list when unwrapping a run in %j', (source, index, remaining) => {
        const muya = open(source);
        const block = parentAt(muya, [index]).firstContentInDescendant()!;
        block.setCursor(0, 0, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState()[remaining]).toMatchObject({ meta: { loose: false } });
        expect(open(muya.getMarkdown(true)).getState()).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('preserves a separate loose list when unwrapping a neighbouring list', () => {
        const muya = open('* alpha\n\n* bravo\n\n- [ ] charlie\n');
        const block = parentAt(muya, [1]).firstContentInDescendant()!;
        block.setCursor(0, 0, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState()[0]).toMatchObject({ meta: { loose: true } });
        expect(muya.getMarkdown(true)).toContain('* alpha\n\n* bravo');
    });

    it('compacts the trailing run separated by lifting a different marker', () => {
        const source = '- alpha\n\n  more\n- [x] beta\n  1. gamma\n  2. next\n- delta\n- end\n';
        const muya = open(source);
        const block = parentAt(muya, [1, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        block.setCursor(0, 0, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState().at(-1)).toMatchObject({ name: 'bullet-list', meta: { loose: false } });
        expect(muya.getMarkdown(true)).toContain('- delta\n- end');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('compacts the trailing run after unwrapping the last of several tasks', () => {
        const source = '- [x] alpha\n\n  more\n- [x] beta\n- gamma\n- delta\n';
        const muya = open(source);
        const block = parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!;
        block.setCursor(0, 0, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getState().at(-1)).toMatchObject({ name: 'bullet-list', meta: { loose: false } });
        expect(muya.getMarkdown(true)).toContain('- gamma\n- delta');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it('compacts sibling branches across mixed runs on a nested checkbox edit', () => {
        const raw = '- a\n\n  - [ ] b\n  - [x] c\n\n- [ ] d\n\n  - e\n\n  - f\n\n- g\n';
        const muya = open(raw);
        const checkbox = parentAt(muya, [0, 'children', 0, 'children', 1, 'children', 0]).attachments.head as TaskListCheckbox;
        checkbox.update(true, ChangeSource.User);
        muya.flush();
        const expected = raw.replaceAll('\n\n', '\n').replace('[ ] b', '[x] b');
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it('retains required looseness in one branch while compacting the others', () => {
        const raw = '- a\n\n  - b\n\n    paragraph\n\n  - c\n\n- d\n\n  - e\n\n  - f\n';
        const muya = open(raw);
        parentAt(muya, [0, 'children', 1, 'children', 1]).firstContentInDescendant()!.text = '수정';
        muya.flush();
        const expected = '- a\n  - b\n\n    paragraph\n\n  - c\n- d\n  - 수정\n  - f\n';
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it('keeps a list inside a separate quote independent of its containing list', () => {
        const raw = '- a\n\n  > - b\n  >\n  > - c\n\n- d\n';
        const muya = open(raw);
        parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!.text = '수정';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- a\n\n  > - 수정\n  > - c\n\n- d\n');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it.each(['Tab', 'Backspace'])('retains child items when %s promotes a nested label into an empty parent', (key) => {
        const source = '8. 가나\n9. 다라\n   1. 마바\n   2. - 새글\n        - 첫줄\n        - 끝줄사아\n10. 자차\n';
        const muya = open(source);
        const block = parentAt(muya, [0, 'children', 1, 'children', 1, 'children', 1]).firstContentInDescendant()!;
        expect(block.text).toBe('새글');
        const offset = key === 'Tab' ? 1 : 0;
        block.setCursor(offset, offset, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: key === 'Tab', bubbles: true, cancelable: true }));
        muya.flush();
        const expected = '8. 가나\n9. 다라\n   1. 마바\n   2. 새글\n      - 첫줄\n      - 끝줄사아\n10. 자차\n';
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.editor.selection.getTextSelection()?.anchor.offset).toBe(offset);
        expect(muya.editor.activeContentBlock?.text).toBe('새글');
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it('outdents a later child without moving it ahead of the first child', () => {
        const muya = open('- - A\n  - B\n    - C\n  - D\n- E\n');
        const block = parentAt(muya, [0, 'children', 0, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        block.setCursor(1, 1, true);
        block.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- - A\n- B\n  - C\n  - D\n- E\n');
    });

    it.each([
        ['- 하나\n  - 둘\n- 셋\n', 0, '- \n- 하나\n  - 둘\n- 셋\n'],
        ['- 하나\n  - 둘\n- 셋\n', 1, '- 하\n- 나\n  - 둘\n- 셋\n'],
        ['- 하나\n  - 둘\n- 셋\n', 2, '- 하나\n  - &nbsp;\n  - 둘\n- 셋\n'],
        ['9. 하나\n   - 둘\n10. 셋\n', 0, '9. \n10. 하나\n    - 둘\n11. 셋\n'],
        ['- [x] 하나\n  - 둘\n', 0, '- [ ] \n- [x] 하나\n  - 둘\n'],
        ['- [x] 하나\n  - 둘\n', 1, '- [x] 하\n- [ ] 나\n  - 둘\n'],
        ['- [x] 하나\n  - 둘\n', 2, '- [x] 하나\n  - &nbsp;\n  - 둘\n'],
        ['- [x] 하나\n', 0, '- [ ] \n- [x] 하나\n'],
        ['> - 하나\n>   - 둘\n', 2, '> - 하나\n>   - &nbsp;\n>   - 둘\n'],
        ['- &nbsp;\n  - 둘\n', 0, '&nbsp;\n\n- 둘\n'],
    ] as const)('splits a list label in %s at %i without loosening it', (source, offset, expected) => {
        const muya = open(source);
        const label = muya.editor.scrollPage!.firstContentInDescendant()!;
        label.setCursor(offset, offset, true);
        label.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe(offset === 1 ? '나' : '');
        expect(muya.editor.selection.getTextSelection()?.focus.offset).toBe(0);
        // Reopening refreshes the original orderMarker metadata after renumbering.
        const parsed = new MarkdownToState(muya.options).generate(expected);
        expect(new ExportMarkdown(muya.options).generate(parsed)).toBe(expected);
        expect(muya.domNode.querySelector('ul:not(.mu-tight-list), ol:not(.mu-tight-list)')).toBeNull();
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each([
        ['- 앞\n  - &nbsp;\n- 뒤\n', '- 앞\n- \n- 뒤\n'],
        ['1. 앞\n   1. &nbsp;\n2. 뒤\n', '1. 앞\n2. \n3. 뒤\n'],
        ['- [x] 앞\n  - [ ] \n- [ ] 뒤\n', '- [x] 앞\n- [ ] \n- [ ] 뒤\n'],
    ])('outdents an empty child on Enter in %s', (source, expected) => {
        const muya = open(source);
        const child = parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        child.setCursor(0, 0, true);
        child.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.editor.selection.getTextSelection()?.focus.block.text).toBe('');
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it.each([
        ['- alpha\n- \n- delta\n', 1, '- alpha\n\nx\n\n- delta\n'],
        ['- alpha\n- &nbsp;\n  - bravo\n    - child\n  - charlie\n- delta\n', 1, '- alpha\n\nx\n\n- bravo\n  - child\n- charlie\n- delta\n'],
        ['- [x] &nbsp;\n  - [ ] child\n  - [x] next\n- [ ] end\n', 0, 'x\n\n- [ ] child\n- [x] next\n- [ ] end\n'],
        ['1. alpha\n2. &nbsp;\n   1. bravo\n3. delta\n', 1, '1. alpha\n\nx\n\n1. bravo\n2. delta\n'],
        ['- alpha\n- &nbsp;\n  - [x] bravo\n- delta\n', 1, '- alpha\n\nx\n\n- [x] bravo\n- delta\n'],
    ] as const)('splits the list on Enter and promotes children below a writable paragraph in %j', (source, index, expected) => {
        const muya = open(source);
        const label = parentAt(muya, [0, 'children', index]).firstContentInDescendant()!;
        label.setCursor(0, 0, true);
        label.enterHandler(new KeyboardEvent('keydown', { key: 'Enter' }));
        muya.flush();
        const paragraph = muya.editor.selection.getTextSelection()!.focus.block;
        expect(paragraph.parent?.parent?.blockName).toBe('scrollpage');
        expect(paragraph.text).toBe('');
        const split = muya.getMarkdown(true);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(split);
        muya.editor.selection.getTextSelection()!.focus.block.text = 'x';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        const reopened = new MarkdownToState(muya.options).generate(expected);
        expect(new ExportMarkdown(muya.options).generate(reopened)).toBe(expected);
    });

    it.each([
        ['- alpha\n- &nbsp;\n  - bravo\n- delta\n', '- alphax\n  - bravo\n- delta\n'],
        ['- alpha\n  - one\n- &nbsp;\n  - two\n- delta\n', '- alphax\n  - one\n  - two\n- delta\n'],
        ['1. - alpha\n2. \n3. - bravo\n', '1. - alphax\n2. - bravo\n'],
        ['- [x] alpha\n- [ ] &nbsp;\n  - [x] bravo\n- [ ] delta\n', '- [x] alphax\n  - [x] bravo\n- [ ] delta\n'],
    ])('drops only the blank label on Backspace and restores the preceding caret in %j', (source, expected) => {
        const muya = open(source);
        const label = parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!;
        label.setCursor(0, 0, true);
        label.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        muya.flush();
        const { block, offset } = muya.editor.selection.getTextSelection()!.focus;
        expect([block.text, offset]).toEqual(['alpha', 5]);
        expectLoose(muya, false);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        muya.editor.selection.getTextSelection()!.focus.block.text += 'x';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        const reopened = new MarkdownToState(muya.options).generate(expected);
        expect(new ExportMarkdown(muya.options).generate(reopened)).toBe(expected);
    });

    it.each(['Enter', 'Backspace'])('outdents once before %s on a blank item with children', (key) => {
        const muya = open('- alpha\n  - &nbsp;\n    - bravo\n  - charlie\n- delta\n');
        const label = parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!;
        label.setCursor(0, 0, true);
        const press = (key: string) => {
            const current = muya.editor.selection.getTextSelection()!.focus.block;
            current.domNode!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
            muya.flush();
        };
        press('Enter');
        expect(muya.getMarkdown(true)).toBe('- alpha\n- &nbsp;\n  - bravo\n  - charlie\n- delta\n');
        press(key);
        const caret = muya.editor.selection.getTextSelection()!.focus;
        expect(caret.offset).toBe(key === 'Enter' ? 0 : 5);
        caret.block.text += 'x';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(key === 'Enter'
            ? '- alpha\n\nx\n\n- bravo\n- charlie\n- delta\n'
            : '- alphax\n  - bravo\n  - charlie\n- delta\n');
    });

    it.each([
        ['- \n- delta\n', '- delta\n'],
        ['- &nbsp;\n  - bravo\n- delta\n', '- bravo\n- delta\n'],
        ['- alpha\n  - &nbsp;\n    - bravo\n  - charlie\n- delta\n', '- alpha\n  - bravo\n  - charlie\n- delta\n'],
    ])('removes a blank first item without dropping children in %j', (source, expected) => {
        const muya = open(source);
        const list = source.startsWith('- alpha') ? parentAt(muya, [0, 'children', 0, 'children', 1]) : parentAt(muya, [0]);
        const label = list.firstContentInDescendant()!;
        label.setCursor(0, 0, true);
        label.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        const caret = muya.editor.selection.getTextSelection()!.focus;
        expect(caret.block.domNode!.isConnected).toBe(true);
        expect(caret.offset).toBe(source.startsWith('- alpha') ? 5 : 0);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
    });

    it.each([
        '- 앞\n  - 넷\n- 뒤\n',
        '1. 앞\n   1. 넷\n2. 뒤\n',
        '- [ ] 앞\n  - [x] 넷\n- [ ] 뒤\n',
    ])('keeps a trailing caret out of ancestor spacing until text is entered: %s', (raw) => {
        const muya = open(raw);
        const nested = parentAt(muya, [0, 'children', 0, 'children', 1]);
        nested.firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after');
        muya.flush();
        expectLoose(muya, false);
        expect(muya.getMarkdown(true)).toBe(raw);
        muya.editor.history.cutoff();
        const paragraph = parentAt(muya, [0, 'children', 0, 'children', 1, 'children', 0, 'children', 1]);
        paragraph.firstContentInDescendant()!.text = '추가';
        muya.flush();
        expect(muya.getMarkdown(true)).toContain('추가');
        expect(new MarkdownToState(muya.options).generate(muya.getMarkdown(true))).toEqual(muya.getState());
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it('treats Shift+Enter as visible content in a new second paragraph', () => {
        const muya = open('- 앞\n- 뒤\n');
        parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!.setCursor(1, 1, true);
        muya.insertParagraph('after');
        muya.flush();
        expectLoose(muya, false);
        muya.editor.history.cutoff();
        const paragraph = parentAt(muya, [0, 'children', 1, 'children', 1]);
        paragraph.firstContentInDescendant()!.text = '\n';
        muya.flush();
        expectLoose(muya, true);
        expect(new MarkdownToState(muya.options).generate(muya.getMarkdown(true))).toEqual(muya.getState());
        muya.undo();
        expectLoose(muya, false);
    });

    it('keeps a hard break followed by Tab inside a tight ordered list', () => {
        const muya = open('1. 앞\n2. 뒤\n');
        const item = muya.editor.scrollPage!.firstContentInDescendant()!;
        item.text = '앞\n    ';
        muya.flush();
        expectLoose(muya, false);
        expect(muya.getMarkdown(true)).toBe('1. 앞  \n   &nbsp;\n2. 뒤\n');
        const reopened = open(muya.getMarkdown(true));
        expect(reopened.editor.scrollPage!.firstContentInDescendant()!.text).toBe('앞\n');
    });

    it('keeps a hard break in the first nested label tight', () => {
        const muya = open('- 앞\n  - &nbsp;\n- 뒤\n');
        const nested = parentAt(muya, [0, 'children', 0, 'children', 1]);
        nested.firstContentInDescendant()!.text = '\n';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- 앞\n  - &nbsp;  \n    &nbsp;\n- 뒤\n');
        expect(new MarkdownToState(muya.options).generate(muya.getMarkdown(true))).toEqual(muya.getState());
    });

    it.each([1, 2, 4])('keeps two lists separate across %i whitespace-only paragraphs', (count) => {
        const muya = open(`- 앞\n\n${'중간\n\n'.repeat(count)}- 뒤\n`);
        for (let index = 1; index <= count; index++)
            parentAt(muya, [index]).firstContentInDescendant()!.text = '    ';
        muya.flush();
        const saved = muya.getMarkdown(true);
        expect(saved).toBe(`- 앞\n\n${'&nbsp;\n\n'.repeat(count)}- 뒤\n`);
        const reopened = new MarkdownToState(muya.options).generate(saved);
        expect(reopened.map(block => block.name)).toEqual(['bullet-list', ...Array.from({ length: count }).fill('paragraph'), 'bullet-list']);
    });

    it('keeps an empty paragraph between two paragraphs of a list item', () => {
        const muya = open('- a\n\n  b\n\n  c\n\n- d\n');
        parentAt(muya, [0, 'children', 0, 'children', 1]).firstContentInDescendant()!.text = '';
        muya.flush();
        const expected = '- a\n\n  &nbsp;\n\n  c\n\n- d\n';
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(new MarkdownToState(muya.options).generate(expected)).toEqual(muya.getState());
    });

    it.each([
        ['- 하나\n- 둘\n- 셋\n', '- 하나\n- 둘\n\n셋\n', 2],
        ['- 하나\n- 둘\n  - 가\n  - 나\n- 셋\n', '- 하나\n\n둘\n\n- 가\n- 나\n- 셋\n', 1],
        ['- 하나\n  - 가\n- 둘\n', '하나\n\n- 가\n- 둘\n', 0],
        ['3. 하나\n4. 둘\n5. 셋\n', '3. 하나\n\n둘\n\n5. 셋\n', 1],
        ['- [x] 하나\n- [ ] 둘\n- [x] 셋\n', '- [x] 하나\n\n둘\n\n- [x] 셋\n', 1],
        ['- 하나\n\n- 둘\n\n  계속\n\n- 셋\n', '- 하나\n\n둘\n\n계속\n\n- 셋\n', 1],
        ['- 하나\n', '하나\n', 0],
    ] as const)('unwraps a nonempty bullet in one Backspace in %s', (raw, expected, index) => {
        const muya = open(raw);
        const first = parentAt(muya, [0, 'children', index]).firstContentInDescendant()!;
        first.setCursor(0, 0, true);
        first.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.domNode.querySelectorAll('ul:not(.mu-tight-list), ol:not(.mu-tight-list)')).toHaveLength(0);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it('outdents a nested item with its children and following siblings just like Shift+Tab', () => {
        const raw = '- 하나\n  - 둘\n  - 셋\n    - 넷\n  - 다섯\n- 여섯\n';
        const edit = (key: string) => {
            const muya = open(raw);
            const content = parentAt(muya, [0, 'children', 0, 'children', 1, 'children', 1]).firstContentInDescendant()! as Format;
            content.setCursor(0, 0, true);
            if (key === 'Tab')
                content.tabHandler(new KeyboardEvent('keydown', { key, shiftKey: true }));
            else
                content.backspaceHandler(new KeyboardEvent('keydown', { key }));
            muya.flush();
            const result = muya.getMarkdown(true);
            muya.undo();
            expect(muya.getMarkdown(true)).toBe(raw);
            return result;
        };
        const result = edit('Backspace');
        expect(result).toBe('- 하나\n  - 둘\n- 셋\n  - 넷\n  - 다섯\n- 여섯\n');
        expect(result).toBe(edit('Tab'));
    });

    it('follows the surviving list when Backspace lifts the first item and its children', () => {
        const raw = '- first\n\n  3. nested\n\n- second\n\n  - a\n\n  - b\n\n- third\n';
        const muya = open(raw);
        const first = muya.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(0, 0, true);
        first.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('first\n\n3. nested\n- second\n  - a\n  - b\n- third\n');
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(raw);
    });

    it.each([
        ['- parent\n\n  - child\n\n  - next\n\n- [ ] task\n\n- last\n', '- parent\n  - 수정\n  - next\n- [ ] task\n- last\n'],
        ['1. parent\n\n   - child\n\n   - next\n\n2. [ ] task\n\n3. last\n', '1. parent\n   - 수정\n   - next\n2. [ ] task\n3. last\n'],
    ])('preserves wrapped paragraphs on both sides of mixed runs in %s', (raw, compact) => {
        const before = '첫째\n문단\n\n';
        const after = '\n다른\n문단  \n끝\n';
        const muya = open(before + raw + after);
        parentAt(muya, [1, 'children', 0, 'children', 1]).firstContentInDescendant()!.text = '수정';
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(before + compact + after);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(before + raw + after);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(before + compact + after);
    });

    it('compacts mixed runs when the task checkbox changes', () => {
        const muya = open('- a\n\n- [ ] b\n\n- c\n');
        const checkbox = parentAt(muya, [1, 'children', 0]).attachments.head as TaskListCheckbox;
        checkbox.update(true, ChangeSource.User);
        muya.flush();
        expect(muya.getMarkdown(true)).toBe('- a\n- [x] b\n- c\n');
        expect(muya.domNode.querySelectorAll('.mu-tight-list')).toHaveLength(3);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe('- a\n\n- [ ] b\n\n- c\n');
    });

    it('keeps source replacements and the list after a removed block intact', () => {
        const muya = open('before\n');
        const raw = '- one\n\n- two\n';
        muya.replaceContent(`before\n\n${raw}`);
        expect((muya.getState()[1] as TList).meta.loose).toBe(true);
        muya.editor.scrollPage!.firstContentInDescendant()!.parent!.remove();
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(raw);
        expectLoose(muya, true);
    });

    it.each([
        ['- one\n- \n- two\n', '- one\n- two\n'],
        ['1. one\n2. \n3. two\n', '1. one\n2. two\n'],
        ['- [x] one\n- [ ] \n- [ ] two\n', '- [x] one\n- [ ] two\n'],
    ])('removes an empty bullet without creating a trailing paragraph: %s', (source, expected) => {
        const muya = open(source);
        const empty = parentAt(muya, [0, 'children', 1]).firstContentInDescendant()!;
        empty.setCursor(0, 0, true);
        empty.backspaceHandler(new KeyboardEvent('keydown', { key: 'Backspace' }));
        muya.flush();
        expect(muya.getMarkdown(true)).toBe(expected);
        expect(muya.editor.selection.anchor?.offset).toBe(3);
        expectLoose(muya, false);
        muya.undo();
        expect(muya.getMarkdown(true)).toBe(source);
        muya.redo();
        expect(muya.getMarkdown(true)).toBe(expected);
    });

    it('compacts again after removing the second paragraph in an item', () => {
        const muya = open('- one\n\n  paragraph\n\n- two\n');
        parentAt(muya, [0, 'children', 0, 'children', 1]).remove();
        muya.flush();
        expectLoose(muya, false);
        expect(muya.getMarkdown(true)).toBe('- one\n- two\n');
        muya.undo();
        expectLoose(muya, true);
    });
});
