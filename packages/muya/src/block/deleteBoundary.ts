import type Content from './base/content';
import type Parent from './base/parent';
import { atxHeadingBodyRange, atxHeadingPrefixLength } from '../state/headings';
import { isHiddenByFold } from './folding';
import { convertIndentedParagraphs } from './paragraphIndentation';

function firstEditable(block: Parent) {
    // The first child of a fenced block edits its language, not its body.
    return block.blockName === 'code-block'
        ? block.lastContentInDescendant()
        : block.firstContentInDescendant();
}

function bodyStart(content: Content) {
    return content.parent?.blockName === 'atx-heading' ? atxHeadingPrefixLength(content.text) : 0;
}

function blank(block: Parent) {
    return block.blockName === 'paragraph' && block.firstContentInDescendant()?.text === '';
}

function atEdge(content: Content, current: Parent, backward: boolean) {
    const cursor = content.getCursor();
    if (!cursor?.isCollapsed)
        return false;

    const offset = cursor.start.offset;
    if (!backward)
        return offset === content.text.length && content === current.lastContentInDescendant();

    return (offset === 0 || offset === bodyStart(content))
        && (content === firstEditable(current) || content === current.firstContentInDescendant());
}

function appendParagraph(left: Parent, right: Parent) {
    const target = left.lastContentInDescendant();
    const source = right.firstContentInDescendant();
    if (!target || !source || isHiddenByFold(target))
        return;

    // A list or quote can end in a code block or table rather than a paragraph.
    const kind = target.parent?.blockName;
    if (kind !== 'paragraph' && kind !== 'atx-heading' && kind !== 'setext-heading')
        return;

    const text = target.text;
    const offset = kind === 'atx-heading' ? atxHeadingBodyRange(text).end : text.length;
    const addition = kind === 'paragraph' ? source.text : source.text.replaceAll('\n', '<br/>');
    target.muya.editor.history.cutoff();
    target.text = text.slice(0, offset) + addition + text.slice(offset);
    right.remove();
    target.setCursor(offset, offset, true);
}

function joinIndentedParagraph(left: Parent, right: Parent, event: KeyboardEvent) {
    // Four columns from Tab now produce an empty code block before typing.
    if (left.blockName === 'code-block') {
        const state = left.getState();
        const code = left.lastContentInDescendant();
        const source = right.firstContentInDescendant();
        if (state.name !== 'code-block' || state.meta.type !== 'indented' || !code || code.text || !source?.text)
            return false;
        event.preventDefault();
        code.muya.editor.history.cutoff();
        code.text = source.text;
        right.remove();
        code.setCursor(0, 0, true);
        return true;
    }
    const target = left.firstContentInDescendant();
    if (!target || !/^(?: {4}| {0,3}\t)[ \t]*$/.test(target.text))
        return false;
    event.preventDefault();
    appendParagraph(left, right);
    const cursor = target.getCursor();
    if (cursor)
        convertIndentedParagraphs([target], cursor);
    return true;
}

const paragraphHosts = new Set(['bullet-list', 'order-list', 'task-list', 'block-quote', 'atx-heading', 'setext-heading']);

// Resolve document boundaries before the ordinary merge can descend into
// another container. Within a list or quote the block-specific handlers own the edit.
export function handleBoundaryDelete(content: Content, event: KeyboardEvent) {
    const backward = event.key === 'Backspace';
    // Chromium can skip a rendered terminal newline and delete into the
    // adjacent paragraph, detaching its DOM without removing its model.
    if (content.blockName === 'paragraph.content' && content.text.includes('\n')) {
        const cursor = content.getCursor();
        if (cursor?.isCollapsed) {
            const index = cursor.start.offset - (backward ? 1 : 0);
            if (content.text[index] === '\n') {
                event.preventDefault();
                content.muya.editor.history.cutoff();
                content.text = content.text.slice(0, index) + content.text.slice(index + 1);
                content.setCursor(index, index, true);
                return true;
            }
        }
    }
    const current = content.outMostBlock;
    // Nested paragraphs can be siblings inside the same quote or item.
    // Only intercept pending indentation, never cross a container boundary.
    const block = content.blockName === 'codeblock.content' ? content.parent?.parent : content.parent;
    if (block && block !== current && (block.blockName === 'paragraph' || block.blockName === 'code-block')
        && atEdge(content, block, backward)) {
        const left = backward ? block.prev : block;
        const right = backward ? block : block.next;
        if (right?.blockName === 'paragraph' && (left?.blockName === 'paragraph' || left?.blockName === 'code-block'))
            return joinIndentedParagraph(left, right, event);
    }
    if (!current || !atEdge(content, current, backward))
        return false;

    const adjacent = backward ? current.prev : current.next;
    if (!adjacent?.isParent())
        return false;
    if (isHiddenByFold(adjacent)) {
        event.preventDefault();
        return true;
    }

    const left = backward ? adjacent : current;
    const right = backward ? current : adjacent;
    const empty = blank(left) ? left : blank(right) ? right : null;
    if (empty) {
        const target = empty === left ? firstEditable(right) : left.lastContentInDescendant();
        event.preventDefault();
        if (target) {
            const position = empty === left ? bodyStart(target) : target.text.length;
            content.muya.editor.history.cutoff();
            empty.remove();
            target.setCursor(position, position, true);
        }
        return true;
    }

    if (right.blockName === 'paragraph') {
        if (left.blockName === 'paragraph')
            return joinIndentedParagraph(left, right, event);
        if (left.blockName === 'code-block' && joinIndentedParagraph(left, right, event))
            return true;
        event.preventDefault();
        if (paragraphHosts.has(left.blockName))
            appendParagraph(left, right);
        return true;
    }
    if (backward)
        return false;

    event.preventDefault();
    return true;
}
