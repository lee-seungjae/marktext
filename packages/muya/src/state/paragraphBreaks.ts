import type { IInlineFeatures } from '../inline/parser/types';
import { tokenEvents } from '../inline/model/traversal';
import { parseInline } from '../inline/parser/lexer';
import { lexBlock } from '../utils/marked/lexBlock';

export const BLANK_PARAGRAPH = '&nbsp;';

export function normalizeParagraphBreaks(text: string, options: Partial<IInlineFeatures>, root = false): string {
    // Lists and quotes own their empty children, including explicit entities.
    if (root && text === BLANK_PARAGRAPH)
        return '';
    if (!text.includes('\n'))
        return text;

    // Token ranges include surrounding indentation and skip code spans and HTML attributes.
    let result = '';
    let offset = 0;
    let lineStart = true;
    for (const { token, exiting } of tokenEvents(parseInline(text, { options }))) {
        if (exiting || (token.type !== 'soft_line_break' && token.type !== 'hard_line_break'))
            continue;

        const line = text.slice(offset, token.range.start);
        const hard = token.type === 'hard_line_break';
        if (!lineStart || !hard || line !== BLANK_PARAGRAPH)
            result += line;
        result += hard ? '\n' : ' ';
        lineStart = hard;
        offset = token.range.end;
    }
    const tail = text.slice(offset);
    return lineStart && tail === BLANK_PARAGRAPH ? result : result + tail;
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
    let followsBreak = false;
    const tokens = parseInline(text, { options, logicalParagraphBreaks: true });
    for (const { token, exiting } of tokenEvents(tokens)) {
        // Re-indenting a list can expose a fence inside a multiline code span.
        // CommonMark renders that newline as a space inside the span anyway.
        if (!exiting && token.type === 'inline_code' && token.range.start >= offset && token.range.end <= end
            && /\n *(?:```|~~~)/.test(token.raw)) {
            result += text.slice(offset, token.range.start) + token.raw.replace(/\n(?= *(?:```|~~~))/g, ' ');
            offset = token.range.end;
            followsBreak = false;
            continue;
        }
        if (exiting || token.type !== 'hard_line_break')
            continue;

        const newline = token.range.start + token.marker.length;
        if (newline < start || newline >= end)
            continue;
        // Removing all text on an interior line leaves consecutive LFs in one block.
        // Only the last LF of such a run has a lexer token.
        let first = token.range.start;
        while (first > offset && text[first - 1] === '\n')
            first--;
        // Spaces on an otherwise empty continuation line would terminate
        // the paragraph (and can turn a tight list loose) on reload.
        const line = text.slice(offset, first);
        const wholeLine = offset === 0 || followsBreak;
        result += wholeLine && /^[ \t]*$/.test(line) ? BLANK_PARAGRAPH : line;
        result += '  \n';
        result += `${BLANK_PARAGRAPH}  \n`.repeat(token.range.start - first);
        offset = newline + 1;
        followsBreak = true;
    }
    const tail = text.slice(offset, end);
    if (end === text.length && followsBreak && /^[ \t]*$/.test(tail))
        return result + BLANK_PARAGRAPH;
    return result + tail;
}
