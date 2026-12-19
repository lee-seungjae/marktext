import type Parent from './base/parent';
import type TreeNode from './base/treeNode';
import { isAnyListState, markdownListMarker } from '../state/types';

// Move the existing items so a caret in either list keeps its content node.
// Task/plain runs and Pandoc's separated numbered lists stay independent.
export function joinNextList(left: Parent) {
    const right = left.next;
    if (!left.muya.options.githubFormatting || !right || left.blockName !== right.blockName || !left.blockName.endsWith('-list'))
        return;

    const a = left.getState();
    const b = right.getState();
    if (!isAnyListState(a) || !isAnyListState(b) || markdownListMarker(a) !== markdownListMarker(b))
        return;
    if (left.muya.options.fancyLists && 'delimiter' in a.meta)
        return;

    right.forEach(item => item.insertInto(left));
    right.remove();
}

export function joinInsertedList(list: Parent) {
    if (list.next)
        joinNextList(list);
    if (list.prev)
        joinNextList(list.prev);
}

// A list item's following blocks belong to its paragraph even when only
// the boundary before that paragraph was selected (#1845).
export function moveItemTail(host: Parent, paragraph: Parent): void {
    const item = paragraph.parent;
    if (!host.parent || host.parent === item || (item?.blockName !== 'list-item' && item?.blockName !== 'task-list-item'))
        return;

    const trailing: TreeNode[] = [];
    for (let sibling = paragraph.next; sibling; sibling = sibling.next)
        trailing.push(sibling);
    const ref = host.next as Parent | null;
    for (const block of trailing)
        block.insertInto(host.parent, ref);
}
