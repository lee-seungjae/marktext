import type Content from './base/content';
import type Parent from './base/parent';
import { atxHeadingBodyRange, atxHeadingPrefixLength } from '../state/headings';
import { isAnyListState, markdownListMarker } from '../state/types';
import { ChangeSource } from '../types';
import { isHiddenByFold } from './folding';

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

// Removing the separator makes matching lists one Markdown block. Keep
// mixed task/plain runs separate because their item models differ.
function joinListsAcrossBlank(empty: Parent, target: Content): Content {
    const { prev, next } = empty;
    if (!prev || !next || prev.blockName !== next.blockName || !prev.blockName.endsWith('-list'))
        return target;

    const left = prev.getState();
    const right = next.getState();
    if (!isAnyListState(left) || !isAnyListState(right) || markdownListMarker(left) !== markdownListMarker(right))
        return target;
    if (empty.muya.options.fancyLists && 'delimiter' in left.meta)
        return target;

    const items = next.children.map(node => (node as Parent).clone() as Parent);
    const caret = target === next.firstContentInDescendant() ? items[0].firstContentInDescendant()! : target;
    prev.append(...items, ChangeSource.User);
    next.remove();
    return caret;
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

const paragraphHosts = new Set(['bullet-list', 'order-list', 'task-list', 'block-quote', 'atx-heading', 'setext-heading']);

// Resolve document boundaries before the ordinary merge can descend into
// another container. Within a list or quote the block-specific handlers own the edit.
export function handleBoundaryDelete(content: Content, event: KeyboardEvent) {
    const backward = event.key === 'Backspace';
    const current = content.outMostBlock;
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
            const caret = content.muya.options.githubFormatting ? joinListsAcrossBlank(empty, target) : target;
            empty.remove();
            caret.setCursor(position, position, true);
        }
        return true;
    }

    if (right.blockName === 'paragraph') {
        if (left.blockName === 'paragraph')
            return false;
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
