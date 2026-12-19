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
    // Tab on an empty line defers code conversion until text arrives.
    // Joining the following paragraph bypasses the normal input event.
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
    const current = content.outMostBlock;
    // Nested paragraphs can be siblings inside the same quote or item.
    // Only intercept pending indentation, never cross a container boundary.
    const paragraph = content.parent;
    if (paragraph && paragraph !== current && paragraph.blockName === 'paragraph') {
        const sibling = backward ? paragraph.prev : paragraph.next;
        if (sibling?.isParent() && sibling.blockName === 'paragraph' && atEdge(content, paragraph, backward)) {
            return backward
                ? joinIndentedParagraph(sibling, paragraph, event)
                : joinIndentedParagraph(paragraph, sibling, event);
        }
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
