import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type TreeNode from '../block/base/treeNode';
import type { Muya } from '../muya';
import type { TState } from '../state/types';
import type { Nullable } from '../types';
import type { IClipboardImage } from './image';
import type Clipboard from './index';
import CodeBlockContent from '../block/content/codeBlockContent';
import LangInputContent from '../block/content/langInputContent';
import { convertIndentedParagraphs } from '../block/paragraphIndentation';
import { ScrollPage } from '../block/scrollPage';
import { parseInline } from '../inline/parser/lexer';
import { atxHeadingBody, splitAtxHeading } from '../state/headings';
import HtmlToMarkdown from '../state/htmlToMarkdown';
import { MarkdownToState } from '../state/markdownToState';
import { isAnyListState, isParagraphState, markdownListMarker } from '../state/types';
import { getClipboardImageFile, getCopyTextType, isHttpUrl, isStandaloneTableHtml, normalizePastedHTML } from '../utils/paste';
import { readFragment } from './copyData';
import { pasteClipboardImage, readClipboardImage } from './image';
import { pasteListRange, standaloneListFragment } from './listRange';
import { hasMarkdownSource } from './markdownSource';
import { mergePasteIntoHeading } from './mergePasteIntoHeading';
import { insertImageSrc, replaceImageAt, resolveImageSrc } from './pasteImage';
import { getUrlPaste, pasteUrl } from './pasteUrl';
import { PasteType } from './types';

// Selection and target captured before any block mutation.
interface IPasteContext {
    anchorBlock: Content;
    replacedRange: boolean;
    wrapperBlock: Nullable<Parent>;
    originWrapperBlock: Nullable<Parent>;
    start: { offset: number };
    end: { offset: number };
    content: string;
}

function isSingleCellSelected(clipboard: Clipboard): boolean {
    const state = clipboard.selection.table.getStateForCopy();
    if (state == null)
        return false;

    return state.children.length === 1 && state.children[0].children.length === 1;
}

function lastLeafState(state: TState): Nullable<{ text: string }> {
    const node = state as { children?: TState[]; text?: string };
    if (Array.isArray(node.children) && node.children.length > 0)
        return lastLeafState(node.children[node.children.length - 1]);

    return typeof node.text === 'string' ? (node as { text: string }) : null;
}

// Return the caret offset before the anchor's trailing text is appended.
function sewTail(states: TState[], tail: string): number {
    const leaf = lastLeafState(states[states.length - 1]);
    if (leaf == null)
        return 0;

    const offset = leaf.text.length;
    if (tail.length > 0)
        leaf.text += tail;

    return offset;
}

function insertStatesAfter(
    muya: Muya,
    wrapperBlock: Nullable<Parent>,
    states: TState[],
): Nullable<Parent> {
    let wb = wrapperBlock;
    for (const state of states) {
        const newBlock = ScrollPage.loadBlock(state.name).create(muya, state);
        wb?.parent?.insertAfter(newBlock, wb);
        wb = newBlock;
    }

    return wb;
}

function removeEmptyOriginWrapper(originWrapperBlock: Nullable<Parent>): void {
    const blockName = originWrapperBlock?.blockName;
    if (
        blockName !== 'paragraph'
        && blockName !== 'atx-heading'
        && blockName !== 'setext-heading'
    ) {
        return;
    }

    const originState = originWrapperBlock!.getState() as { text?: string };
    if (originState.text === '')
        originWrapperBlock!.remove();
}

function isSinglePlainUrl(text: string): boolean {
    return isHttpUrl(text);
}

function canPlainUrlFallbackAutoLink(
    text: string,
    content: string,
    start: { offset: number },
    end: { offset: number },
): boolean {
    const candidate
        = content.substring(0, start.offset)
            + text
            + content.substring(end.offset);

    return parseInline(candidate, { profile: 'inline' }).some(token =>
        token.type === 'auto_link_extension'
        && token.linkType === 'url'
        && token.range.start === start.offset
        && token.range.end === start.offset + text.length,
    );
}

