import type { IMuyaOptions } from '../types';
import type { TState } from './types';
import { remapSentinels } from '../selection/offsetCursor';
import { lexBlock } from '../utils/marked';
import StateToMarkdown from './stateToMarkdown';
import { isEmptyParagraphState } from './types';

// Keep snapshot indices aligned with the writer even while a gap has a caret.
function sourceKeys(states: readonly TState[], unmarked?: readonly TState[]) {
    const keys: string[] = [];
    states.forEach((state, i) => {
        if (!isEmptyParagraphState(state))
            keys.push(JSON.stringify(unmarked?.[i] ?? state));
    });
    return keys;
}

// The OT tree must not carry source trivia. Keep a separate snapshot for file saves.
export class SourceBlocks {
    private _keys: string[];
    private _raw: string[] = [];
    private _gaps: string[] = [];

    constructor(private _source: string, states: readonly TState[], options: IMuyaOptions) {
        this._keys = sourceKeys(states);
        let end = 0;
        for (const token of lexBlock(_source, options)) {
            if (token.type === 'space')
                continue;
            const body = token.raw.replace(/\n+$/, '');
            const start = _source.indexOf(body, end);
            if (!body || start < 0 || /\S/.test(_source.slice(end, start)))
                return;
            this._gaps.push(_source.slice(end, start));
            this._raw.push(body);
            end = start + body.length;
        }
        if (!/\S/.test(_source.slice(end)))
            this._gaps.push(_source.slice(end));
    }

    serialize(states: TState[], options: IMuyaOptions, unmarked?: readonly TState[]): string {
        const keys = sourceKeys(states, unmarked);
        const sameLength = keys.length === this._keys.length;
        if (!unmarked && sameLength && keys.every((key, i) => key === this._keys[i]))
            return this._source;
        if (!keys.length)
            return '';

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
            const separated = sameLength && j === i && this._gaps[j].includes('\n\n');
            const prefix = adjacent || separated ? this._gaps[j] : i === 0 ? '' : `\n${gap}`;
            let body = chunk.slice(gap.length).replace(/\n$/, '');
            if (unchanged && !chunk.includes('<!-- -->'))
                body = unmarked ? remapSentinels(body, this._raw[j]) : this._raw[j];
            parts.push(prefix, body);
        });
        parts.push(this._gaps[this._keys.length]);
        return parts.join('');
    }
}
