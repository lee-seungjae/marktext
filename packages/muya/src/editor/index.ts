import type { JSONOp, JSONOpComponent, JSONOpList } from 'ot-json1';
import type Content from '../block/base/content';
import type Format from '../block/base/format';
import type { Muya } from '../muya';
import type { TSelectionState } from '../selection/types';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import type { ICompletedTransaction, ITransactionOptions } from './transactions';
import * as otText from 'ot-text-unicode';
import { fromEvent, merge } from 'rxjs';
import { registerBlocks } from '../block';
import { ScrollPage } from '../block/scrollPage';
import Clipboard from '../clipboard';
import { cutSelection, insertTextAtCursor } from '../clipboard/cut';
import { CLASS_NAMES, isFirefox } from '../config';
import History from '../history';
import InlineEngine from '../inline';
import { Search } from '../search';
import Selection from '../selection';
import { findContentDOM, onEmptyLineBeforeFinalBreak } from '../selection/dom';
import { createTextSelectionState, resolveTextSelectionEndpoints } from '../selection/state';
import JSONState from '../state';
import { createChangePayload } from '../state/changePayload';
import { stateAtPath } from '../state/paths';
import { ChangeSource } from '../types';
import { deepClone, hasPick, isHTMLElement } from '../utils';
import { getBlock } from '../utils/dom';
import logger from '../utils/logger';
import { isIndentShortcut, isTabKey } from '../utils/tab';
import { attachDragDropImageHandlers } from './dragDropImage';
import { TextDrag } from './dragDropText';
import { attachLinkMouseHandlers } from './linkMouseEvents';
import { handleIndentShortcut, handleTabSelection, shouldHandleIndentation } from './tab';
import { EditTransactions } from './transactions';

const debug = logger('editor:');

// The pick/drop walkers operate on live block-tree nodes (ScrollPage,
// Parent, Content). The tree's instance methods (queryBlock, find,
// insertBefore, etc.) are not all exposed on a single TS type, and
// ot-json1 op descents are dynamically shaped — so we type these as
// BlockNode (loose structural alias) inside the inner walkers and let
// the runtime branches do the actual narrowing.
type BlockNode = {
    queryBlock?: (path: (string | number)[]) => BlockNode | undefined;
    find?: (key: number | string) => BlockNode;
    remove?: (source: ChangeSource) => void;
    replaceWith?: (newBlock: BlockNode, source: ChangeSource) => void;
    insertBefore?: (newBlock: BlockNode, ref: BlockNode, source: ChangeSource) => void;
    append?: (newBlock: BlockNode, source: ChangeSource) => void;
    update?: (value?: unknown, source?: ChangeSource) => void;
    setLoose?: (loose: boolean) => void;
    setChecked?: (checked: boolean) => void;
    setSyntax?: (syntax: unknown) => void;
    path?: (string | number)[];
    blockName?: string;
    align?: string;
    _text?: string;
    text?: string;
    meta?: { lang?: string; type?: string };
    parent?: BlockNode;
} | undefined;

function descend(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
): { subDoc: BlockNode; i: number } {
    let i = 0;

    for (; i < descent.length; i++) {
        const d = descent[i];
        if (Array.isArray(d))
            break;
        if (typeof d === 'object')
            continue;
        stack.push(subDoc);
        // Its valid to descend into a null space - just we can't pick there.
        subDoc = subDoc == null ? undefined : subDoc.queryBlock?.([d]);
    }

    return { subDoc, i };
}

function restore(
    subDoc: BlockNode,
    descent: JSONOpList,
    stack: BlockNode[],
    i: number,
): BlockNode {
    // Then back again.
    for (--i; i >= 0; i--) {
        const d = descent[i];
        if (typeof d !== 'object') {
            const container = stack.pop();
            if (
                subDoc
                === (container == null ? undefined : container.queryBlock?.([d as string | number]))
            ) {
                subDoc = container;
            }
            else {
                if (subDoc === undefined) {
                    // TODO: handler typeof d === 'string'
                    if (typeof d === 'number')
                        container?.find?.(d)?.remove?.(ChangeSource.Api);
                    subDoc = container;
                }
                else {
                    if (typeof d === 'number')
                        container?.find?.(d)?.replaceWith?.(subDoc, ChangeSource.Api);
                    subDoc = container;
                }
            }
        }
        else if (!Array.isArray(d) && hasPick(d)) {
            subDoc = undefined;
        }
    }

    return subDoc;
}

