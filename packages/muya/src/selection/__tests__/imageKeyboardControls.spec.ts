// @vitest-environment happy-dom

import { afterEach, expect, it, vi } from 'vitest';
import { bootMuya, useMuyaHarness } from '../../__tests__/muyaHarness';

useMuyaHarness();

const controls: HTMLElement[] = [];

afterEach(() => {
    while (controls.length)
        controls.pop()!.remove();
});

for (const tag of ['input', 'textarea', 'select', 'contenteditable'] as const) {
    it(`does not intercept keys bubbling from an external ${tag}`, () => {
        const markdown = '![selected](https://example.com/image.png)\n';
        const muya = bootMuya(markdown);
        const image = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        image.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        }));
        const before = muya.getSelectionState();
        expect(before?.kind).toBe('image');
        const preview = vi.fn();
        muya.on('preview-image', preview);
        const control = document.createElement(tag === 'contenteditable' ? 'div' : tag);
        if (tag === 'contenteditable')
            control.contentEditable = 'true';
        document.body.appendChild(control);
        controls.push(control);
        const target = tag === 'contenteditable'
            ? control.appendChild(document.createElement('span'))
            : control;

        for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Backspace', 'Delete', 'Enter', ' ']) {
            const event = new KeyboardEvent('keydown', {
                key,
                bubbles: true,
                cancelable: true,
            });
            target.dispatchEvent(event);
            expect(event.defaultPrevented, key).toBe(false);
            expect(muya.getSelectionState(), key).toEqual(before);
            expect(muya.getMarkdown(), key).toBe(markdown);
        }
        expect(preview).not.toHaveBeenCalled();
    });
}

for (const key of ['ArrowLeft', 'ArrowRight']) {
    it(`still moves from the selected image into the document on ${key}`, () => {
        const raw = '![selected](https://example.com/image.png)';
        const muya = bootMuya(`${raw}\n`);
        const image = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        image.dispatchEvent(new MouseEvent('click', {
            bubbles: true,
            cancelable: true,
        }));
        const event = new KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
        });
        muya.domNode.dispatchEvent(event);

        expect(event.defaultPrevented).toBe(true);
        expect(muya.getSelectionState()?.kind).toBe('text');
    });
}

const rawImage = '![selected](https://example.com/image.png)';

it.each([
    ['ArrowUp', '위 문단\n\n', '', '위 문단', 4],
    ['ArrowDown', '', '\n\n아래 문단', '아래 문단', 0],
    ['ArrowDown', '', '\n\n## 제목', '## 제목', 3],
    ['ArrowRight', '', '', rawImage, rawImage.length],
    ['ArrowLeft', '', '', rawImage, 0],
    ['ArrowDown', '', '', rawImage, rawImage.length],
    ['ArrowUp', '앞', '뒤', `앞${rawImage}뒤`, 1],
    ['ArrowDown', '앞', '뒤', `앞${rawImage}뒤`, rawImage.length + 1],
    ['ArrowUp', '첫줄  \n', '', `첫줄  \n${rawImage}`, 4],
    ['ArrowDown', '', '  \n다음', `${rawImage}  \n다음`, rawImage.length + 3],
    ['ArrowDown', '', '\n\n- 하나\n  - 둘', '하나', 0],
] as const)('moves %s from an image between %j and %j without editing', (key, before, after, text, offset) => {
    const muya = bootMuya(before + rawImage + after);
    const markdown = muya.getMarkdown();
    const image = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
    image.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    const selection = muya.editor.selection.getTextSelection();
    expect(selection?.isCollapsed).toBe(true);
    expect(selection?.focus.block.text).toBe(text);
    expect(selection?.focus.offset).toBe(offset);
    expect(muya.getMarkdown()).toBe(markdown);
});

for (const align of ['left', 'center', 'right']) {
    it.each(['ArrowUp', 'ArrowDown'])(`visits adjacent text before crossing a paragraph on %s with ${align} alignment`, (key) => {
        const image = `<img src="https://example.com/image.png" data-align="${align}" />`;
        const line = `위${image}아래`;
        const muya = bootMuya(`첫 문단\n\n${line}\n\n끝 문단`);
        const wrapper = muya.domNode.querySelector<HTMLElement>('.mu-inline-image')!;
        wrapper.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        document.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        const selection = muya.editor.selection.getTextSelection();
        expect(selection?.focus.block.text).toBe(line);
        expect(selection?.focus.offset).toBe(key === 'ArrowUp' ? 1 : 1 + image.length);
    });
}