function shouldPreserveBareUrlLinkForPaste(
    text: string,
    content: string,
    start: { offset: number },
    end: { offset: number },
): boolean {
    return isSinglePlainUrl(text) && !canPlainUrlFallbackAutoLink(text, content, start, end);
}

function seatCursorAtSeam(last: Nullable<Parent>, offset: number): void {
    last?.lastContentInDescendant()?.setCursor(offset, offset, true);
}

// Paragraphs merge inline; headings merge only into non-empty anchors.
// Return null when the pasted state must start a new block.
function inlineMergeText(state: TState, anchorHasText: boolean): Nullable<string> {
    switch (state.name) {
        case 'paragraph':
            return state.text;
        case 'atx-heading':
            return anchorHasText ? atxHeadingBody(state.text) : null;
        case 'setext-heading':
            return anchorHasText ? state.text : null;
        default:
            return null;
    }
}

// Keep the anchor's trailing text after the entire paste, not after its first line.
function finishPaste(muya: Muya, ctx: IPasteContext, remaining: TState[], tail: string, removeEmptyOrigin = false): void {
    const { anchorBlock } = ctx;

    if (remaining.length === 0) {
        const offset = anchorBlock.text.length;
        if (tail.length > 0) {
            anchorBlock.text += tail;
            anchorBlock.update();
        }
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    if (ctx.wrapperBlock?.blockName === 'atx-heading') {
        const split = splitAtxHeading(ctx.content, ctx.start.offset, ctx.end.offset);
        anchorBlock.text += split.suffix;
        anchorBlock.update();
        tail = split.tail;
    }
    const sewOffset = sewTail(remaining, tail);
    const last = insertStatesAfter(muya, ctx.wrapperBlock, remaining);
    // Without the label, the next block marker becomes checkbox text on reload.
    const taskLabel = muya.options.githubFormatting && ctx.originWrapperBlock?.isFirstChild()
        && ctx.originWrapperBlock.parent?.blockName === 'task-list-item';
    if (removeEmptyOrigin && !taskLabel)
        removeEmptyOriginWrapper(ctx.originWrapperBlock);
    seatCursorAtSeam(last, sewOffset);
}

function pasteInlineMerge(
    muya: Muya,
    ctx: IPasteContext,
    states: TState[],
    mergeText: string,
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    const rest = states.slice(1);

    if (rest.length === 0) {
        anchorBlock.text = head + mergeText + tail;
        anchorBlock.update();
        const offset = head.length + mergeText.length;
        anchorBlock.setCursor(offset, offset, true);
        // Pasting after a leading Tab must convert indentation just like typing.
        // Otherwise GitHub can absorb the new line into the preceding list.
        if (muya.options.githubFormatting && anchorBlock.blockName === 'paragraph.content'
            && /^(?: {4}| {0,3}\t)/.test(head)) {
            const cursor = anchorBlock.getCursor();
            if (cursor)
                convertIndentedParagraphs([anchorBlock], cursor);
        }

        return;
    }

    anchorBlock.text = head + mergeText;
    anchorBlock.update();
    finishPaste(muya, ctx, rest, tail);
}

function pasteNewline(
    muya: Muya,
    ctx: IPasteContext,
    states: TState[],
    head: string,
    tail: string,
): void {
    const { anchorBlock } = ctx;
    if (anchorBlock.text !== head) {
        anchorBlock.text = head;
        anchorBlock.update();
    }

    finishPaste(muya, ctx, states, tail, head.length === 0);
}

function itemParaContent(list: Parent, itemIndex: number, paraIndex: number): Nullable<Content> {
    const item = list.find(itemIndex) as Parent | undefined;
    const para = item?.find(paraIndex) as Parent | undefined;

    return para?.firstContentInDescendant() ?? null;
}

interface IListMergeSeam {
    foldedOnly: boolean;
    itemIndex: number;
    paraIndex: number;
    head: string;
    sewOffset: number;
    canFold: boolean;
    pastedCount: number;
    lastChildIndex: number;
    trailingStates: TState[];
}

// Seat the caret after a list-merge rebuilds the list block: inside the folded
// paragraph, on trailing non-list content, or on the last pasted item (which is
// spliced in after the anchor, so it is no longer the list's last descendant).
function seatListMergeCursor(muya: Muya, newList: Parent, seam: IListMergeSeam): void {
    const { foldedOnly, itemIndex, paraIndex, head, sewOffset, canFold, pastedCount, trailingStates } = seam;
    if (foldedOnly) {
        const cursor = itemParaContent(newList, itemIndex, paraIndex);
        const offset = head.length + sewOffset;
        cursor?.setCursor(offset, offset, true);

        return;
    }
    if (trailingStates.length > 0) {
        const last = insertStatesAfter(muya, newList, trailingStates);
        seatCursorAtSeam(last, sewOffset);

        return;
    }
    const lastPastedIndex = itemIndex + pastedCount - (canFold ? 1 : 0);
    const item = newList.find(lastPastedIndex) as Nullable<Parent>;
    seatCursorAtSeam(item?.find(seam.lastChildIndex) as Nullable<Parent>, sewOffset);
}

function getListPasteTarget(
    ctx: IPasteContext,
    firstState: TState,
) {
    if (!isAnyListState(firstState))
        return null;

    const listItemName = firstState.name === 'task-list' ? 'task-list-item' : 'list-item';
    const listItem = ctx.wrapperBlock?.parent;
    if (listItem?.blockName !== listItemName)
        return null;
    const listBlock = listItem?.parent;
    if (listItem == null || listBlock == null || listBlock.blockName !== firstState.name)
        return null;

    const listState = listBlock.getState();
    if (!isAnyListState(listState) || markdownListMarker(listState) !== markdownListMarker(firstState))
        return null;

    const itemIndex = listBlock.offset(listItem);
    // Loose list items may contain several paragraphs; merge at the caret paragraph.
    const paraIndex = ctx.wrapperBlock ? (listItem as Parent).offset(ctx.wrapperBlock) : 0;
    const currentItem = listState.children[itemIndex];
    const anchorPara = currentItem?.children[paraIndex];
    if (anchorPara == null || !isParagraphState(anchorPara))
        return null;

    return { firstState, listBlock, listState, itemIndex, paraIndex, currentItem, anchorPara, replacedRange: ctx.replacedRange };
}

function mergeListPaste(
    clipboard: Clipboard,
    states: TState[],
    head: string,
    tail: string,
    target: NonNullable<ReturnType<typeof getListPasteTarget>>,
): void {
    const { firstState, listBlock, listState, itemIndex, paraIndex, currentItem, anchorPara } = target;

    const sewOffset = sewTail(states, tail);
    const pastedItems = firstState.children;
    const pastedFirst = pastedItems[0].children[0];

    const lastChildIndex = pastedItems[pastedItems.length - 1].children.length - 1;
    // A whole task replacing a selection owns its checkbox. An insertion
    // into a nonempty task still appends separate tasks.
    const replaceTask = firstState.name === 'task-list' && !head && !tail
        && (target.replacedRange || !!clipboard.muya.options.githubFormatting);
    const canFold = (firstState.name !== 'task-list' || replaceTask) && isParagraphState(pastedFirst);

    const mergedChildren = [...listState.children];
    let foldedOnly = false;
    if (canFold) {
        anchorPara.text = head + pastedFirst.text;
        // The surviving suffix belongs to the last pasted item when the
        // paragraph's beginning was replaced, including its nested lists.
        if (replaceTask && currentItem.name === 'task-list-item' && pastedItems[0].name === 'task-list-item')
            currentItem.meta.checked = pastedItems[0].meta.checked;
        const suffix = (head === '' || target.replacedRange) && pastedItems.length > 1
            ? currentItem.children.splice(paraIndex + 1)
            : [];
        currentItem.children.splice(paraIndex + 1, 0, ...pastedItems[0].children.slice(1));
        pastedItems[pastedItems.length - 1].children.push(...suffix);
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems.slice(1));
        foldedOnly
            = pastedItems.length === 1
                && pastedItems[0].children.length === 1
                && states.length === 1;
    }
    else {
        anchorPara.text = head;
        if (target.replacedRange)
            pastedItems[pastedItems.length - 1].children.push(...currentItem.children.splice(paraIndex + 1));
        mergedChildren.splice(itemIndex + 1, 0, ...pastedItems);
    }

    const loose = listState.meta.loose || (!clipboard.muya.options.githubFormatting && firstState.meta.loose);
    const mergedListState = {
        ...listState,
        meta: { ...listState.meta, loose },
        children: mergedChildren,
    };

    const newList = ScrollPage.loadBlock(mergedListState.name).create(
        clipboard.muya,
        mergedListState,
    );
    listBlock.replaceWith(newList);

    seatListMergeCursor(clipboard.muya, newList as Parent, {
        foldedOnly,
        itemIndex,
        paraIndex,
        head,
        sewOffset,
        canFold,
        pastedCount: pastedItems.length,
        lastChildIndex: pastedItems.length === 1 && canFold ? paraIndex + lastChildIndex : lastChildIndex,
        trailingStates: states.slice(1),
    });
}