// Phase 1: Pick. Returns updated subDocument.
function pick(subDoc: BlockNode, descent: JSONOpList): BlockNode {
    if (descent.includes('syntax'))
        return subDoc;
    const stack: BlockNode[] = [];

    const descended = descend(subDoc, descent, stack);
    subDoc = descended.subDoc;
    const i = descended.i;

    // Children. These need to be traversed in reverse order here.
    for (let j = descent.length - 1; j >= i; j--)
        subDoc = pick(subDoc, descent[j] as JSONOpList);

    return restore(subDoc, descent, stack, i);
}

function drop(root: BlockNode, descent: JSONOpList, muya: Muya, snapshot: () => TState[]): BlockNode {
    const syntaxIndex = descent.indexOf('syntax');
    if (syntaxIndex >= 0) {
        const { subDoc: block } = descend(root, descent.slice(0, syntaxIndex), []);
        const state = block?.path ? stateAtPath(snapshot(), block.path) : undefined;
        if (!block?.setSyntax || !state || typeof state !== 'object' || !('syntax' in state))
            throw new Error('Cannot project heading syntax onto this Block');
        block.setSyntax(state.syntax);
        return root;
    }
    let subDoc = root;
    let i = 0; // For reading
    let m = 0;
    const rootContainer: { root: BlockNode } = { root }; // This is an avoidable allocation.
    let container: BlockNode | { root: BlockNode } = rootContainer;
    let key: string | number = 'root'; // For writing

    function mut() {
        for (; m < i; m++) {
            const d = descent[m];
            if (typeof d === 'object')
                continue;
            if (key === 'root') {
                const wrap = container as { root: BlockNode };
                container = wrap.root;
            }
            else {
                container = (container as BlockNode)?.queryBlock?.([key]);
            }
            key = d as string | number;
        }
    }

    function applyInsert(comp: JSONOpComponent) {
        // Insert
        mut();
        const cur = container as BlockNode;
        const ref = cur?.find?.(key);
        if (typeof key === 'number') {
            const insertedState = comp.i as { name: string };
            const newBlock = ScrollPage.loadBlock(insertedState.name).create(muya, insertedState) as BlockNode;
            if (cur && newBlock) {
                if (ref)
                    cur.insertBefore?.(newBlock, ref, ChangeSource.Api);
                else
                    cur.append?.(newBlock, ChangeSource.Api);
            }

            subDoc = newBlock;
        }
        else {
            switch (key) {
                case 'checked': {
                    if (typeof comp.i === 'boolean')
                        cur?.setChecked?.(comp.i);
                    break;
                }

                case 'loose': {
                    if (typeof comp.i === 'boolean')
                        cur?.setLoose?.(comp.i);
                    break;
                }

                case 'meta':
                    if (cur?.setLoose && comp.i && typeof comp.i === 'object' && 'loose' in comp.i && typeof comp.i.loose === 'boolean') {
                        cur.meta = { ...comp.i } as NonNullable<BlockNode>['meta'];
                        cur.setLoose(comp.i.loose);
                    }
                    break;

                default:
                    debug.warn(`Unknown operation path ${key}`);
                    break;
            }
        }
    }

    function applyTextEdit(es: NonNullable<JSONOpComponent['es']>) {
        // Edit. Ok because its illegal to drop inside mixed region
        mut();
        const sd = subDoc!;
        if (sd.blockName === 'table.cell') {
            sd.align = otText.type.apply(sd.align ?? '', es) as string;
        }
        else if (sd.blockName === 'language-input') {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            if (sd.parent?.meta)
                sd.parent.meta.lang = sd.text;
            sd.update?.();
        }
        else if (sd.blockName === 'code-block') {
            // Handle modify code block type.
            if (sd.meta)
                sd.meta.type = otText.type.apply(sd.meta.type ?? '', es) as string;
        }
        else {
            sd._text = otText.type.apply(sd.text ?? '', es) as string;
            sd.update?.();
        }
    }

    for (; i < descent.length; i++) {
        const d = descent[i];

        if (Array.isArray(d)) {
            const child = drop(subDoc, d, muya, snapshot);
            if (child !== subDoc && child !== undefined) {
                mut();
                // It maybe never go into this if statement.
                if (key === 'root')
                    (container as { root: BlockNode }).root = child;
                else
                    (container as Record<string, BlockNode>)[key] = child;
                subDoc = child;
            }
        }
        else if (typeof d === 'object') {
            const comp = d as JSONOpComponent;
            if (comp.i !== undefined)
                applyInsert(comp);

            if (comp.es)
                applyTextEdit(comp.es);
        }
        else {
            subDoc = subDoc != null ? subDoc.queryBlock?.([d]) : undefined;
        }
    }

    return rootContainer.root;
}

