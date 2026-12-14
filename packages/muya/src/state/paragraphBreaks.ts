import type { IInlineFeatures } from '../inline/parser/types';
import { tokenEvents } from '../inline/model/traversal';
import { parseInline } from '../inline/parser/lexer';
import { lexBlock } from '../utils/marked/lexBlock';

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
        result += token.type === 'hard_line_break' ? '\n' : ' ';
        offset = token.range.end;
    }
    return result + text.slice(offset);
}

// Parse the whole paragraph even for a selection that starts inside a code span.
export function serializeParagraphBreaks(
    text: string,
    options: Partial<IInlineFeatures>,
    start = 0,
    end = text.length,
): string {
    // MarkdownToState also stores multiline reference definitions as raw paragraphs.
    if (!text.includes('\n', start) || (/^ {0,3}\[/.test(text) && lexBlock(text, options)[0]?.type === 'def'))
        return text.slice(start, end);

    let result = '';
    let offset = start;
    const tokens = parseInline(text, { options, logicalParagraphBreaks: true });
    for (const { token, exiting } of tokenEvents(tokens)) {
        if (exiting || token.type !== 'hard_line_break')
            continue;

        const newline = token.range.start + token.marker.length;
        if (newline < start || newline >= end)
            continue;
        result += `${text.slice(offset, token.range.start)}  \n`;
        offset = newline + 1;
    }
    return result + text.slice(offset, end);
}
