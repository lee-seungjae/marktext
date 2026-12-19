import type { JSONOp, Path } from 'ot-json1';
import type { TSelectionState } from '../../selection/types';
import type { TState } from '../../state/types';
import type { IMuyaOptions } from '../../types';
import { type as json1 } from 'ot-json1';
import { comparePaths } from '../../selection/state';
import { SelectionType } from '../../selection/types';
import { asDoc, asState } from '../../state';
import { stateAtPath } from '../../state/paths';
import { isAnyListState, markdownListMarker } from '../../state/types';
import { collectCandidates } from './listLooseness';

function compatible(left: TState, right: TState, options: IMuyaOptions) {
    // Task/plain runs have distinct item models. Pandoc also keeps adjacent
    // ordered lists separate with an explicit separator on export.
    return left && right && left.name === right.name && isAnyListState(left) && isAnyListState(right)
        && !(options.fancyLists && 'delimiter' in left.meta)
        && markdownListMarker(left) === markdownListMarker(right);
}

interface IRun {
    path: Path;
    count: number;
}

function runs(before: readonly TState[], after: readonly TState[], op: JSONOp, options: IMuyaOptions) {
    const found: IRun[] = [];
    const visited = new Set<TState>();
    for (const { siblings, index, parentPath } of collectCandidates(before, after, op)) {
        const list = siblings[index];
        if (visited.has(list))
            continue;
        let start = index;
        let end = index;
        while (compatible(list, siblings[start - 1], options)) start--;
        while (compatible(list, siblings[end + 1], options)) end++;
        if (start === end)
            continue;
        for (let i = start; i <= end; i++)
            visited.add(siblings[i]);
        found.push({ path: [...parentPath, start], count: end - start + 1 });
    }
    // Children before parents, right to left. Remaining paths stay valid.
    return found.sort((a, b) => comparePaths(b.path, a.path));
}

function mapSelection(selection: TSelectionState, map: (path: readonly (string | number)[]) => Path): TSelectionState {
    switch (selection.kind) {
        case SelectionType.TEXT:
            return {
                kind: selection.kind,
                anchor: { ...selection.anchor, path: map(selection.anchor.path) },
                focus: { ...selection.focus, path: map(selection.focus.path) },
            };
        case SelectionType.IMAGE:
            return { ...selection, path: map(selection.path) };
        case SelectionType.TABLE:
            return { ...selection, tablePath: map(selection.tablePath) };
    }
}

export function mergeAdjacentLists(
    before: readonly TState[],
    after: readonly TState[],
    op: JSONOp,
    options: IMuyaOptions,
    getSelection: () => TSelectionState | null,
) {
    const groups = runs(before, after, op, options);
    if (!groups.length)
        return null;

    let selection = getSelection();
    let operation: JSONOp = null;
    let root = asDoc(after);
    for (const { path, count } of groups) {
        const parent = path.slice(0, -1);
        const start = path[parent.length] as number;
        const siblings = stateAtPath(root, parent) as TState[];
        const write = json1.writeCursor();
        const offsets: number[] = [];
        let length = 0;
        for (let i = start; i < start + count; i++) {
            const list = siblings[i];
            if (!isAnyListState(list))
                throw new Error('Expected adjacent lists');
            offsets.push(length);
            if (i !== start) {
                write.writeAtPath([...parent, i], 'r', true);
                list.children.forEach((item, j) => {
                    write.writeAtPath([...path, 'children', length + j], 'i', asDoc(item));
                });
            }
            length += list.children.length;
        }
        const change = write.get();
        operation = json1.compose(operation, change);
        root = json1.apply(root, change)!;
        if (selection) {
            selection = mapSelection(selection, (original) => {
                const result = [...original];
                const index = original[parent.length];
                if (typeof index !== 'number' || index <= start || !parent.every((key, i) => original[i] === key))
                    return result;
                if (index >= start + count) {
                    result[parent.length] = index - count + 1;
                }
                else {
                    result[parent.length] = start;
                    const item = parent.length + 2;
                    result[item] = Number(original[item]) + offsets[index - start];
                }
                return result;
            });
        }
    }
    return { operation, selection, state: asState(root) };
}