// Compact the incoming fragment before merging so existing nested siblings
// are untouched. The transaction restores separators required for parsing.
function compactPastedLists(states: TState[]) {
    for (const state of states) {
        if (isAnyListState(state)) {
            state.meta.loose = false;
            delete state.meta.autoLoose;
        }
        if ('children' in state)
            compactPastedLists(state.children);
    }
}

// A different list kind replacing an entire label belongs at the same
// level. Nesting it directly after a checkbox turns its marker into text.
function replaceEmptyListItem(muya: Muya, ctx: IPasteContext, states: TState[]): boolean {
    const item = ctx.wrapperBlock?.parent;
    const list = item?.parent;
    const incoming = states[0];
    if (!ctx.wrapperBlock?.isFirstChild() || !list || !item
        || (item.blockName !== 'list-item' && item.blockName !== 'task-list-item')
        || states.length !== 1 || !isAnyListState(incoming)) {
        return false;
    }
    const original = list.getState();
    if (!isAnyListState(original))
        return false;

    const at = list.offset(item);
    const before = original.children.slice(0, at);
    const after = original.children.slice(at + 1);
    const finalItem = incoming.children[incoming.children.length - 1];
    if (!finalItem?.children.length)
        return false;
    const last = finalItem.children.length - 1;
    finalItem.children.push(...original.children[at].children.slice(1));

    const replacement = ScrollPage.loadBlock(incoming.name).create(muya, incoming);
    list.replaceWith(replacement);
    const parent = replacement.parent!;
    if (before.length) {
        const leading = { ...original, children: before } as TState;
        parent.insertBefore(ScrollPage.loadBlock(leading.name).create(muya, leading), replacement);
    }
    if (after.length) {
        const trailing = { ...original, children: after } as TState;
        if (isAnyListState(trailing) && 'start' in trailing.meta)
            trailing.meta = { ...trailing.meta, start: trailing.meta.start + at + 1 };
        parent.insertAfter(ScrollPage.loadBlock(trailing.name).create(muya, trailing), replacement);
    }
    const finalBlock = replacement.lastChild as Parent;
    const target = finalBlock.find(last) as Parent;
    seatCursorAtSeam(target, lastLeafState(finalItem.children[last])?.text.length ?? 0);
    return true;
}

function applyParsedPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    markdown: string,
    fragment?: TState[],
): void {
    const { muya } = clipboard;
    const { anchorBlock, start, end, content } = ctx;

    // Literal plain-text insertion handles whitespace that block parsing would discard.
    if (markdown.trim().length === 0)
        return;

    const quote = fragment?.[0];
    if (quote?.name === 'block-quote' && ctx.wrapperBlock?.parent?.blockName === 'block-quote')
        fragment = quote.children;

    const states = fragment ?? new MarkdownToState({
        ...muya.options,
        githubAlerts: muya.options.githubAlerts && ctx.wrapperBlock?.parent?.isScrollPage === true,
    }).generate(markdown);

    if (states.length === 0)
        return;
    if (muya.options.githubFormatting)
        compactPastedLists(states);

    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);

    const remaining = mergePasteIntoHeading(
        anchorBlock,
        ctx.wrapperBlock,
        states,
        { startOffset: start.offset, endOffset: end.offset },
    );
    if (remaining !== states) {
        finishPaste(muya, ctx, remaining, tail);

        return;
    }

    const listTarget = getListPasteTarget(ctx, states[0]);
    if (listTarget) {
        mergeListPaste(clipboard, states, head, tail, listTarget);
        return;
    }

    if (muya.options.githubFormatting && !head && !tail && replaceEmptyListItem(muya, ctx, states))
        return;

    let mergeText = inlineMergeText(states[0], head.length > 0);

    // Pasting into a link destination `[text](|)`: a pasted whole markdown link
    // (e.g. a URL the clipboard delivered as a smart-link `[Title](url)`) must
    // contribute only its URL, otherwise it nests as `[text]([Title](url))`.
    if (mergeText != null && head.endsWith('](') && tail.startsWith(')')) {
        const linkMatch = mergeText.match(/^\[.*?\]\((.*)\)$/);
        if (linkMatch)
            mergeText = linkMatch[1];
    }

    if (mergeText != null)
        pasteInlineMerge(muya, ctx, states, mergeText, head, tail);
    else
        pasteNewline(muya, ctx, states, head, tail);
}

function applyLiteralPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    initialMarkdown: string,
): void {
    const { anchorBlock, start, end, content } = ctx;
    let markdown = initialMarkdown;

    if (
        anchorBlock.blockName === 'table.cell.content'
        && clipboard.selection.table.hasSelection
    ) {
        if (!isSingleCellSelected(clipboard))
            return;

        anchorBlock.text = markdown.trim().replace(/\n/g, '<br/>');
        const offset = anchorBlock.text.length;
        anchorBlock.setCursor(offset, offset, true);
        clipboard.selection.table.clear();

        return;
    }

    // A language input accepts only the first line and must update the owning code block.
    if (anchorBlock.blockName === 'language-input') {
        const firstLine = initialMarkdown.split('\n')[0];
        const newLang
            = content.substring(0, start.offset)
                + firstLine
                + content.substring(end.offset);
        const offset = start.offset + firstLine.length;
        if (anchorBlock instanceof LangInputContent)
            anchorBlock.updateLanguage(newLang);
        else
            anchorBlock.text = newLang;
        anchorBlock.setCursor(offset, offset, true);

        return;
    }

    // Table cells preserve line breaks as <br/> within a single Markdown row.
    if (anchorBlock.blockName === 'table.cell.content')
        markdown = markdown.trim().replace(/\n/g, '<br/>');

    anchorBlock.text
        = content.substring(0, start.offset)
            + markdown
            + content.substring(end.offset);
    const offset = start.offset + markdown.length;
    anchorBlock.setCursor(offset, offset, true);
    if (
        anchorBlock instanceof CodeBlockContent
        && anchorBlock.outContainer
        && /html-block|math-block|diagram/.test(
            anchorBlock.outContainer.blockName,
        )
    ) {
        // The first attachment is the preview; narrow its shape before invoking update.
        const head = anchorBlock.outContainer.attachments.head;
        const updater = head as TreeNode & { update?: (text: string) => void };
        if (typeof updater.update === 'function')
            updater.update(anchorBlock.text);
    }
}

// Plain-text block HTML keeps its first line literal at the caret; remaining lines form an HTML block.
function applyPlainTextBlockHtml(clipboard: Clipboard, ctx: IPasteContext, text: string): void {
    const { anchorBlock, start, end, content } = ctx;
    const head = content.substring(0, start.offset);
    const tail = content.substring(end.offset);
    const lines = text.trim().split('\n');

    anchorBlock.text = head + lines[0] + tail;
    anchorBlock.update();
    const offset = head.length + lines[0].length;
    anchorBlock.setCursor(offset, offset, true);

    if (lines.length === 1)
        return;

    const htmlState = { name: 'html-block', text: lines.slice(1).join('\n') };
    const newBlock = ScrollPage.loadBlock(htmlState.name).create(clipboard.muya, htmlState);
    ctx.wrapperBlock?.parent?.insertAfter(newBlock, ctx.wrapperBlock);
}

