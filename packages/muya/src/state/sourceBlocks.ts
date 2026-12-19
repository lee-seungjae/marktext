import type { IMuyaOptions } from '../types';
import type { TState } from './types';
import { remapSentinels } from '../selection/offsetCursor';
import { lexBlock } from '../utils/marked';
import StateToMarkdown from './stateToMarkdown';
import { isAnyListState, isEmptyParagraphState, markdownListMarker } from './types';

export type PendingEnd = 'paragraph' | 'line';

// Undo can reinsert metadata after children. Object property order is not
// an edit, but the order of array elements (including list items) is.
function stateKey(state: TState) {
    return JSON.stringify(state, (_, value: unknown) => {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            return value;
        return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
    });
}

// Restoring a blank between compacted runs reopens the entire list as loose.
function isTightContinuation(previous: TState, state: TState) {
    return isAnyListState(previous) && isAnyListState(state)
        && !previous.meta.loose && !state.meta.loose
        && markdownListMarker(previous) === markdownListMarker(state);
}

function trailingBlanks(states: readonly TState[]) {
    let count = 0;
    while (count < states.length && isEmptyParagraphState(states[states.length - 1 - count]))
        count++;
    return count;
}

// The OT tree must not carry source trivia. Keep a separate snapshot for file saves.
export class SourceBlocks {
    private _keys: string[];
    private _trailingBlanks: number;
    private _trailingLine: boolean;
    private _raw: string[] = [];
    private _gaps: string[] = [];

    constructor(private _source: string, states: readonly TState[], options: IMuyaOptions) {
        const last = states.at(-1);
        const hasContent = /\S/.test(_source);
        this._trailingBlanks = hasContent ? trailingBlanks(states) : 0;
        this._trailingLine = last?.name === 'paragraph' && last.text.endsWith('\n');
        this._keys = hasContent ? states.map(stateKey) : [];
        let end = 0;
        for (const token of lexBlock(_source, options)) {
            if (token.type === 'space')
                continue;
            const body = token.raw.replace(/\n+$/, '');
            const start = _source.indexOf(body, end);
            if (!body || start < 0 || /\S/.test(_source.slice(end, start)))
                return;
            this._gaps.push(_source.slice(end, start));
            end = start + body.length;
            // The lexer trims the space after a final empty list marker.
            // It belongs to the item, not the file suffix added after every edit.
            if (token.type === 'list') {
                while (_source[end] === ' ' || _source[end] === '\t')
                    end++;
            }
            this._raw.push(_source.slice(start, end));
        }
        if (!/\S/.test(_source.slice(end)))
            this._gaps.push(_source.slice(end));
    }

    // At EOF the last newly created position is for typing. Existing spacers
    // read from the file and all intervening blank lines are document content.
    pendingEnd(states: readonly TState[]): PendingEnd | undefined {
        const last = states.at(-1);
        if (last?.name !== 'paragraph')
            return;
        if (!last.text && states.length > 1 && trailingBlanks(states) > this._trailingBlanks)
            return 'paragraph';
        if (last.text.endsWith('\n') && !this._trailingLine)
            return 'line';
    }

    serialize(states: TState[], options: IMuyaOptions, unmarked?: readonly TState[]): string {
        const pending = unmarked ? undefined : this.pendingEnd(states);
        if (pending === 'paragraph') {
            states = states.slice(0, -1);
        }
        else if (pending === 'line') {
            const last = states.at(-1)!;
            if (last.name === 'paragraph')
                states[states.length - 1] = { ...last, text: last.text.slice(0, -1) };
        }
        const keys = (unmarked ?? states).map(stateKey);
        const sameLength = keys.length === this._keys.length;
        if (!unmarked && sameLength && keys.every((key, i) => key === this._keys[i]))
            return this._source;
        if (!keys.length || (states.length === 1 && isEmptyParagraphState(states[0])))
            return this._keys.length ? '' : this._source;

        const writer = new StateToMarkdown(options);
        if (this._raw.length !== this._keys.length || this._gaps.length !== this._keys.length + 1)
            return writer.generate(states);

        // Match both ends so Enter and deletion keep untouched following blocks.
        let suffix = keys.length;
        const delta = keys.length - this._keys.length;
        while (suffix > Math.max(0, delta) && keys[suffix - 1] === this._keys[suffix - 1 - delta])
            suffix--;

        const parts: string[] = [];
        writer.generate(states, (i, chunk) => {
            const j = i >= suffix ? i - delta : i;
            const unchanged = keys[i] === this._keys[j];
            // Keep the writer's separators at changed boundaries (lists can merge).
            const gap = chunk.startsWith('\n') && chunk.length > 1 ? '\n' : '';
            const adjacent = unchanged && (i === 0 ? j === 0 : keys[i - 1] === this._keys[j - 1]);
            const state = states[i];
            const separated = sameLength && j === i && this._gaps[j].includes('\n\n')
                && !(i > 0 && isTightContinuation(states[i - 1], state));
            const prefix = adjacent || separated ? this._gaps[j] : i === 0 ? '' : `\n${gap}`;
            let body = chunk.slice(gap.length).replace(/\n$/, '');
            const afterList = i > 0 && isAnyListState(states[i - 1]);
            const needsFence = afterList && state.name === 'code-block' && state.meta.type === 'indented';
            if (unchanged && !needsFence && !chunk.includes('<!-- -->'))
                body = unmarked ? remapSentinels(body, this._raw[j]) : this._raw[j];
            // Filling a bare final item can turn the next block's
            // original indentation into a list continuation. Keep the rest
            // of its source, including soft wraps and explicit breaks.
            if (options.githubParagraphBreaks && afterList && !adjacent
                && (state.name === 'paragraph' || state.name === 'atx-heading' || state.name === 'setext-heading')) {
                body = body.replace(/^ {2,3}(?=\S)/, '');
            }
            parts.push(prefix, body);
        });
        parts.push(this._gaps[this._keys.length]);
        return parts.join('');
    }
}
