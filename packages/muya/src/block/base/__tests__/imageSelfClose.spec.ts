// @vitest-environment happy-dom

import type Format from '../format';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Muya } from '../../../muya';
import { getImageInfo } from '../../../utils/image';

// #2505 — aligning an image rewrites `![alt](src)` into an inline HTML `<img …>`
// so it can carry the alignment attribute. The generated tag was left OPEN
// (`<img …>`), which is valid Markdown/HTML but breaks JSX/MDX (Docusaurus:
// "Unterminated JSX contents"). It must be self-closed (`<img … />`). This
// drives the real alignment path the image toolbar uses
// (block.updateImage(info, 'data-align', …)) and the edit path
// (block.replaceImage) on a booted engine.

const bootedHosts: HTMLElement[] = [];
let originalVersion: string | undefined;
let hadVersion = false;

beforeEach(() => {
    hadVersion = 'MUYA_VERSION' in window;
    originalVersion = window.MUYA_VERSION;
    window.MUYA_VERSION = 'test';
});

afterEach(() => {
    while (bootedHosts.length)
        bootedHosts.pop()!.remove();
    document.getSelection()?.removeAllRanges();
    if (hadVersion)
        window.MUYA_VERSION = originalVersion as string;
    else
        delete (window as Partial<Window>).MUYA_VERSION;
});

function bootMuya(markdown: string, githubParagraphBreaks = false): Muya {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const muya = new Muya(host, { markdown, githubParagraphBreaks } as ConstructorParameters<typeof Muya>[1]);
    muya.init();
    bootedHosts.push(muya.domNode);
    return muya;
}

function firstBlock(muya: Muya): Format {
    return muya.editor.scrollPage!.firstContentInDescendant() as unknown as Format;
}

describe('#2505 — aligned/edited images emit a self-closing <img/> (JSX-safe)', () => {
    it('aligning a markdown image produces a self-closed <img …/>', () => {
        const muya = bootMuya('![cat](https://example.com/cat.png)\n');
        const block = firstBlock(muya);
        const imageEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(imageEl).not.toBeNull();

        const imageInfo = getImageInfo(imageEl!);
        block.updateImage(imageInfo, 'data-align', 'center');

        expect(block.text).toMatch(/<img\b[^>]*\/>/);
        expect(block.text).not.toMatch(/<img\b[^>]*[^/]>/);
    });

    it('editing an existing inline HTML <img> keeps it self-closed', () => {
        const muya = bootMuya('<img src="https://example.com/a.png" alt="a" data-align="left">\n');
        const block = firstBlock(muya);
        const imageEl = muya.domNode.querySelector<HTMLElement>('[data-raw]');
        expect(imageEl).not.toBeNull();

        const imageInfo = getImageInfo(imageEl!);
        block.replaceImage(imageInfo, { alt: 'b', src: 'https://example.com/b.png', title: '' });

        expect(block.text).toMatch(/<img\b[^>]*\/>/);
        expect(block.text).not.toMatch(/<img\b[^>]*[^/]>/);
    });
});

describe('aligned images in GitHub paragraphs', () => {
    const image = '![cat](assets/a.png)';

    it.each([
        ['앞', '뒤'],
        ['앞', ''],
        ['', '뒤'],
        ['앞  \n', '  \n뒤'],
        ['', ''],
    ])('round-trips one image paragraph between %j and %j', (prefix, suffix) => {
        const muya = bootMuya(prefix + image + suffix, true);
        const block = firstBlock(muya);
        for (const align of ['left', 'right', 'center']) {
            const wrapper = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
            block.updateImage(getImageInfo(wrapper), 'data-align', align);
            muya.flush();
            expect(muya.getSelectionState()?.kind).toBe('image');
            expect(block.text).toContain(`data-align="${align}"`);
            expect(muya.getMarkdown(true)).toBe([prefix.trim(), block.text, suffix.trim()].filter(Boolean).join('\n\n'));
        }
        const saved = muya.getMarkdown(true);
        const reopened = bootMuya(saved, true);
        expect(reopened.getState()).toEqual(muya.getState());
        expect(reopened.domNode.querySelectorAll('.mu-inline-image')).toHaveLength(1);
    });

    it.each(['inline', 'width'])('keeps surrounding text inline for %s', (action) => {
        const muya = bootMuya(`앞${image}뒤`, true);
        const wrapper = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        firstBlock(muya).updateImage(getImageInfo(wrapper), action === 'width' ? 'width' : 'data-align', action === 'width' ? '50' : action);
        muya.flush();
        expect(muya.getMarkdown(true)).toMatch(/^앞<img [^>]+>뒤$/);
    });
});
