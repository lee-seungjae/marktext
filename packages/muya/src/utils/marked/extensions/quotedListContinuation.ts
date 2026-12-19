import type { MarkedExtension } from 'marked';
import { Tokenizer } from 'marked';

export default function quotedListContinuation(): MarkedExtension {
    return {
        tokenizer: {
            blockquote(src) {
                const { state } = this.lexer;
                if (state.lastToken?.type !== 'text' || !/^ {0,3}>/.test(src))
                    return false;

                // Marked retries a lazy continuation with list() directly. The
                // outer label would make it reject an already accepted list as
                // a paragraph interruption, leaving the quote without a token.
                const previous = state.lastToken;
                delete state.lastToken;
                try {
                    return Tokenizer.prototype.blockquote.call(this, src) ?? false;
                }
                finally {
                    state.lastToken = previous;
                }
            },
        },
    };
}
