import type Parent from '../block/base/parent';
import type { Muya } from '../muya';
import type { IResolvedTextSelection } from '../selection/types';
import type { Nullable } from '../types';
import type { IClipboardPayload } from './copyData';
import Format from '../block/base/format';
import { CLASS_NAMES } from '../config';
import { classifyInputKind } from '../history';
import { isClipboardEvent, isInputEvent, isKeyboardEvent } from '../utils';
import { getBlockClipboardData, getClipboardData, writeClipboardData } from './copyData';
import { cutSelection, deleteTableSelection, insertTextAtCursor } from './cut';
import { cutListRange, forgetListCut } from './listRange';
import { pastePlainText, pasteSelection } from './paste';
import { pasteImageSrc } from './pasteImage';
import { CopyType, PasteType } from './types';

// Only editing keys may replace the selection; unknown hardware/navigation keys
// must stay harmless (#5900), as must modifier shortcuts such as Ctrl+C (#3491).
export function shouldCrossBlockCut(key: string, metaKey: boolean, ctrlKey: boolean): boolean {
    if (metaKey || ctrlKey)
        return false;

    return key === 'Backspace' || key === 'Delete' || key === 'Enter' || Array.from(key).length === 1;
}

const FOREIGN_INPUT_TYPES = new Set([
    'deleteByCut',
    'deleteByDrag',
    'deleteCompositionText',
    'insertCompositionText',
    'insertFromDrop',
    'insertFromPaste',
    'insertFromPasteAsQuotation',
    'insertLineBreak',
    'insertParagraph',
]);

export function crossBlockReplacement(inputType: string, data: Nullable<string>): Nullable<string> {
    if (FOREIGN_INPUT_TYPES.has(inputType))
        return null;

    switch (classifyInputKind(inputType)) {
        case 'delete':
            return '';
        case 'insert':
            return data ?? '';
        default:
            return null;
    }
}

// Chromium can remove the editable span along with the final autolink or image.
function deletesAtomicContent({ anchor, focus }: IResolvedTextSelection): boolean {
    const { domNode, text, blockName } = anchor.block;
    return (blockName === 'paragraph.content' || blockName === 'table.cell.content') && text.length > 0
        && Math.abs(anchor.offset - focus.offset) === text.length
        && !!domNode?.querySelector(`.${CLASS_NAMES.MU_AUTO_LINK_EXTENSION}, .${CLASS_NAMES.MU_INLINE_IMAGE}`);
}

class Clipboard {
    public copyType: CopyType = CopyType.NORMAL;
    public pasteType: PasteType = PasteType.NORMAL;
    public copyInfo: string = '';

    get selection() {
        return this.muya.editor.selection;
    }

    get scrollPage() {
        return this.muya.editor.scrollPage;
    }

    static create(muya: Muya) {
        const clipboard = new Clipboard(muya);
        clipboard._listen();

        return clipboard;
    }

    constructor(public muya: Muya) {}

    private _listen() {
        const ownsEvent = () => {
            if (this.muya.hasFocus())
                return true;
            return this.muya.isReadOnly
                && !document.activeElement?.matches('input, textarea, [contenteditable="true"]')
                && this.muya.domNode.contains(document.getSelection()?.anchorNode ?? null);
        };

        const copyCutHandler = (event: Event) => {
            if (!ownsEvent() || !isClipboardEvent(event))
                return;
            event.preventDefault();
            event.stopPropagation();

            const isCut = event.type === 'cut';
            if (isCut && this.muya.isReadOnly)
                return;

            this.copyHandler(event);

            if (isCut && this.muya.options.githubFormatting)
                cutListRange(this);
            else if (isCut)
                this.cutHandler();
        };

        const keydownHandler = (event: Event) => {
            if (this.muya.isReadOnly)
                return;
            if (!ownsEvent() || !isKeyboardEvent(event))
                return;
            const { key, metaKey } = event;

            if (this.selection.table.hasSelection) {
                if (!metaKey && (key === 'Backspace' || key === 'Delete')) {
                    event.preventDefault();
                    deleteTableSelection(this);
                }
                return;
            }

            const { isSelectionInSameBlock } = this.selection.getTextSelection() ?? {};
            if (isSelectionInSameBlock)
                return;

            // Printable keys are replaced in beforeinput, once the actual text
            // is known. Cutting on keydown commits an intermediate empty item.
            if (event.isComposing || event.keyCode === 229 || Array.from(key).length === 1)
                return;
            if (!shouldCrossBlockCut(key, metaKey, event.ctrlKey))
                return;

            // Enter over a cross-block selection: suppress the corrupting native
            // Enter and mirror the same-block path — delete then split (#2443).
            if (key === 'Enter') {
                event.preventDefault();
                this.cutHandler();
                const block = this.muya.editor.activeContentBlock;
                if (block instanceof Format && (!event.shiftKey || block.blockName === 'paragraph.content'))
                    block.enterHandler(event);
                return;
            }

            if (key === 'Backspace' || key === 'Delete')
                event.preventDefault();

            this.cutHandler();
        };

        const beforeInputHandler = (event: Event) => {
            if (this.muya.isReadOnly)
                return;
            if (!ownsEvent() || !isInputEvent(event) || !event.cancelable)
                return;

            const replacement = crossBlockReplacement(event.inputType, event.data);
            const native = document.getSelection();
            if (replacement == null || !native || native.isCollapsed || !native.rangeCount)
                return;

            const selection = this.selection.getTextSelection();
            if (!selection)
                return;
            if (selection.isSelectionInSameBlock) {
                if (!replacement) {
                    if (!deletesAtomicContent(selection))
                        return;
                }
                else {
                    // Shift+Right can reach the next checkbox while both model
                    // endpoints still resolve to the previous label. Native
                    // replacement would then remove the list wrapper.
                    const range = native.getRangeAt(0);
                    const end = range.endContainer;
                    const endsOnCheckbox = end instanceof Element && end.classList.contains(CLASS_NAMES.MU_TASK_LIST_ITEM);
                    const images = selection.anchor.block.domNode?.querySelectorAll(`.${CLASS_NAMES.MU_INLINE_IMAGE}`);
                    const includesImage = images?.length && Array.from(images).some(image => range.intersectsNode(image));
                    if (!endsOnCheckbox && !includesImage) {
                        return;
                    }
                }
            }

            event.preventDefault();
            this.replaceSelectionWithText(replacement);
        };

        const pasteHandler = (event: Event) => {
            if (ownsEvent() && isClipboardEvent(event))
                this.pasteHandler(event);
        };

        const { eventCenter } = this.muya;

        eventCenter.attachDOMEvent(document, 'copy', copyCutHandler);
        eventCenter.attachDOMEvent(document, 'cut', copyCutHandler);
        eventCenter.attachDOMEvent(document, 'paste', pasteHandler);
        eventCenter.attachDOMEvent(document, 'keydown', event => this.muya.transact(() => keydownHandler(event)));
        eventCenter.attachDOMEvent(document, 'beforeinput', event => this.muya.transact(() => beforeInputHandler(event)));
    }

