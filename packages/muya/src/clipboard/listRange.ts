import type Content from '../block/base/content';
import type Parent from '../block/base/parent';
import type TreeNode from '../block/base/treeNode';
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

interface IBlockRange {
    first: Parent;
    original: TState;
    left: IEdge;
    right: IEdge;
    last?: { original: TState; after: Parent['next'] };
}

export function supportsRangeEdge(block: Parent) {
    return ['paragraph', 'block-quote', 'bullet-list', 'order-list', 'task-list'].includes(block.blockName);
}

function blockRange(selection: IResolvedTextSelection): IBlockRange | undefined {
    const { anchor, focus, direction } = selection;
    const [start, end] = direction === SelectionDirection.FORWARD ? [anchor, focus] : [focus, anchor];
    if (start.block.blockName !== 'paragraph.content' || end.block.blockName !== 'paragraph.content')
        return;
    const edge = ({ block, offset }: typeof start, container: Parent) => ({
        indices: block.path.slice(container.path.length).filter((p): p is number => typeof p === 'number'),
        offset,
    });
    for (let container = start.block.parent; container; container = container.parent) {
        if (supportsRangeEdge(container) && end.block.isInBlock(container))
            return { first: container, original: container.getState(), left: edge(start, container), right: edge(end, container) };
    }
    // A cut can merge the two outer blocks. The first unselected
    // sibling on the right still bounds the original range.
    const first = start.block.outMostBlock;
    const last = end.block.outMostBlock;
    if (first && last && first !== last && supportsRangeEdge(first) && supportsRangeEdge(last)) {
        return {
            first,
            original: first.getState(),
            left: edge(start, first),
            right: edge(end, last),
            last: { original: last.getState(), after: last.next },
        };
    }
}

// A cut joins the edge paragraphs, losing their former nesting. Retain only
// the boundary blocks and reuse them at the unchanged insertion point.
const cuts = new WeakMap<Clipboard, { range: IBlockRange; revision: number; block: Content; offset: number }>();

export function forgetListCut(clipboard: Clipboard) {
    cuts.delete(clipboard);
}

export function cutListRange(clipboard: Clipboard) {
    const before = clipboard.selection.getTextSelection();
    const range = before && !before.isSelectionInSameBlock ? blockRange(before) : undefined;
    clipboard.cutHandler();
    const after = clipboard.selection.getTextSelection();
    if (range && after?.isCollapsed && clipboard.muya.isBlockInDocument(range.first)) {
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
        else if (source.name !== 'list-item' && source.name !== 'block-quote') {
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

function pasteTarget(clipboard: Clipboard, selection: IResolvedTextSelection) {
    const cut = cuts.get(clipboard);
    return !selection.isSelectionInSameBlock
        ? blockRange(selection)
        : cut && cut.revision === clipboard.muya.editor.jsonState.revision && selection.isCollapsed
            && selection.anchor.block === cut.block && selection.anchor.offset === cut.offset
            ? cut.range
            : undefined;
}

export function pasteListRange(clipboard: Clipboard, selection: IResolvedTextSelection, incoming: TState[]): boolean {
    const range = pasteTarget(clipboard, selection);
    if (!range || !clipboard.muya.isBlockInDocument(range.first))
        return false;

    if (!!range.last !== (incoming.length > 1))
        return false;
    const states = structuredClone(incoming);
    const source = states[0];
    if (joinEdge(source, range.original, range.left) === undefined)
        return false;
    const caret: number[] = [];
    const offset = joinEdge(states.at(-1)!, range.last?.original ?? range.original, range.right, caret);
    if (offset === undefined)
        return false;
    if (range.last) {
        const between: TreeNode[] = [];
        for (let node = range.first.next; node !== range.last.after; node = node.next) {
            if (!node)
                return false;
            between.push(node);
        }
        for (const node of between)
            node.remove();
    }
    let block = ScrollPage.loadBlock(source.name).create(clipboard.muya, source) as Parent;
    range.first.replaceWith(block);
    for (const state of states.slice(1)) {
        const next = ScrollPage.loadBlock(state.name).create(clipboard.muya, state) as Parent;
        block.parent!.insertAfter(next, block);
        block = next;
    }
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
