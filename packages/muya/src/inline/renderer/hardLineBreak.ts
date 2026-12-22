import type { HardLineBreakToken } from '../model/types';
import type Renderer from './index';
import type { ISyntaxRenderOptions } from './types';
import { CLASS_NAMES } from '../../config';
import { renderedText } from '../readingText';

export default function hardLineBreak(
    this: Renderer,
    { h, token, block, cursor, outerClass }: ISyntaxRenderOptions & { token: HardLineBreakToken },
) {
    const { marker, lineBreak, leadingSpaces, isAtEnd } = token;
    const { start, end } = token.range;
    const lineStart = start + marker.length;
    const bands = this.lineBreakHighlights(
        h,
        token,
        lineStart,
        lineStart + lineBreak.length,
    );
    const className = CLASS_NAMES.MU_HARD_LINE_BREAK;
    const spaceClass = CLASS_NAMES.MU_HARD_LINE_BREAK_SPACE;
    const syntaxClass = this.getClassName(outerClass, block, token, cursor);
    const markerContent = marker === '\\'
        ? h(`span.${syntaxClass}.${CLASS_NAMES.MU_REMOVE}`, this.highlight(h, block, start, lineStart, token))
        : marker;
    // An empty inline box gives the line height but Chromium paints its
    // caret on the next line. A BR provides a caret stop without text offsets.
    const emptyLine = isAtEnd && (lineStart === 0 || block.text[lineStart - 1] === '\n');
    const markerNode = h(`span.${spaceClass}`, emptyLine ? h('br') : markerContent);
    const indentation = leadingSpaces
        ? [h(`span.${syntaxClass}.${CLASS_NAMES.MU_REMOVE}`, this.highlight(h, block, lineStart + lineBreak.length, end, token))]
        : [];

    const newline = renderedText(this.reading, lineBreak, lineStart);
    if (isAtEnd) {
        return [
            h(`span.${className}`, markerNode),
            h(`span.${CLASS_NAMES.MU_LINE_END}`, [...bands, newline]),
            ...indentation,
        ];
    }
    else {
        return [
            h(`span.${className}`, [...bands, markerNode, newline]),
            ...indentation,
        ];
    }
}