    getClipboardData(): IClipboardPayload {
        return getClipboardData(this);
    }

    copyHandler(event: ClipboardEvent): void {
        forgetListCut(this);
        writeClipboardData(this, event);
    }

    replaceSelectionWithText(text: string): void {
        if (!this.muya.canMutate)
            return;
        this.muya.transact(() => {
            cutSelection(this);
            if (text)
                insertTextAtCursor(this, text);
        });
    }

    cutHandler(): void {
        if (!this.muya.canMutate)
            return;
        this.muya.transact(() => cutSelection(this));
    }

    pasteHandler(
        event: ClipboardEvent,
        rawText?: string,
        rawHtml?: string,
    ): Promise<void> {
        if (!this.muya.canMutate)
            return Promise.resolve();
        return pasteSelection(this, event, rawText, rawHtml);
    }

    copyAsMarkdown() {
        this.copyType = CopyType.COPY_AS_MARKDOWN;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    copyAsHtml() {
        this.copyType = CopyType.COPY_AS_HTML;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    copyAsRich() {
        this.copyType = CopyType.COPY_AS_RICH;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }

    // Copies the whole block; resolves false when the clipboard refuses the write. Uses the
    // Clipboard API, not execCommand: the block menu has taken focus from the editor (#5808).
    async copyBlockAs(block: Parent, copyType: CopyType): Promise<boolean> {
        const { html, text } = getBlockClipboardData(this, block, copyType);
        try {
            if (html) {
                await navigator.clipboard.write([new ClipboardItem({
                    'text/html': new Blob([html], { type: 'text/html' }),
                    'text/plain': new Blob([text], { type: 'text/plain' }),
                })]);
            }
            else {
                await navigator.clipboard.writeText(text);
            }
            return true;
        }
        catch {
            return false;
        }
    }

    // Read explicitly: Chromium no longer dispatches paste for execCommand('paste').
    async pasteAsPlainText(): Promise<void> {
        const target = this.selection.getTextSelection()?.anchor.block;
        const text = await this._readClipboardText();
        if (this.muya.isReadOnly || !this.muya.isBlockInDocument(target))
            return;
        if (this.selection.getTextSelection()?.anchor.block !== target)
            return;
        if (text)
            await pastePlainText(this, text);
    }

    pasteImage(src: string): Promise<void> {
        return pasteImageSrc(this, src);
    }

    private async _readClipboardText(): Promise<string> {
        // Sandboxed hosts supply a clipboard bridge; standalone browsers use the Clipboard API.
        const reader = this.muya.options.clipboardText;
        if (typeof reader === 'function') {
            try {
                return await reader();
            }
            catch {
                return '';
            }
        }

        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
            try {
                return await navigator.clipboard.readText();
            }
            catch {
                return '';
            }
        }

        return '';
    }

    copy(type: CopyType, info: string) {
        this.copyType = type;
        this.copyInfo = info;
        document.execCommand('copy');
        this.copyType = CopyType.NORMAL;
    }
}

export default Clipboard;