// Block-level HTML renders as a live HTML block instead of a fenced code block.
function applyHtmlBlockPaste(
    clipboard: Clipboard,
    ctx: IPasteContext,
    text: string,
): void {
    const { muya } = clipboard;
    const { wrapperBlock, originWrapperBlock } = ctx;
    const state = {
        name: 'html-block',
        text: text.trim(),
    };
    const newBlock = ScrollPage.loadBlock(state.name).create(muya, state);
    wrapperBlock?.parent?.insertAfter(newBlock, wrapperBlock);

    removeEmptyOriginWrapper(originWrapperBlock);

    const offset = state.text.length;
    newBlock.lastContentInDescendant().setCursor(offset, offset, true);
}

// Clipboard values must be captured before async work can detach the DataTransfer.
interface IPasteData {
    fragment?: TState[];
    text: string;
    html: string;
    imageFile: File | null;
    pasteType: PasteType;
    internalImage?: IClipboardImage | null;
}

// Code and language fields need literal characters, not Markdown markers.
// Parse in an inert template so pasted markup never enters the live page.
function literalClipboardText(html: string): string {
    const template = document.createElement('template');
    template.innerHTML = html;
    const fragment = template.content;
    for (const node of fragment.querySelectorAll('script, style, template, noscript'))
        node.remove();
    for (const br of fragment.querySelectorAll('br'))
        br.replaceWith('\n');
    for (const block of fragment.querySelectorAll('p, div, li, pre, tr, h1, h2, h3, h4, h5, h6')) {
        if (block.nextSibling && !block.textContent?.endsWith('\n') && !block.nextSibling.textContent?.startsWith('\n'))
            block.after('\n');
    }
    return fragment.textContent ?? '';
}

function applyNormalizedPaste(
    clipboard: Clipboard,
    anchorBlock: Content,
    text: string,
    html: string,
    pasteType: PasteType,
    fragment?: TState[],
    replacedRange = false,
): void {
    const { bulletListMarker, githubFormatting } = clipboard.muya.options;
    const copyType = getCopyTextType(html, text, pasteType);

    const { start, end } = anchorBlock.getCursor()!;
    const { text: content } = anchorBlock;
    const wrapperBlock = anchorBlock.getAnchor();
    const ctx: IPasteContext = {
        anchorBlock,
        replacedRange,
        wrapperBlock,
        originWrapperBlock: wrapperBlock,
        start,
        end,
        content,
    };

    if (/html|text/.test(copyType)) {
        if (anchorBlock.blockName === 'codeblock.content' || anchorBlock.blockName === 'language-input') {
            applyLiteralPaste(clipboard, ctx, text || literalClipboardText(html));
            return;
        }
        const markdown
            = copyType === 'html'
                ? new HtmlToMarkdown({ bulletListMarker, githubFormatting }).generate(html)
                : text;

        // Even a single pasted line can introduce block syntax such as a heading or list.
        const isPlainInlineSpaces = /^ +$/.test(text);

        if (anchorBlock.blockName === 'table.cell.content' || isPlainInlineSpaces)
            applyLiteralPaste(clipboard, ctx, isPlainInlineSpaces ? text : markdown);
        else
            applyParsedPaste(clipboard, ctx, markdown, fragment);
    }
    else if (pasteType === PasteType.PASTE_AS_PLAIN_TEXT) {
        applyPlainTextBlockHtml(clipboard, ctx, text);
    }
    else {
        applyHtmlBlockPaste(clipboard, ctx, text);
    }
}

