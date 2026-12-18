import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type { IResolvedTextSelection } from '../selection/types';
import type { TState } from '../state/types';
import type Clipboard from './index';
import { ScrollPage } from '../block/scrollPage';
import { SelectionDirection } from '../selection/types';
import { isAnyListState, isParagraphState, markdownListMarker } from '../state/types';

interface IEdge {
    indices: number[];
    offset: number;
}

interface IListRange {
    list: Parent;
    original: TState;
    left: IEdge;
    right: IEdge;
}

function listRange(selection: IResolvedTextSelection): IListRange | undefined {
    const { anchor, focus, direction } = selection;
    const [start, end] = direction === SelectionDirection.FORWARD ? [anchor, focus] : [focus, anchor];
    if (start.block.blockName !== 'paragraph.content' || end.block.blockName !== 'paragraph.content')
        return;
    for (let list = start.block.parent; list; list = list.parent) {
        if (!['bullet-list', 'order-list', 'task-list'].includes(list.blockName) || !end.block.isInBlock(list))
            continue;
        const depth = list.path.length;
        const edge = ({ block, offset }: typeof start) => ({
            indices: block.path.slice(depth).filter((p): p is number => typeof p === 'number'),
            offset,
        });
        return { list, original: list.getState(), left: edge(start), right: edge(end) };
    }
}

// A cut joins the edge paragraphs, losing their former nesting. Retain only
// the containing list, and only reuse it at the unchanged insertion point.
const cuts = new WeakMap<Clipboard, { range: IListRange; revision: number; block: Content; offset: number }>();

export function forgetListCut(clipboard: Clipboard) {
    cuts.delete(clipboard);
}

export function cutListRange(clipboard: Clipboard) {
    const before = clipboard.selection.getTextSelection();
    const range = before && !before.isSelectionInSameBlock ? listRange(before) : undefined;
    clipboard.cutHandler();
    const after = clipboard.selection.getTextSelection();
    if (range && after?.isCollapsed && clipboard.muya.isBlockInDocument(range.list)) {
        const { block, offset } = after.anchor;
        cuts.set(clipboard, { range, block, offset, revision: clipboard.muya.editor.jsonState.revision });
    }
}

// Join the left and right edges independently. Each unselected sibling stays
// at its own level, even when one edge is several lists deeper than the other.
function joinEdge(source: TState, target: TState, edge: IEdge, caret?: number[]): number | undefined {
    for (const index of edge.indices) {
        if (source.name !== target.name || !('children' in source) || !('children' in target))
            return;
        if (isAnyListState(source) && isAnyListState(target)) {
            if (markdownListMarker(source) !== markdownListMarker(target))
                return;
            source.meta = { ...target.meta, loose: false };
            delete source.meta.autoLoose;
        }
        else if (source.name === 'task-list-item' && target.name === 'task-list-item') {
            // An open ancestor's checkbox is outside the selected text.
            if (!caret && (index > 0 || edge.offset > 0))
                source.meta = { ...target.meta };
        }
        else if (source.name !== 'list-item') {
            return;
        }
        const children: TState[] = source.children;
        const at = caret ? children.length - 1 : 0;
        const next: TState = children[at];
        if (!next || !target.children[index])
            return;
        if (caret) {
            caret.push(at);
            children.push(...target.children.slice(index + 1));
        }
        else {
            children.unshift(...target.children.slice(0, index));
        }
        source = next;
        target = target.children[index];
    }
    if (!isParagraphState(source) || !isParagraphState(target))
        return;
    const offset = source.text.length;
    source.text = caret
        ? source.text + target.text.slice(edge.offset)
        : target.text.slice(0, edge.offset) + source.text;
    return offset;
}

export function pasteListRange(clipboard: Clipboard, selection: IResolvedTextSelection, incoming: TState): boolean {
    const cut = cuts.get(clipboard);
    const range = !selection.isSelectionInSameBlock
        ? listRange(selection)
        : cut && cut.revision === clipboard.muya.editor.jsonState.revision && selection.isCollapsed
            && selection.anchor.block === cut.block && selection.anchor.offset === cut.offset
            ? cut.range
            : undefined;
    if (!range || !clipboard.muya.isBlockInDocument(range.list))
        return false;

    const source = structuredClone(incoming);
    if (joinEdge(source, range.original, range.left) === undefined)
        return false;
    const caret: number[] = [];
    const offset = joinEdge(source, range.original, range.right, caret);
    if (offset === undefined)
        return false;
    const result = ScrollPage.loadBlock(source.name).create(clipboard.muya, source);
    range.list.replaceWith(result);
    let block = result as Parent;
    for (const index of caret)
        block = block.find(index) as Parent;
    block.firstContentInDescendant()?.setCursor(offset, offset, true);
    cuts.delete(clipboard);
    return true;
}

// A range beginning in a child and ending at its parent's next sibling
// has an open first item. Without a matching destination, omit that
// unselected ancestor instead of writing an empty bullet or checkbox.
export function standaloneListFragment(states: TState[]): TState[] {
    const [outer] = states;
    if (!outer || !isAnyListState(outer))
        return states;
    const first = outer.children[0]?.children;
    if (!first?.length || !isAnyListState(first[0]))
        return states;
    const result = standaloneListFragment(first).slice();
    const last = result.at(-1);
    if (outer.children.length > 1) {
        const rest = outer.children.slice(1);
        if (last && isAnyListState(last) && last.name === outer.name && markdownListMarker(last) === markdownListMarker(outer))
            result[result.length - 1] = { ...last, children: [...last.children, ...rest] } as TState;
        else
            result.push({ ...outer, children: rest } as TState);
    }
    return result.concat(states.slice(1));
}