export class Editor {
    jsonState: JSONState;
    transactions: EditTransactions;
    isUpdating = false;

    get isComposing() {
        return this._isComposing;
    }

    inlineEngine: InlineEngine;
    selection: Selection;
    searchModule: Search;
    clipboard: Clipboard;
    history: History;
    scrollPage: Nullable<ScrollPage> = null;
    textDrag: TextDrag | null = null;

    private _activeContentBlock: Nullable<Content> = null;
    private _inputSelection: Nullable<TSelectionState> | undefined;
    private _isComposing = false;
    private _resolveComposition?: (completed: boolean) => void;
    private _pendingPaste?: Promise<boolean>;
    private _compositionTarget: { revision: number; deleted: boolean; blockedCell?: Content } | null = null;

    constructor(private _muya: Muya) {
        const state = _muya.options.json || _muya.options.markdown || '';

        this.jsonState = new JSONState(_muya, state);
        this.transactions = new EditTransactions(
            this.jsonState,
            () => _muya.options,
            transaction => this._commitTransaction(transaction),
            () => _muya.runDocumentUpdate(() => this.scrollPage?.updateState(this.jsonState.getState())),
            (operation, options, preview) => this._updateBlocks(
                operation,
                options.view ?? 'incremental',
                options.selection ?? null,
                () => deepClone(preview) as TState[],
            ),
            () => this.selection.getSelectionState(),
        );
        this.inlineEngine = new InlineEngine(_muya);
        this.selection = new Selection(_muya);
        this.searchModule = new Search(_muya);
        this.clipboard = Clipboard.create(_muya);
        this.history = new History(_muya);
    }

    get activeContentBlock() {
        return this._activeContentBlock;
    }

    set activeContentBlock(block) {
        const { activeContentBlock: oldActiveContentBlock } = this;
        if (block !== oldActiveContentBlock) {
            this._activeContentBlock = block;
            if (oldActiveContentBlock)
                oldActiveContentBlock.blurHandler();

            if (block)
                block.focusHandler();
        }
    }

    init(options: { focus?: boolean } = {}) {
        registerBlocks();

        const muya = this._muya;
        const state = this.jsonState.getState();

        this.scrollPage = ScrollPage.create(muya, state);

        this._dispatchEvents();
        // Hovering a rendered link wrapper dispatches `muya-link-tools` so the
        // staged popover lights up. Cleanup is handled by `muya.destroy()` →
        // `detachAllDomEvents`.
        attachLinkMouseHandlers(muya);
        // Dropping an image file or web-link image into the editor inserts it
        // as a new `![](src)` block. Cleanup is likewise handled by
        // `detachAllDomEvents`.
        attachDragDropImageHandlers(muya);
        this.textDrag = new TextDrag(muya);
        if (options.focus !== false)
            this.focus();
    }