async function applyTextPaste(
    clipboard: Clipboard,
    anchorBlock: Content,
    text: string,
    data: IPasteData,
): Promise<void> {
    let { html } = data;
    const { pasteType } = data;
    // Preserve source provenance before synthetic URL/table HTML promotion.
    const hasClipboardHtml = html !== '';
    if (text.length > 0 && hasMarkdownSource(html))
        html = '';

    // Firefox can supply a pasted URL without HTML.
    if (isHttpUrl(text) && !html) {
        const link = document.createElement('a');
        link.setAttribute('href', text);
        link.textContent = text;
        html = link.outerHTML;
    }

    // Apple Numbers may supply table HTML only in text/plain; route it through HTML conversion.
    if (!html && isStandaloneTableHtml(text))
        html = text;

    const selection = clipboard.selection.getTextSelection();
    const revision = selection?.isSelectionInSameBlock === false ? clipboard.muya.editor.jsonState.revision : undefined;
    const cursorBeforeNormalize = anchorBlock.getCursor();

    html = await normalizePastedHTML(html, {
        fetchLinkHtml: clipboard.muya.options.fetchLinkHtml,
        resolveLinkTitles: pasteType === PasteType.NORMAL,
        preserveBareUrlLinks: hasClipboardHtml
            && cursorBeforeNormalize != null
            && shouldPreserveBareUrlLinkForPaste(
                text,
                anchorBlock.text,
                cursorBeforeNormalize.start,
                cursorBeforeNormalize.end,
            ),
    });
    const { muya } = clipboard;
    const current = clipboard.selection.getTextSelection();
    if (!selection || !current || !muya.canMutate || (revision !== undefined && revision !== muya.editor.jsonState.revision)
        || !muya.isBlockInDocument(anchorBlock)
        || (['anchor', 'focus'] as const).some(edge => current[edge]?.block !== selection[edge]?.block
            || current[edge]?.offset !== selection[edge]?.offset)) {
        return;
    }

    // Async conversion must finish before deleting anything. Both changes
    // share a synchronous history entry and one final spacing decision.
    muya.transact(() => {
        const fragment = data.fragment;
        const incoming = fragment?.[0];
        if (muya.options.githubFormatting && fragment && incoming
            && (fragment.length > 1 || isAnyListState(incoming) || incoming.name === 'block-quote')) {
            compactPastedLists(fragment);
            if (pasteListRange(clipboard, current, fragment))
                return;
            // Multi-block fragments retain open edges only for matching ranges.
            data.fragment = fragment.length === 1 ? standaloneListFragment(fragment) : undefined;
        }
        let target = anchorBlock;
        if (!current.isSelectionInSameBlock) {
            clipboard.cutHandler();
            const next = clipboard.selection.getTextSelection()?.anchor.block;
            if (!next?.getCursor())
                throw new Error('Missing insertion point after range deletion');
            target = next;
        }
        applyNormalizedPaste(clipboard, target, text, html, pasteType, data.fragment, !current.isSelectionInSameBlock);
    });
}

async function pasteInternalImageText(clipboard: Clipboard, data: IPasteData): Promise<void> {
    if (clipboard.selection.getTextSelection()?.isSelectionInSameBlock === false)
        clipboard.cutHandler();
    // Cutting from a language input can replace its entire code block with a paragraph.
    const textTarget = clipboard.selection.getTextSelection()?.anchor.block;
    if (textTarget)
        await applyTextPaste(clipboard, textTarget, data.text, { ...data, html: '' });
}

