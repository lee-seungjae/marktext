import type { Doc, JSONOp, JSONOpComponent, Path } from 'ot-json1';
import type { IBulletListState, IOrderListState, ITaskListState, TState } from '../../state/types';
import type { IMuyaOptions } from '../../types';
import { type as json1, replaceOp } from 'ot-json1';
import { MarkdownToState } from '../../state/markdownToState';
import { stateAtPath as atPath } from '../../state/paths';
import ExportMarkdown, { startsWithEmptyItem } from '../../state/stateToMarkdown';
import { isAnyListState, isBlankListParagraph, markdownListMarker } from '../../state/types';

type TList = IBulletListState | IOrderListState | ITaskListState;

interface IListLocation {
    siblings: readonly TState[];
    index: number;
    parentPath: Path;
}

function isState(value: unknown): value is TState {
    return !!value && typeof value === 'object' && 'name' in value;
}

function changesLayout(previous: readonly TState[], root: readonly TState[], path: Path): boolean {
    if (path[path.length - 2] === 'meta' && path[path.length - 1] === 'checked') {
        const owner = atPath(root, path.slice(0, -2));
        if (isState(owner) && owner.name === 'task-list-item')
            return false;
    }
    if (path[path.length - 1] !== 'text')
        return true;
    const owner = atPath(root, path.slice(0, -1));
    if (isState(owner) && owner.name === 'paragraph') {
        const before = atPath(previous, path.slice(0, -1));
        // An empty final paragraph can disappear on export/import; its first
        // character or explicit line break can make a separator necessary.
        return !isState(before) || before.name !== 'paragraph'
            || isBlankListParagraph(before) !== isBlankListParagraph(owner);
    }
    return isState(owner) && (owner.name === 'html-block' || owner.name === 'thematic-break');
}

function listGroup({ siblings, index }: IListLocation) {
    // Bullet and task runs with the same marker form one Markdown list.
    const marker = markdownListMarker(siblings[index] as TList);
    const matches = (i: number) => {
        const state = siblings[i];
        return state && isAnyListState(state) && markdownListMarker(state) === marker;
    };
    let start = index;
    let end = index + 1;
    while (matches(start - 1)) start--;
    while (matches(end)) end++;
    return { start, group: siblings.slice(start, end) as TList[] };
}

function collectConnectedLists(owner: IListLocation, candidates: Map<TState, IListLocation>, edited: Set<TState>) {
    if (edited.has(owner.siblings[owner.index]))
        return;
    const { start, group } = listGroup(owner);
    const pending = group.map((_, offset) => ({ ...owner, index: start + offset }));
    while (pending.length) {
        const location = pending.pop()!;
        const list = location.siblings[location.index] as TList;
        edited.add(list);
        // Structural edits are already candidates. Ordinary typing in a tight
        // list needs no export/parse probe, even when a sibling is loose.
        if (list.meta.loose)
            candidates.set(list, location);
        list.children.forEach((item, itemIndex) => {
            item.children.forEach((child, index) => {
                if (isAnyListState(child)) {
                    pending.push({
                        siblings: item.children,
                        index,
                        parentPath: [...location.parentPath, location.index, 'children', itemIndex, 'children'],
                    });
                }
            });
        });
    }
}

function pathAfterEdit(path: Path, component: JSONOpComponent, op: JSONOp): Path | null {
    if (!path.length || component.i !== undefined || component.d !== undefined
        || (component.r === undefined && component.p === undefined)) {
        return path;
    }
    // Removals address the old tree. After multiple edits the gap may have
    // shifted, so follow the surviving sibling immediately to its left.
    const index = path.at(-1);
    if (typeof index === 'number' && index > 0) {
        const left = json1.transformPosition([...path.slice(0, -1), index - 1], op);
        if (left)
            return [...left.slice(0, -1), Number(left.at(-1)) + 1];
    }
    const parent = json1.transformPosition(path.slice(0, -1), op);
    return parent && [...parent, path[path.length - 1]];
}