    private _textAtBoundary(node: Node | null, offset: number) {
        if (!isHTMLElement(node))
            return;
        const block = getBlock(node);
        if (!block?.isParent() || block.muya !== this._muya)
            return;
        if ((block.blockName === 'task-list-item' && offset <= 1) || (block.blockName === 'list-item' && offset === 0)) {
            const label = block.firstContentInDescendant();
            if (label?.parent?.parent === block)
                return label.domNode;
        }
        if (block.blockName === 'table') {
            // Native insertion after the table wrapper can detach the following block.
            const first = offset === node.childNodes.length
                ? block.lastContentInDescendant()?.nextContentInContext()
                : block.firstContentInDescendant();
            return first?.domNode;
        }
    }

    // Shift+Left can land on the checkbox or table wrapper, where native
    // insertion bypasses the text model. Home may collapse the range there.
    private _normalizeTextStart() {
        const range = this._muya.domNode.ownerDocument.getSelection();
        if (!range || this.selection.table.hasSelection)
            return;
        // A forward selection can start on the checkbox and end on the
        // trailing line marker without selecting any editable text.
        if (!range.isCollapsed && this._textAtBoundary(range.anchorNode, range.anchorOffset)?.contains(range.focusNode)
            && !range.toString()) {
            range.collapseToEnd();
            return;
        }
        const first = this._textAtBoundary(range.focusNode, range.focusOffset);
        if (!first)
            return;
        if (range.isCollapsed) {
            // A whitespace-only label renders its spaces hidden on blur.
            // Reopen it before inserting at a caret parked on the list item.
            const content = getBlock(first);
            if (content?.isContent() && content.blockName === 'paragraph.content' && /^[ \t]+$/.test(content.text))
                content.setCursor(0, 0, true);
            else
                range.collapse(first, 0);
        }
        else if (first.contains(range.anchorNode)) {
            range.extend(first, 0);
        }
    }

    private _handleTableKey(event: KeyboardEvent, inCell = false): boolean {
        if (event.defaultPrevented || event.isComposing || event.altKey)
            return false;

        const table = this.selection.table;
        if ((inCell || table.hasSelection) && table.extendByKey(event)) {
            event.preventDefault();
            return true;
        }
        if (event.metaKey || event.ctrlKey) {
            if (event.shiftKey || event.key.toLowerCase() !== 'a' || (!table.hasSelection && !inCell))
                return false;
            event.preventDefault();
            this.selection.selectAll();
            return true;
        }
        if (!table.hasSelection || (event.key !== 'Tab' && event.key !== 'Escape'))
            return false;
        event.preventDefault();
        table.enterCell(event.key === 'Tab' && event.shiftKey);
        return true;
    }

    // Paste normalization is asynchronous. Each paste needs the caret
    // produced by the previous one, not the same preedit offset.
    async pasteAfterComposition(paste: () => Promise<void>) {
        const ready = this._pendingPaste ?? new Promise<boolean>((resolve) => {
            this._resolveComposition = resolve;
        });
        this._pendingPaste = ready.then(async (completed) => {
            if (completed)
                await paste();
            return completed;
        });
        await this._pendingPaste;
    }

    private _finishComposition(completed: boolean) {
        this._compositionTarget = null;
        this._isComposing = false;
        this._resolveComposition?.(completed);
        this._resolveComposition = undefined;
        this._pendingPaste = undefined;
    }

