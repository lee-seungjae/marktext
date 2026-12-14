import type { IDiagramMeta, IDiagramState } from '../../state/types';

const DIAGRAM_TYPES = ['mermaid', 'plantuml', 'vega-lite', 'flowchart', 'sequence'] as const;

/**
 * The diagram type a fence language renders as, or null for a code language.
 * @param lang the first word of the fence info string
 * @param githubFormatting limit previews to diagram formats rendered by GitHub
 */
export function diagramTypeOfLang(lang: string, githubFormatting = false): IDiagramMeta['type'] | null {
    if (githubFormatting && lang !== 'mermaid')
        return null;
    return DIAGRAM_TYPES.find(type => type === lang) ?? null;
}

export function createDiagramState(type: IDiagramMeta['type'], text = ''): IDiagramState {
    return {
        name: 'diagram',
        text,
        meta: { type, lang: type === 'vega-lite' ? 'json' : 'yaml' },
    };
}
