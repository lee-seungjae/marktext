import type { IHighlight } from '../../inline/model/types';
import type { IReadingSpan } from '../../inline/readingText';
import type { Muya } from '../../muya';
import type { IContentCursor, INodeOffset, IRenderCursor } from '../../selection/types';
import type { Nullable } from '../../types';
import type { TBlockPath } from '../types';
import type Parent from './parent';
import diff from 'fast-diff';
import TreeNode from '../../block/base/treeNode';
import { ScrollPage } from '../../block/scrollPage';
import { BACK_HASH, BRACKET_HASH, CLASS_NAMES, EVENT_KEYS, isOsx } from '../../config';
import Selection from '../../selection';
import { offsetInBlockAtPoint, onEmptyLineBeforeFinalBreak } from '../../selection/dom';
import { createTextSelectionState } from '../../selection/state';
import { ChangeSource } from '../../types';
import {
    adjustOffset,
    diffToTextOp,
    isCompositionEndEvent,
    isInputEvent,
    isKeyboardEvent,
    isMouseEvent,
} from '../../utils';
import { editTab } from '../../utils/tab';
import { isFoldableHeading } from '../commonMark/atxHeading/foldSection';
import { handleBoundaryDelete } from '../deleteBoundary';
import { revealBlock } from '../folding';

// Word boundary regexes derived from VSCode's wordHelper. Used by `extractWord`
// to find the word at the cursor for spell-check replacement.
const WORD_SEPARATORS = /[`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]/g;
const WORD_DEFINITION = /-?\d*\.\d\w*|[^`~!@#$%^&*()\-=+[{\]}\\|;:'",.<>/?\s]+/g;

// Leave macOS Cmd+Up/Down to the browser’s document-boundary movement (#3452).
// The platform flag is injectable for tests.
export function isDocumentBoundaryArrow(event: KeyboardEvent, osx: boolean = isOsx): boolean {
    return osx
        && event.metaKey
        && !event.ctrlKey
        && !event.altKey
        && (event.key === EVENT_KEYS.ArrowUp || event.key === EVENT_KEYS.ArrowDown);
}

/**
 * Extract the word at the given offset from the text.
 *
 * @param text The line text.
 * @param offset Normalized cursor offset (e.g. `ab|c def` -> 2).
 * @returns The matched word with its `left`/`right` offsets, or null when the
 * cursor is not inside a word.
 */
function extractWord(
    text: string,
    offset: number,
): { left: number; right: number; word: string } | null {
    if (!text || text.length === 0) {
        return null;
    }
    else if (offset < 0) {
        offset = 0;
    }
    else if (offset >= text.length) {
        offset = text.length - 1;
    }

    WORD_DEFINITION.lastIndex = text.lastIndexOf(' ', offset - 1) + 1;
    let match: RegExpExecArray | null = null;
    let left = -1;
    // eslint-disable-next-line no-cond-assign
    while ((match = WORD_DEFINITION.exec(text))) {
        if (match && match.index <= offset) {
            if (WORD_DEFINITION.lastIndex > offset)
                left = match.index;
        }
        else {
            break;
        }
    }
    WORD_DEFINITION.lastIndex = 0;

    // Cursor is between two word separators (e.g. `*|*` or ` |*`).
    if (left <= -1)
        return null;

    WORD_SEPARATORS.lastIndex = offset;
    match = WORD_SEPARATORS.exec(text);
    let right = -1;
    if (match)
        right = match.index;

    WORD_SEPARATORS.lastIndex = 0;

    if (right < 0) {
        return {
            left,
            right: text.length,
            word: text.slice(left),
        };
    }

    return {
        left,
        right,
        word: text.slice(left, right),
    };
}

/**
 * Zero-width space an IME composes into instead of the block's trailing
 * newline — see `Content._seedCompositionAnchor`.
 */
const COMPOSITION_ANCHOR = '\u200B';

function countKeptBefore(text: string, offset: number): number {
    let kept = 0;
    for (let i = 0; i < offset; i++) {
        if (text[i] !== COMPOSITION_ANCHOR)
            kept++;
    }

    return kept;
}

function shouldRemoveClosingChar(
    inputChar: string,
    preInputChar: string,
    options: { autoPairBracket: boolean; autoPairMarkdownSyntax: boolean; autoPairQuote: boolean },
) {
    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;

    return (
        (autoPairQuote && /'/.test(inputChar))
        || (autoPairQuote && /"/.test(inputChar))
        || (autoPairBracket && /[}\])]/.test(inputChar))
        || (autoPairMarkdownSyntax && /\$/.test(inputChar))
        || (autoPairMarkdownSyntax
            && /[*$`~_]/.test(inputChar)
            && preInputChar !== inputChar)
    );
}

function shouldInsertClosingPair(
    inputChar: string,
    preInputChar: string,
    postIsNotTouching: boolean,
    ctx: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
        isInInlineMath: boolean;
        isInInlineCode: boolean;
        type: string;
    },
) {
    const {
        autoPairBracket,
        autoPairMarkdownSyntax,
        autoPairQuote,
        isInInlineMath,
        isInInlineCode,
        type,
    } = ctx;

    return (
        (autoPairQuote
            && /'/.test(inputChar)
            && postIsNotTouching
            && !/[a-z\d]/i.test(preInputChar))
        || (autoPairQuote && /"/.test(inputChar) && postIsNotTouching)
        || (autoPairBracket && /[{[(]/.test(inputChar) && postIsNotTouching)
        || (type === 'format'
            && !isInInlineMath
            && !isInInlineCode
            && autoPairMarkdownSyntax
            && !/[a-z0-9]/i.test(preInputChar)
            && /[*$`~_]/.test(inputChar))
    );
}