    private _startComposition() {
        this._normalizeTextStart();
        this._inputSelection = this.selection.getSelectionState();
        this._isComposing = true;
        const { table } = this.selection;
        if (!this._inputSelection || !this._muya.canMutate)
            return;
        if (table.hasSelection && !table.isSingleCellSelected()) {
            // Multiple cells do not accept typing. Keep native IME edits
            // inside one disposable cell view until the rectangle is restored.
            const blockedCell = table.enterCell();
            if (blockedCell)
                this._compositionTarget = { revision: this.jsonState.revision, deleted: false, blockedCell };
            return;
        }
        if (!table.hasSelection && (!this.selection.getTextSelection() || document.getSelection()?.isCollapsed !== false))
            return;

        // Cut in the model before Chromium edits the DOM. The IME now owns
        // only the preedit at a single caret, never the intervening blocks.
        this.transactions.flush();
        const before = this.jsonState.revision;
        this.history.cutoff();
        this.transact(() => {
            if (table.hasSelection) {
                const cell = table.enterCell();
                if (cell) {
                    cell.text = '';
                    cell.setCursor(0, 0, true);
                }
            }
            else {
                cutSelection(this.clipboard);
            }
        }, false, this._inputSelection);
        this._inputSelection = this.selection.getSelectionState();
        const { revision } = this.jsonState;
        this._compositionTarget = { revision, deleted: before !== revision };
        this._placeCompositionCaret();
    }

    private _placeCompositionCaret() {
        const native = document.getSelection();
        if (!native?.rangeCount)
            return;
        // Range composition bypasses Content.composeHandler. After the cut,
        // keep the preedit on the correct side of the synthetic final newline.
        // _restoreSelection repaints the block, discarding this temporary node.
        const caret = this.selection.getTextSelection()?.anchor;
        if (caret && caret.block.text.endsWith('\n')) {
            const { block, offset } = caret;
            const lineEnd = block.domNode?.querySelector(`:scope > .${CLASS_NAMES.MU_LINE_END}`);
            if (lineEnd && (offset === block.text.length || onEmptyLineBeforeFinalBreak(block.text, offset))) {
                const anchor = document.createTextNode('\u200B');
                if (offset === block.text.length) {
                    lineEnd.classList.remove(CLASS_NAMES.MU_LINE_END);
                    lineEnd.after(anchor);
                }
                else {
                    lineEnd.before(anchor);
                }
                native.collapse(anchor, 0);
                return;
            }
        }
        // Chromium may never send compositionend in hidden source or at a
        // content boundary after an image. Keep the native caret in visible text.
        const { startContainer } = native.getRangeAt(0);
        const hidden = (node: Node) => node.parentElement?.closest(`.${CLASS_NAMES.MU_HIDE}`);
        const content = findContentDOM(startContainer);
        if (hidden(startContainer) || startContainer === content) {
            const text = content?.querySelector('.mu-plain-text')?.firstChild;
            if (text instanceof Text && text.length && !hidden(text))
                native.collapse(text, text.length);
        }
    }