async function pasteExternalData(clipboard: Clipboard, data: IPasteData, target: Content): Promise<void> {
    const { muya } = clipboard;
    const { imageFile, pasteType } = data;
    const selectedImage = clipboard.selection.image;
    if (selectedImage && pasteType === PasteType.NORMAL) {
        const { block, imageInfo: { token } } = selectedImage;
        const range = { ...token.range };
        const original = block.text.slice(range.start, range.end);
        const src = await resolveImageSrc(clipboard, imageFile);
        // A stale image paste must not fall through into a different text selection.
        if (muya.isReadOnly || !muya.isBlockInDocument(block)
            || block.text.slice(range.start, range.end) !== original) {
            return;
        }
        if (src !== null) {
            await replaceImageAt(clipboard, block, range, src);
            return;
        }
    }

    const selection = clipboard.selection.getTextSelection();
    if (!selection)
        return;

    const { isSelectionInSameBlock, anchor } = selection;
    const anchorBlock = anchor.block;
    if (!anchorBlock || anchorBlock !== target || muya.isReadOnly || !muya.isBlockInDocument(anchorBlock))
        return;

    // Normalize newlines before computing offsets or splitting lines.
    const text = data.text.replace(/\r\n?/g, '\n');
    if (isSelectionInSameBlock && !imageFile && !clipboard.selection.image) {
        const urlPaste = getUrlPaste(clipboard, anchorBlock, text, pasteType);
        if (urlPaste) {
            pasteUrl(clipboard, anchorBlock, urlPaste);
            return;
        }
    }

    if (pasteType === PasteType.NORMAL) {
        const src = await resolveImageSrc(clipboard, imageFile);
        if (src !== null) {
            await insertImageSrc(clipboard, anchorBlock, src);
            return;
        }
    }

    if (muya.isReadOnly || !muya.isBlockInDocument(target))
        return;
    await applyTextPaste(clipboard, anchorBlock, text, data);
}

async function applyPaste(clipboard: Clipboard, data: IPasteData): Promise<void> {
    const target = clipboard.selection.image?.block ?? clipboard.selection.getTextSelection()?.anchor.block;
    if (!target || clipboard.muya.isReadOnly || !clipboard.muya.isBlockInDocument(target))
        return;

    // Replacing the preedit DOM can suppress Chromium's compositionend.
    // Keep the clipboard snapshot, never the event or a pre-commit offset.
    if (clipboard.muya.editor?.isComposing) {
        return clipboard.muya.editor.pasteAfterComposition(async () => {
            if (clipboard.selection.getTextSelection()?.anchor.block === target)
                await applyPaste(clipboard, data);
        });
    }

    if (data.pasteType === PasteType.PASTE_AS_PLAIN_TEXT && clipboard.selection.image)
        clipboard.cutHandler();

    if (data.pasteType === PasteType.NORMAL && data.internalImage) {
        if (/^(?:codeblock\.content|language-input)$/.test(target.blockName))
            await pasteInternalImageText(clipboard, data);
        else
            await pasteClipboardImage(clipboard, data.internalImage);
        return;
    }

    if (data.pasteType === PasteType.NORMAL && data.imageFile && clipboard.muya.options.clipboardBitmap) {
        await pasteClipboardImage(clipboard, data.imageFile);
        return;
    }
    await pasteExternalData(clipboard, data, target);
}

export function pasteSelection(
    clipboard: Clipboard,
    event: ClipboardEvent,
    // DataTransfer is valid only during event dispatch; recursive paste calls reuse this snapshot.
    rawText?: string,
    rawHtml?: string,
): Promise<void> {
    event.preventDefault();
    event.stopPropagation();

    if (!event.clipboardData)
        return Promise.resolve();

    const text = rawText ?? event.clipboardData.getData('text/plain');
    const html = rawHtml ?? event.clipboardData.getData('text/html');
    const imageFile = getClipboardImageFile(event.clipboardData);

    const trusted = clipboard.pasteType === PasteType.NORMAL ? readFragment(event.clipboardData, text) : undefined;
    const fragment = clipboard.muya.options.githubFormatting || trusted?.length === 1 ? trusted : undefined;
    return applyPaste(clipboard, { text, html, fragment, imageFile, pasteType: clipboard.pasteType, internalImage: readClipboardImage(html, text) });
}

// Treat the supplied text as Markdown source without synthesizing rich HTML.
export function pastePlainText(clipboard: Clipboard, text: string): Promise<void> {
    return applyPaste(clipboard, {
        text,
        html: '',
        imageFile: null,
        pasteType: PasteType.PASTE_AS_PLAIN_TEXT,
    });
}