function selectionPairForKey(
    key: string,
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
    },
    type: string,
) {
    if (key.length !== 1)
        return null;

    const close = key === '`' ? '`' : BRACKET_HASH[key];
    if (!close)
        return null;

    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    if (autoPairQuote && /['"]/.test(key))
        return { open: key, close };
    if (autoPairBracket && /[{[(]/.test(key))
        return { open: key, close };
    if (type === 'format' && autoPairMarkdownSyntax && /[*$~_`]/.test(key))
        return { open: key, close };

    return null;
}

interface IAutoPairCollapsedContext {
    blockText: string;
    options: {
        autoPairBracket: boolean;
        autoPairMarkdownSyntax: boolean;
        autoPairQuote: boolean;
    };
    isInInlineMath: boolean;
    isInInlineCode: boolean;
    type: string;
}

function deleteAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    offset: number,
    inputChar: string,
    postInputChar: string,
    blockText: string,
) {
    let needRender = false;
    const deletedChar = blockText[offset];
    if (
        event.inputType === 'deleteContentBackward'
        && postInputChar === BRACKET_HASH[deletedChar]
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);
    }

    if (
        event.inputType === 'deleteContentForward'
        && inputChar === BACK_HASH[deletedChar]
    ) {
        needRender = true;
        start.offset -= 1;
        end.offset -= 1;
        text = text.substring(0, offset - 1) + text.substring(offset);
    }

    return { text, needRender };
}

function collapsedInputAutoPair(
    event: InputEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    ctx: IAutoPairCollapsedContext,
) {
    const { blockText, options, isInInlineMath, isInInlineCode, type } = ctx;
    const { autoPairBracket, autoPairMarkdownSyntax, autoPairQuote } = options;
    const { offset } = start;
    const inputChar = text.charAt(+offset - 1);
    const preInputChar = text.charAt(+offset - 2);
    const postInputChar = text.charAt(+offset);
    let needRender = false;

    if (event.inputType.startsWith('delete'))
        return deleteAutoPair(event, text, start, end, offset, inputChar, postInputChar, blockText);

    if (
        !event.inputType.includes('delete')
        && inputChar === postInputChar
        && shouldRemoveClosingChar(inputChar, preInputChar, options)
    ) {
        needRender = true;
        text = text.substring(0, offset) + text.substring(offset + 1);

        return { text, needRender };
    }

    // Only pair quotes/brackets when the cursor is at
    // end-of-line or before whitespace.
    // Inserting `"foo` would otherwise become `""foo` and force
    // the user to immediately delete the spurious closing char.
    const postIsNotTouching = !/\S/.test(postInputChar);
    if (
        !/\\/.test(preInputChar)
        && shouldInsertClosingPair(inputChar, preInputChar, postIsNotTouching, {
            autoPairBracket,
            autoPairMarkdownSyntax,
            autoPairQuote,
            isInInlineMath,
            isInInlineCode,
            type,
        })
    ) {
        needRender = true;
        text
            = typeof event.data === 'string' && BRACKET_HASH[event.data]
                ? text.substring(0, offset)
                + BRACKET_HASH[inputChar]
                + text.substring(offset)
                : text;
    }

    // Delete the last `*` of `**` when you insert one space between `**` to create a bullet list.
    if (
        type === 'format'
        && typeof event.data === 'string'
        && /\s/.test(event.data)
        && /^\* /.test(text)
        && preInputChar === '*'
        && postInputChar === '*'
    ) {
        text = text.substring(0, offset) + text.substring(offset + 1);
        needRender = true;
    }

    return { text, needRender };
}

function lineBreakAutoPair(
    event: InputEvent | CompositionEvent,
    text: string,
    start: INodeOffset,
    end: INodeOffset,
    oldStart: INodeOffset,
    blockText: string,
) {
    const inputType = isInputEvent(event) ? event.inputType : '';

    // Just work for `Shift + Enter` to create a soft and hard line break.
    if (
        blockText.endsWith('\n')
        && start.offset === text.length
        && typeof event.data === 'string'
        && (inputType === 'insertText' || event.type === 'compositionend')
    ) {
        // Chromium can overwrite the final newline when typing on the
        // preceding empty line, including immediately after IME cancellation.
        if (onEmptyLineBeforeFinalBreak(blockText, oldStart.offset)
            && text === blockText.slice(0, -1) + event.data) {
            return `${text}\n`;
        }
        text = blockText + event.data;
        // Re-anchor to rebuilt text: Chromium and Firefox retain different DOM offsets after composition.
        // See https://github.com/marktext/muya/issues/130.
        start.offset = text.length;
        end.offset = text.length;
    }
    else if (
        blockText.length === oldStart.offset
        && blockText[oldStart.offset - 2] === '\n'
        && inputType === 'deleteContentBackward'
    ) {
        text = blockText.substring(0, oldStart.offset - 1);
        start.offset = text.length;
        end.offset = text.length;
    }

    return text;
}

class Content extends TreeNode {
    private _text: string;
    protected isComposed: boolean;
    private _compositionAnchor: Nullable<{ node: Text; offset: number }> = null;
    private _compositionLineEnd: Nullable<Element> = null;

    static override blockName = 'content';

    protected get hasSelection() {
        return !!this.getCursor();
    }

    protected get selection() {
        return this.muya.editor.selection;
    }

    renderedSpans?: IReadingSpan[];

    getReadingSpans(): IReadingSpan[] {
        return this.renderedSpans ?? [];
    }

    protected get inlineEngine() {
        return this.muya.editor.inlineEngine;
    }

    protected get autoPairType() {
        return this.blockName;
    }

    get path(): TBlockPath {
        if (this.parent == null)
            return ['text'];

        const { path: pPath } = this.parent;

        return [...pPath, 'text'];
    }

    get text() {
        return this._text;
    }

    set text(text) {
        if (!this.muya.canMutate)
            return;
        const oldText = this._text;
        if (oldText !== text)
            this.transactions.captureSelection();
        this._text = text;
        const { path } = this;
        if (this.blockName === 'language-input') {
            path.pop();
            path.push('meta', 'lang');
        }

        if (oldText !== text) {
            const diffs = diff(oldText, text);

            this.transactions.editOperation(path, diffToTextOp(diffs));
        }
    }

    protected get isCollapsed() {
        const { isCollapsed } = this.getCursor() ?? {};

        return isCollapsed;
    }

    get isContainerBlock() {
        return false;
    }

    constructor(muya: Muya, text: string) {
        super(muya);

        this.tagName = 'span';
        this.classList = ['mu-content'];
        this.attributes = {
            contenteditable: !muya.isReadOnly,
        };
        this._text = text;
        this.isComposed = false;
    }

    getAnchor(): Nullable<Parent> {
        return null;
    }

    clickHandler(event: Event): void {
        if (!isMouseEvent(event))
            return;

        const hadFocus = this.muya.hasFocus();
        requestAnimationFrame(() => {
            if (hadFocus && !this.muya.hasFocus())
                return;
            if (event.shiftKey && this.selection.anchorBlock !== this)
                return;

            const cursor = this.getCursor();
            if (!cursor)
                return;

            this.setCursor(cursor.start.offset, cursor.end.offset);
        });
    }

    tabHandler(event: Event): void {
        // Headings, thematic breaks and fence languages have no indentation.
        // Keep browser focus off adjacent copy buttons and app controls.
        if (this.muya.options.githubFormatting && isKeyboardEvent(event)
            && !event.ctrlKey && !event.metaKey && !event.altKey
            && (this.blockName === 'language-input' || this.blockName === 'thematicbreak.content'
                || this.parent?.blockName === 'atx-heading' || this.parent?.blockName === 'setext-heading')) {
            event.preventDefault();
        }
    }

    keyupHandler(_event: Event): void {
    }

    inputHandler(_event: Event): void {
    }

    backspaceHandler(_event: Event): void {
    }

    /** Return true to consume a block shortcut before the default key routing. */
    beforeKeydown(_event: KeyboardEvent): boolean {
        return false;
    }

    enterHandler(_event: Event): void {
    }

    deleteHandler(event: Event): void {
        const { start, end } = this.getCursor()!;
        const { text } = this;
        // Only `languageInputContent` and `codeBlockContent` will call this method.
        if (start.offset === end.offset && start.offset === text.length)
            event.preventDefault();
    }

    private _revealArrowSelectionTarget(event: KeyboardEvent, start: number, end: number): void {
        const rtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const backwards = event.key === EVENT_KEYS.ArrowUp || event.key === (rtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft);
        if (backwards ? start !== 0 : end !== this.text.length)
            return;
        const target = backwards ? this.previousContentInContext() : this.nextContentInContext();
        if (target)
            revealBlock(target);
    }

    arrowHandler(event: Event) {
        if (!isKeyboardEvent(event))
            return;

        const { start, end } = this.getCursor()!;

        if (event.shiftKey) {
            // At the top of a document Chromium can stop at the task checkbox
            // without extending the selection into the first label.
            if (event.key === EVENT_KEYS.ArrowUp && !event.altKey && !event.metaKey && !event.ctrlKey
                && start.offset === end.offset && start.offset > 0 && this.parent?.parent?.blockName === 'task-list-item'
                && this.scrollPage?.firstContentInDescendant() === this && !this._deferArrowToBrowser(event, start.offset, end.offset)) {
                event.preventDefault();
                this.setCursor(start.offset, 0);
                return;
            }
            this._revealArrowSelectionTarget(event, start.offset, end.offset);
            return;
        }
        if (start.offset !== end.offset)
            return;

        if (this._deferArrowToBrowser(event, start.offset, end.offset))
            return;

        const direction = this._arrowDirection(event, start.offset, this.text.length);
        if (direction == null)
            return;

        event.preventDefault();
        event.stopPropagation();

        let cursorBlock = null;
        let offset = 0;

        if (direction === 'up') {
            const previousContentBlock = this.previousContentInContext(true);
            if (!previousContentBlock) {
                if (event.key === EVENT_KEYS.ArrowUp && start.offset !== 0)
                    this.setCursor(0, 0, true);

                return;
            }

            cursorBlock = previousContentBlock;
            offset = this._upArrowOffset(previousContentBlock, event);
        }
        else {
            cursorBlock = this.nextContentInContext(true);
            if (!cursorBlock && this.text.length > 0 && !(isFoldableHeading(this.parent) && this.parent.folded)) {
                const newNodeState = { name: 'paragraph', text: '' };
                const newNode = ScrollPage.loadBlock(newNodeState.name).create(
                    this.muya,
                    newNodeState,
                );
                this.scrollPage?.append(newNode, ChangeSource.User);
                cursorBlock = newNode.children.head;
            }

            if (cursorBlock)
                offset = this._downArrowOffset(cursorBlock, event);
        }

        if (cursorBlock) {
            this.update();
            cursorBlock.setCursor(offset, offset, true);
        }
    }

    private _upArrowOffset(block: Content, event: KeyboardEvent): number {
        if (event.key !== EVENT_KEYS.ArrowUp)
            return block.text.length;

        return this._nearestOffsetAtColumn(block, 'bottom') ?? block.text.length;
    }

    // Chromium can skip an entire empty line when the trailing newline is
    // rendered in a separate span. Only step across breaks between empty lines.
    private _moveBetweenBlankLines(event: KeyboardEvent, offset: number): boolean {
        if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey
            || !this.domNode?.lastElementChild?.classList.contains(CLASS_NAMES.MU_LINE_END))
            return false;

        const rtl = this.domNode.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const backwards = event.key === EVENT_KEYS.ArrowUp || event.key === (rtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft);
        const index = backwards ? offset - 1 : offset;
        const text = this.text;
        if (text[index] !== '\n' || (index > 0 && text[index - 1] !== '\n')
            || (index + 1 < text.length && text[index + 1] !== '\n'))
            return false;

        event.preventDefault();
        event.stopPropagation();
        const next = backwards ? offset - 1 : offset + 1;
        this.setCursor(next, next, true);
        return true;
    }

    private _moveDownOntoTrailingBlankLine(event: KeyboardEvent, offset: number): boolean {
        // Only inline blocks paint this line as a span the browser cannot reach,
        // so ArrowDown clamps to the line above instead. `softNewlineAsSpace`
        // drops the span and a code block renders its own, which it can reach.
        if (!this.domNode?.lastElementChild?.classList.contains(CLASS_NAMES.MU_LINE_END))
            return false;

        if (event.key !== EVENT_KEYS.ArrowDown || this.text.indexOf('\n', offset) !== this.text.length - 1)
            return false;

        event.preventDefault();
        event.stopPropagation();
        this.setCursor(this.text.length, this.text.length, true);

        return true;
    }

    /**
     * Whether the key is left to the browser's own move. Its y-offset test cannot
     * measure a caret on an empty line (no rect), so a line break on the caret's
     * side decides that case instead.
     */
    private _deferArrowToBrowser(event: KeyboardEvent, start: number, end: number): boolean {
        if (this._moveBetweenBlankLines(event, end) || this._moveDownOntoTrailingBlankLine(event, end))
            return true;

        if (Selection.getCursorCoords() == null && this._lineBreakOnCaretSide(event, start, end))
            return true;

        const { topOffset, bottomOffset } = Selection.getCursorYOffset(this.domNode!);

        return (event.key === EVENT_KEYS.ArrowUp && topOffset > 0)
            || (event.key === EVENT_KEYS.ArrowDown && bottomOffset > 0);
    }

    /** The cross-block direction the key moves in, or null for the keys the browser keeps. */
    private _arrowDirection(event: KeyboardEvent, offset: number, textLength: number): 'up' | 'down' | null {
        // In RTL the physical Left/Right arrows are visually mirrored, so the
        // cross-block boundary keys swap (offset 0 is the visual right end).
        const isRtl = this.domNode?.closest('[dir]')?.getAttribute('dir') === 'rtl';
        const prevKey = isRtl ? EVENT_KEYS.ArrowRight : EVENT_KEYS.ArrowLeft;
        const nextKey = isRtl ? EVENT_KEYS.ArrowLeft : EVENT_KEYS.ArrowRight;

        if (event.key === EVENT_KEYS.ArrowUp || (event.key === prevKey && offset === 0))
            return 'up';

        if (event.key === EVENT_KEYS.ArrowDown || (event.key === nextKey && offset === textLength))
            return 'down';

        return null;
    }

    private _lineBreakOnCaretSide(event: KeyboardEvent, start: number, end: number): boolean {
        if (event.key === EVENT_KEYS.ArrowUp)
            return this.text.slice(0, start).includes('\n');

        if (event.key === EVENT_KEYS.ArrowDown)
            return this.text.slice(end).includes('\n');

        return false;
    }

    private _downArrowOffset(block: Content, event: KeyboardEvent): number {
        const boundary = adjustOffset(0, block, event);
        if (event.key !== EVENT_KEYS.ArrowDown)
            return boundary;

        const nearest = this._nearestOffsetAtColumn(block, 'top');
        // A hit can land before an ATX heading's `#` prefix; keep it a lower bound.
        return nearest == null ? boundary : Math.max(nearest, boundary);
    }

    private _nearestOffsetAtColumn(block: Content, edge: 'top' | 'bottom'): number | null {
        const x = Selection.getCursorCoords()?.x;
        if (x == null)
            return null;

        return offsetInBlockAtPoint(document, block, x, edge);
    }

    override createDomNode() {
        super.createDomNode();
        this.update();
    }

    getCursor(): IContentCursor | null {
        const selection = this.selection.getTextSelection();
        if (selection == null)
            return null;

        const {
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock, // This is always be true.
            direction,
        } = selection;

        if (anchor.block !== this || focus.block !== this)
            return null;

        return {
            start: { offset: Math.min(anchor.offset, focus.offset) },
            end: { offset: Math.max(anchor.offset, focus.offset) },
            anchor,
            focus,
            isCollapsed,
            isSelectionInSameBlock,
            direction,
        };
    }

    setCursor(begin: number, end: number, needUpdate = false) {
        const anchor = {
            offset: Math.max(0, Math.min(begin, this.text.length)),
            block: this,
            path: this.path,
        };
        const focus = {
            offset: Math.max(0, Math.min(end, this.text.length)),
            block: this,
            path: this.path,
        };

        if (needUpdate)
            this.update({ anchor, focus, block: this });

        this.muya.editor.activeContentBlock = this;

        this.selection.setSelection(createTextSelectionState(anchor, focus));
    }

    update(_cursor?: IRenderCursor, _highlights: IHighlight[] = []) {
        const { text } = this;
        this.domNode!.innerHTML = `<span class="mu-syntax-text">${text}</span>`;
    }

    composeHandler(event: Event) {
        if (event.type === 'compositionstart') {
            this.isComposed = true;
            this._seedCompositionAnchor();
        }
        else if (event.type === 'compositionend') {
            this.isComposed = false;
            this._consumeCompositionAnchor();
            // Because the compose event will not cause `input` event, So need call `inputHandler` by ourself
            this.inputHandler(event);
        }
    }

    // Give Chromium a text node after a trailing newline (#3468) or image.
    // At an element boundary it may otherwise never send compositionend.
    // The zero-width anchor exists only during composition, outside text-offset mapping.
    private _seedCompositionAnchor() {
        const { domNode } = this;
        const cursor = this.getCursor();
        if (!domNode || !cursor || cursor.start.offset !== cursor.end.offset)
            return;

        // The native caret can sit between an image and the next text span.
        // Seeding at the block end in that case would move the committed text.
        const selection = document.getSelection();
        const atEnd = cursor.start.offset === this.text.length;
        const previous = atEnd
            ? domNode.lastChild
            : (selection?.anchorNode === domNode ? domNode.childNodes[selection.anchorOffset - 1] : null);
        const afterImage = previous instanceof Element && previous.classList.contains(CLASS_NAMES.MU_INLINE_IMAGE);
        // Backspace can leave the caret on the empty line immediately before
        // the final break. Keep the IME on that line, not inside the break.
        const breakAfterCaret = onEmptyLineBeforeFinalBreak(this.text, cursor.start.offset)
            ? domNode.querySelector(`:scope > .${CLASS_NAMES.MU_LINE_END}`)
            : null;
        if (!afterImage && !breakAfterCaret && !(atEnd && this.text.endsWith('\n')))
            return;

        const anchor = document.createTextNode(COMPOSITION_ANCHOR);
        // Ahead of a code block's trailing line break: past it, the composition
        // would start a line below the caret.
        const next = afterImage ? previous.nextSibling : domNode.querySelector(`:scope > .${CLASS_NAMES.MU_TRAILING_BREAK}`);
        domNode.insertBefore(anchor, breakAfterCaret ?? next);
        this._compositionAnchor = { node: anchor, offset: cursor.start.offset };

        // Remove the artificial newline layout while the anchor supplies a real following node,
        // or composition appears one line below the caret.
        const lineEnd = atEnd ? domNode.querySelector(`.${CLASS_NAMES.MU_LINE_END}`) : null;
        if (lineEnd != null) {
            lineEnd.classList.remove(CLASS_NAMES.MU_LINE_END);
            this._compositionLineEnd = lineEnd;
        }

        // After an image Chromium needs text before the caret to track
        // composition. A newline instead needs the anchor after the caret.
        const range = document.createRange();
        range.setStart(anchor, afterImage ? anchor.length : 0);
        range.collapse(true);
        selection?.removeAllRanges();
        selection?.addRange(range);
    }

    /**
     * Strip the seeded anchor, keeping the text the IME committed into it and
     * the caret where the user sees it, so the input handler that runs next
     * reads an anchor-free block.
     */
    private _consumeCompositionAnchor() {
        const seeded = this._compositionAnchor;
        const lineEnd = this._compositionLineEnd;
        this._compositionAnchor = null;
        this._compositionLineEnd = null;
        lineEnd?.classList.add(CLASS_NAMES.MU_LINE_END);
        if (seeded == null)
            return;

        const { node: anchor, offset } = seeded;
        const selection = document.getSelection();
        const text = anchor.textContent ?? '';
        // Capture the caret before touching the node: assigning `textContent`
        // replaces the text node's data and drops any selection inside it.
        const caretOffset = selection?.anchorNode === anchor
            ? countKeptBefore(text, selection.anchorOffset)
            : null;
        const stripped = text.split(COMPOSITION_ANCHOR).join('');

        if (stripped === '') {
            // Restore the original insertion point on cancellation.
            anchor.parentNode?.removeChild(anchor);
            if (caretOffset != null) {
                // Chromium can discard the empty marker during cancellation.
                // Repaint only if there is no pending DOM text to commit.
                const repaint = onEmptyLineBeforeFinalBreak(this.text, offset) && this.domNode?.textContent === this.text;
                this.setCursor(offset, offset, repaint);
            }

            return;
        }

        anchor.textContent = stripped;

        if (caretOffset == null || selection == null)
            return;

        const range = document.createRange();
        range.setStart(anchor, caretOffset);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
    }

    autoPair(
        event: Event,
        text: string,
        start: INodeOffset,
        end: INodeOffset,
        isInInlineMath = false,
        isInInlineCode = false,
        type = 'format',
    ) {
        const { anchor, focus } = this.selection;
        const oldStart = anchor!.offset <= focus!.offset ? anchor : focus;
        let needRender = false;

        // Checkbox clicks are not input events. Allow compositionend, which can be the only
        // IME commit signal forwarded by composeHandler (#5279).
        if ((!isInputEvent(event) && !isCompositionEndEvent(event)) || !oldStart)
            return { text, needRender };

        if (this.text !== text) {
            if (isInputEvent(event) && start.offset === end.offset && event.type === 'input') {
                const collapsed = collapsedInputAutoPair(event, text, start, end, {
                    blockText: this.text,
                    options: this.muya.options,
                    isInInlineMath,
                    isInInlineCode,
                    type,
                });
                text = collapsed.text;
                needRender = collapsed.needRender || needRender;
            }

            // Chromium can replace the trailing newline with a space. The
            // repaired model needs matching DOM offsets before the next key.
            const repaired = lineBreakAutoPair(event, text, start, end, oldStart, this.text);
            needRender ||= repaired !== text;
            text = repaired;
        }

        return { text, needRender };
    }

    protected insertTab(unindent = false) {
        const cursor = this.getCursor();
        if (!cursor)
            return;
        const edit = editTab(this.text, cursor.anchor.offset, cursor.focus.offset, this.muya.options.tabSize, unindent);
        if (edit.text !== this.text)
            this.text = edit.text;
        this.setCursor(edit.anchor, edit.focus, true);
    }

    // Replace only if the word at the cursor still matches `word`; return whether it was applied.
    // The caller must select the whole word for spell-check replacement.
    replaceCurrentWordInlineUnsafe(word: string, replacement: string): boolean {
        const cursor = this.getCursor();
        if (cursor == null)
            return false;

        const { text } = this;
        const wordInfo = extractWord(text, cursor.start.offset);
        if (wordInfo == null)
            return false;

        const { left, right, word: selectedWord } = wordInfo;
        if (selectedWord !== word)
            return false;

        this.text = text.substring(0, left) + replacement + text.substring(right);

        const offset = left + replacement.length;
        this.setCursor(offset, offset, true);

        return true;
    }

    private _handleDeleteKey(event: KeyboardEvent) {
        if (this.isComposed || event.isComposing)
            return;
        if (this.muya.options.githubParagraphBreaks && handleBoundaryDelete(this, event))
            return;
        if (event.key === EVENT_KEYS.Backspace)
            this.backspaceHandler(event);
        else
            this.deleteHandler(event);
    }

    keydownHandler = (event: Event) => {
        if (!isKeyboardEvent(event))
            return;

        if (this.beforeKeydown(event))
            return;

        if (this.muya.ui.handleContentKeydown(event))
            return;

        if (this._wrapSelectionWithAutoPair(event))
            return;

        if (isDocumentBoundaryArrow(event))
            return;

        switch (event.key) {
            case EVENT_KEYS.Backspace:
            case EVENT_KEYS.Delete:
                this._handleDeleteKey(event);
                break;

            case EVENT_KEYS.Enter:
                if (!this.isComposed)
                    this.enterHandler(event);

                break;

            case EVENT_KEYS.ArrowUp: // fallthrough

            case EVENT_KEYS.ArrowDown: // fallthrough

            case EVENT_KEYS.ArrowLeft: // fallthrough

            case EVENT_KEYS.ArrowRight: // fallthrough
                if (!this.isComposed)
                    this.arrowHandler(event);

                break;

            case EVENT_KEYS.Tab:
                if (!this.isComposed)
                    this.tabHandler(event);

                break;
            default:
                break;
        }
    };

    private _wrapSelectionWithAutoPair(event: KeyboardEvent) {
        if (
            this.isComposed
            || event.defaultPrevented
            || event.ctrlKey
            || event.metaKey
            || event.altKey
        ) {
            return false;
        }

        const cursor = this.getCursor();
        if (!cursor || cursor.start.offset === cursor.end.offset)
            return false;

        const pair = selectionPairForKey(event.key, this.muya.options, this.autoPairType);
        if (!pair)
            return false;

        event.preventDefault();
        event.stopPropagation();
        this.muya.editor.history.markInputBoundary('insertText', event.key);

        const { start, end } = cursor;
        const selectedText = this.text.substring(start.offset, end.offset);
        const wrappedText = `${pair.open}${selectedText}${pair.close}`;
        this.text
            = this.text.substring(0, start.offset)
                + wrappedText
                + this.text.substring(end.offset);

        const selectionStart = start.offset + pair.open.length;
        const selectionEnd = selectionStart + selectedText.length;
        this.setCursor(selectionStart, selectionEnd, true);

        return true;
    }

    blurHandler() {
        this.scrollPage?.handleBlurFromContent(this);
    }

    focusHandler() {
        this.scrollPage?.handleFocusFromContent(this);
    }

    getAncestors() {
        const ancestors = [];
        let block = this.parent;

        while (block && block.isParent && block.isParent()) {
            ancestors.push(block);
            block = block.parent;
        }

        return ancestors;
    }

    override remove(source: ChangeSource = ChangeSource.User) {
        super.remove(source);

        return this;
    }
}

export default Content;