    private _dispatchEvents() {
        const { domNode } = this._muya;

        // Native input moves the DOM caret before the input handler runs (#5258).
        this._muya.eventCenter.attachDOMEvent(domNode, 'beforeinput', (event) => {
            // Browser rich-text commands must not mutate DOM outside the document model.
            if (event instanceof InputEvent && event.inputType.startsWith('format')) {
                event.preventDefault();
                return;
            }
            // Chromium can issue a separate editing command before compositionend.
            // Native block splits and deletions invalidate the pending IME range.
            if (this._isComposing && event instanceof InputEvent && !event.isComposing
                && (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak'
                    || event.inputType === 'deleteContentBackward' || event.inputType === 'deleteContentForward'
                    || event.inputType === 'deleteWordBackward' || event.inputType === 'deleteWordForward'
                    || event.inputType === 'historyUndo' || event.inputType === 'historyRedo')) {
                event.preventDefault();
                return;
            }
            if (this._muya.isReadOnly || this._isComposing)
                return;
            // A frozen rectangle has no text caret. Chromium otherwise
            // inserts a paragraph at the editor root, outside the model.
            if (event instanceof InputEvent && this.selection.table.hasSelection
                && (event.inputType === 'insertParagraph' || event.inputType === 'insertLineBreak')) {
                event.preventDefault();
                return;
            }
            if (event instanceof InputEvent && event.inputType === 'insertText') {
                if (this.selection.table.hasSelection && event.cancelable) {
                    event.preventDefault();
                    this.transact(() => {
                        this.selection.table.replaceSingleCell(event.data ?? '');
                    }, true);
                    return;
                }
                this._normalizeTextStart();
            }
            this.transactions.flush();
            this._inputSelection = this.selection.getSelectionState();
        }, true);

        const eventHandler = (event: Event) => {
            if (this._compositionTarget) {
                if (event.type === 'compositionend') {
                    const { revision, deleted, blockedCell } = this._compositionTarget;
                    if (revision !== this.jsonState.revision || this._muya.isReadOnly)
                        return;
                    blockedCell?.update();
                    this._restoreSelection(this._inputSelection ?? null);
                    if (!blockedCell && event instanceof CompositionEvent && event.data) {
                        if (deleted)
                            this.history.continueComposition();
                        insertTextAtCursor(this.clipboard, event.data);
                    }
                }
                return;
            }
            if (this._muya.isReadOnly)
                return;
            if (!this._isContentEvent(event))
                return;
            const previewTarget = this._getPreviewClickTarget(event);
            if (previewTarget) {
                this._handlePreviewClick(previewTarget, event);
                return;
            }
            const selectionResult = this.selection.getTextSelection();
            const anchorBlock = selectionResult?.anchor.block;
            const isSelectionInSameBlock = selectionResult?.isSelectionInSameBlock;
            if (event.type === 'keydown' && event instanceof KeyboardEvent && !this._isComposing
                && this._handleTableKey(event, isSelectionInSameBlock && anchorBlock?.blockName === 'table.cell.content')) {
                return;
            }
            // Fix issue that language input can not get focus when it's empty(Firefox only)
            if (
                event.type === 'click'
                && isFirefox
                && isHTMLElement(event.target)
                && event.target.textContent === ''
                && event.target.classList.contains(CLASS_NAMES.MU_LANGUAGE_INPUT)
            ) {
                (getBlock(event.target) as Content | undefined)?.setCursor(0, 0, true);
                return;
            }

            if (selectionResult && shouldHandleIndentation(event, selectionResult, this._isComposing)) {
                if (isIndentShortcut(event))
                    handleIndentShortcut(this._muya, event, selectionResult);
                else
                    handleTabSelection(this._muya, event, selectionResult);
                return;
            }

            if (!isSelectionInSameBlock || !anchorBlock) {
                this.activeContentBlock = null;
                if (event.type === 'keyup' && selectionResult) {
                    const { anchor, focus } = selectionResult;
                    this.selection.setSelection(createTextSelectionState(anchor, focus));
                }
                return;
            }

            this.activeContentBlock = anchorBlock;
            this._dispatchContentEvent(anchorBlock, event);
        };

        merge(
            fromEvent(domNode, 'click'),
            fromEvent(domNode, 'input'),
            fromEvent(domNode, 'keydown'),
            fromEvent(domNode, 'keyup'),
            fromEvent(domNode, 'compositionend'),
            fromEvent(domNode, 'compositionstart'),
        ).subscribe((event) => {
            if (event.type === 'compositionstart')
                this._startComposition();
            const consumesInput = event.type === 'input' || event.type === 'compositionend';
            const selection = consumesInput && this._inputSelection !== undefined
                ? this._inputSelection
                : this.selection.getSelectionState();
            try {
                const isolated = isTabKey(event) || isIndentShortcut(event);
                this.transact(() => eventHandler(event), isolated, selection);
            }
            finally {
                if (event.type === 'compositionend') {
                    if (this._compositionTarget)
                        this.history.cutoff();
                    this._finishComposition(true);
                }
                if (consumesInput && !this._isComposing) {
                    this._inputSelection = undefined;
                    this.selection.notify();
                }
            }
        });
    }

    private _isContentEvent(event: Event): boolean {
        return event.target === this._muya.domNode
            || (event.target instanceof Node && !!findContentDOM(event.target));
    }

