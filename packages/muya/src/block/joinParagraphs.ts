import type Parent from './base/parent';
import type TreeNode from './base/treeNode';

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
