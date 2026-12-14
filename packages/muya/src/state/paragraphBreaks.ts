import type { IInlineFeatures } from '../inline/parser/types';
import { tokenEvents } from '../inline/model/traversal';
import { parseInline } from '../inline/parser/lexer';

export function normalizeParagraphBreaks(text: string, options: Partial<IInlineFeatures>): string {
    if (!text.includes('\n'))
        return text;

    // Token ranges include surrounding indentation and skip code spans and HTML attributes.
    let result = '';
    let offset = 0;
    for (const { token, exiting } of tokenEvents(parseInline(text, { options }))) {
        if (exiting || (token.type !== 'soft_line_break' && token.type !== 'hard_line_break'))
            continue;

        result += text.slice(offset, token.range.start);
        result += token.type === 'hard_line_break' ? '  \n' : ' ';
        offset = token.range.end;
    }
    return result + text.slice(offset);
}