    private _dispatchContentEvent(block: Content, event: Event): void {
        switch (event.type) {
            case 'click':
                block.clickHandler(event);
                break;
            case 'input':
                block.inputHandler(event);
                break;
            case 'keydown':
                // A table selection can resume in a cell that never received
                // compositionstart. The IME still owns this keystroke.
                if (event instanceof KeyboardEvent && event.isComposing)
                    return;
                block.keydownHandler(event);
                break;
            case 'keyup':
                block.keyupHandler(event);
                break;
            case 'compositionend':
            case 'compositionstart':
                block.composeHandler(event);
                break;
        }
    }

    private _getPreviewClickTarget(event: Event): Element | null {
        if (event.type !== 'click' || !(event.target instanceof Element)
            || !event.target.closest(`.${CLASS_NAMES.MU_MATH_RENDER}, .${CLASS_NAMES.MU_RUBY_RENDER}`)) {
            return null;
        }
        return event.target;
    }

    private _handlePreviewClick(target: Element, event: Event): void {
        const block = getBlock(findContentDOM(target));
        if (block?.isContent()) {
            this.activeContentBlock = block;
            block.clickHandler(event);
        }
    }

    focus() {
        const { selection, scrollPage } = this;
        const { anchorBlock, anchorPath, anchor, focus } = selection;

        // Restore the user's last caret when it is still in the tree, so a
        // focus() triggered after a blur (e.g. the command palette) keeps
        // block-level commands operating on the block the user was editing
        // rather than the first block of the document.
        if (
            anchorBlock
            && anchor
            && focus
            && scrollPage?.queryBlock(anchorPath) === anchorBlock
        ) {
            anchorBlock.setCursor(anchor.offset, focus.offset, true);
            return;
        }

        // TODO: the cursor maybe passed by muya options.cursor, and no need to find the first leaf block.
        const firstLeafBlock = scrollPage?.firstContentInDescendant();

        if (firstLeafBlock == null)
            return;

        const cursor = {
            path: firstLeafBlock.path,
            block: firstLeafBlock,
            anchor: {
                offset: 0,
            },
            focus: {
                offset: 0,
            },
        };

        const needUpdated
            = firstLeafBlock.blockName === 'paragraph.content'
                && (firstLeafBlock as Format).checkNeedRender(cursor);

        firstLeafBlock.setCursor(0, 0, needUpdated);
    }

    transact<T>(command: () => T, isolated = false, recordSelection?: Nullable<TSelectionState>): T {
        this.transactions.flush();
        const selection = recordSelection !== undefined ? recordSelection : this.selection.getSelectionState();
        try {
            const result = this.transactions.run(command, isolated, selection);
            this.selection.notify();
            return result;
        }
        catch (error) {
            if (selection)
                this._restoreSelection(selection);
            else
                this.selection.clear();
            throw error;
        }
    }

    updateContents(operation: JSONOp, selection: Nullable<TSelectionState>, source: ChangeSource) {
        if (!this._muya.canMutate)
            return;
        return this.transactions.apply(operation, { selection, source });
    }

    replayContents(operation: JSONOp, selection: Nullable<TSelectionState>, rebuild = false) {
        if (!this._muya.canMutate)
            return;
        const focused = document.activeElement;
        try {
            return this.transactions.apply(operation, {
                selection,
                history: 'ignore',
                replay: true,
                view: rebuild ? 'rebuild' : 'incremental',
            });
        }
        finally {
            if (focused instanceof HTMLElement && focused !== document.body && focused.isConnected
                && !this._muya.domNode.contains(focused)) {
                focused.focus({ preventScroll: true });
            }
        }
    }