export function collectCandidates(previous: readonly TState[], root: readonly TState[], op: JSONOp, edited?: Set<TState>): IListLocation[] {
    const candidates = new Map<TState, IListLocation>();
    const add = (siblings: readonly TState[], index: number, parentPath: Path) => {
        const state = siblings[index];
        if (state && isAnyListState(state))
            candidates.set(state, { siblings, index, parentPath });
    };
    const subtree = (value: unknown, path: Path) => {
        const stack = [{ value, path }];
        while (stack.length) {
            const current = stack.pop()!;
            if (Array.isArray(current.value)) {
                current.value.forEach((child, index) => {
                    add(current.value as TState[], index, current.path);
                    stack.push({ value: child, path: [...current.path, index] });
                });
            }
            else if (isState(current.value) && 'children' in current.value) {
                stack.push({ value: current.value.children, path: [...current.path, 'children'] });
            }
        }
    };
    // Unwrapping the last item of a plain/task run removes its list node.
    // Follow only its former same-marker neighbours through the edit, since
    // unrelated lists may occupy the removed run's position afterwards.
    const survivingRuns = (path: Path, edited: Set<TState>) => {
        const index = path.at(-1);
        if (typeof index !== 'number')
            return;
        const parent = path.slice(0, -1);
        const old = atPath(previous, parent);
        if (!Array.isArray(old) || !isState(old[index]) || !isAnyListState(old[index]))
            return;
        // Lifting a nested list can also split the parent's mixed runs.
        // The parent list is four path components above a direct child.
        if (path.length > 4)
            survivingRuns(path.slice(0, -4), edited);
        const marker = markdownListMarker(old[index]);
        for (const i of [index - 1, index + 1]) {
            const sibling = old[i];
            if (!isState(sibling) || !isAnyListState(sibling) || markdownListMarker(sibling) !== marker)
                continue;
            const next = json1.transformPosition([...parent, i], op);
            if (!next)
                continue;
            const parentPath = next.slice(0, -1);
            const siblings = atPath(root, parentPath);
            const position = Number(next.at(-1));
            if (Array.isArray(siblings) && siblings[position] === sibling)
                collectConnectedLists({ siblings, parentPath, index: position }, candidates, edited);
        }
    };
    const cursor = json1.readCursor(op);
    cursor.traverse(null, (component: JSONOpComponent) => {
        const original = cursor.getPath();
        if (edited && component.r !== undefined) {
            // An unwrapped item may split off the next run while leaving
            // other items in its own list. Follow that list's neighbours.
            const removed = atPath(previous, original);
            const item = isState(removed) && (removed.name === 'list-item' || removed.name === 'task-list-item');
            survivingRuns(item ? original.slice(0, -2) : original, edited);
        }
        const path = pathAfterEdit(original, component, op);
        if (!path)
            return;
        const layout = changesLayout(previous, root, path);
        if (!layout && !edited)
            return;
        let owner: IListLocation | undefined;
        for (let depth = path.length - 1; depth >= 0; depth--) {
            const parentPath = path.slice(0, depth);
            const siblings = atPath(root, parentPath);
            const index = path[depth];
            if (Array.isArray(siblings) && typeof index === 'number') {
                const state = siblings[index];
                // A removal can leave an unrelated list at the deleted index.
                // Only ascend through [list, 'children', item, 'children'].
                // A quote or another intervening container starts a new tree.
                if (edited && state && isAnyListState(state)
                    && (depth < path.length - 1 || component.i !== undefined || component.d !== undefined)
                    && (!owner || owner.parentPath.length === depth + 4)) {
                    owner = { siblings, index, parentPath };
                }
                if (layout) {
                    for (const offset of [-1, 0, 1])
                        add(siblings, index + offset, parentPath);
                }
            }
        }
        if (owner && edited)
            collectConnectedLists(owner, candidates, edited);
        if (layout && (typeof component.i === 'object' || component.d !== undefined))
            subtree(atPath(root, path), path);
    });
    return [...candidates.values()];
}

function needsLoose(list: TList, options: IMuyaOptions): boolean {
    if (!list.children.some(item => item.children.length > 1))
        return false;
    // Use the actual export/import boundary rules, including nested lists and
    // enabled extensions, instead of maintaining a second list grammar here.
    // Probe a tight serialization so separators from the last promotion
    // cannot by themselves keep this list loose.
    const tight = { ...list, meta: { ...list.meta, loose: false } } as TList;
    const markdown = new ExportMarkdown(options).generate([tight]);
    return new MarkdownToState(options).generate(markdown).some(state => isAnyListState(state) && state.meta.loose);
}

/** Preserve authored spacing outside the edited Markdown list. */
export function listLoosenessOperations(previous: readonly TState[], root: readonly TState[], op: JSONOp, options: IMuyaOptions) {
    let operation: JSONOp = null;
    const visited = new Set<TState>();
    const edited = options.githubFormatting ? new Set<TState>() : undefined;
    for (const location of collectCandidates(previous, root, op, edited)) {
        const { siblings, parentPath } = location;
        const list = siblings[location.index];
        if (visited.has(list))
            continue;
        const { start, group } = listGroup(location);
        group.forEach(state => visited.add(state));
        const compact = edited && group.some(state => edited.has(state));
        const authored = !compact && group.some(state => state.meta.loose && !state.meta.autoLoose);
        const loose = authored || group.some(state => needsLoose(state, options));
        // Extra paragraphs are authored structure. Only a separator for an
        // empty first child is provisional until the child gets text.
        const automatic = loose && !authored && group.some(list => list.children.some(item =>
            item.children.some(child => isAnyListState(child) && startsWithEmptyItem(child, options.githubParagraphBreaks)),
        ));
        group.forEach((state, offset) => {
            if (state.meta.loose === loose && !!state.meta.autoLoose === automatic)
                return;
            const path = [...parentPath, start + offset, 'meta'];
            const meta = { ...state.meta, loose };
            if (automatic)
                meta.autoLoose = true;
            else
                delete meta.autoLoose;
            operation = json1.compose(operation, replaceOp(path, state.meta as Doc, meta as Doc));
        });
    }
    return operation;
}