    private _commitTransaction(transaction: ICompletedTransaction) {
        const { operation, blockOperation, view, selection, source, history, recordSelection, replay } = transaction;
        const before = this.jsonState.rawState;
        if (history === 'separate' && operation !== null)
            this.history.recordRebuild(operation, before, recordSelection !== undefined ? recordSelection : selection);

        this.isUpdating = true;
        try {
            const commit = () => {
                this.jsonState.apply(operation);
                this._updateBlocks(blockOperation, view, selection, () => this.jsonState.getState());
                if (replay && !selection)
                    this.selection.clear();
                debug.log(JSON.stringify(operation));
                this._muya.eventCenter.emit(
                    'json-change',
                    createChangePayload(
                        operation,
                        source,
                        before,
                        this.jsonState.rawState,
                        history === 'merge' || history === 'isolated',
                        recordSelection ?? null,
                    ),
                );
            };
            if (history === 'isolated') {
                this.history.cutoff(recordSelection ?? undefined);
                try {
                    commit();
                }
                finally {
                    this.history.cutoff();
                }
            }
            else {
                commit();
            }
        }
        finally {
            this.isUpdating = false;
        }
        this.selection.notify(operation !== null);
    }

    private _updateBlocks(operation: JSONOp, view: ICompletedTransaction['view'], selection: Nullable<TSelectionState>, recover: () => TState[]) {
        if (view === 'rebuild') {
            this.scrollPage!.updateState(recover());
            this._restoreSelection(selection);
            return;
        }
        if (operation === null)
            return;
        try {
            let completed: TState[] | undefined;
            const snapshot = pick(this.scrollPage as BlockNode, operation);
            drop(snapshot, operation, this._muya, () => completed ??= recover());
            this._restoreSelection(selection);
        }
        catch (error) {
            // A completed snapshot also recovers a provisional Block update;
            // neither path may publish a half-applied tree.
            debug.error(`updateContents incremental apply failed; rebuilding from state: ${String(error)}`);
            this.scrollPage!.updateState(recover());
            this._restoreSelection(selection);
        }
    }

    private _restoreSelection(selection: Nullable<TSelectionState>) {
        if (!selection)
            return;
        const endpoints = resolveTextSelectionEndpoints(this._muya, selection);
        if (endpoints) {
            const { anchor, focus } = endpoints;
            const sameBlock = anchor.block === focus.block;
            this.activeContentBlock = sameBlock ? anchor.block : null;
            // Rebuilt blocks hide source syntax; expose the saved endpoints before mapping them to DOM nodes.
            anchor.block.update({ block: anchor.block, anchor, focus: sameBlock ? focus : anchor });
            if (!sameBlock)
                focus.block.update({ block: focus.block, anchor: focus, focus });
        }
        const restored = this.selection.setSelection(selection);
        if (!restored)
            this.scrollPage?.firstContentInDescendant()?.setCursor(0, 0, true);
    }

    /**
     * Apply a history op by rebuilding the live block tree wholesale instead of
     * walking it incrementally (`updateContents`). The op is dispatched to the
     * authoritative json state, then `ScrollPage.updateState` re-creates the DOM
     * from that state — the same safe path `setContent` uses. Used for undo/redo
     * of whole-document boundaries (e.g. exiting source-code mode) whose op
     * shapes the incremental pick/drop walker cannot apply without desyncing the
     * DOM from the json state.
     */
    rebuildContents(operation: JSONOp, selection: Nullable<TSelectionState>, source: ChangeSource, options: ITransactionOptions = {}) {
        if (!this._muya.canMutate)
            return;
        return this.transactions.apply(operation, { ...options, selection, source, view: 'rebuild' });
    }

    setContent(content: TState[] | string, autoFocus = false) {
        this.textDrag?.cancel(false);
        this.transactions.assertStandalone();
        this.transactions.cancel();
        this.selection.cancel();
        this.isUpdating = true;
        try {
            this.selection.clear();
            this._inputSelection = undefined;
            this._finishComposition(false);
            this.jsonState.setContent(content);
            this.scrollPage!.updateState(this.jsonState.getState());
            this.history.clear();
            this.searchModule.reset();
            if (autoFocus)
                this.focus();
        }
        finally {
            this.isUpdating = false;
        }
        this.selection.notify(true);
    }
}
