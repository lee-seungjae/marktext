import { expect, test } from '../fixtures/muya';
import { paintedCaretLine } from '../helpers/paintedCaret';

test('each empty line around a hard break has its own height and caret stop', async ({ page }) => {
    await page.evaluate(() => window.__e2e!.rebuildMuya({
        githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
    }));
    const markdown = 'a\n\n&nbsp;  \n&nbsp;\n\n&nbsp;  \n&nbsp;\n\nc';
    const caret = () => page.evaluate(() => {
        const blocks = Array.from(window.muya!.domNode.querySelectorAll('.mu-content'));
        const index = blocks.findIndex(el => el.contains(document.getSelection()!.anchorNode));
        const block = window.muya!.editor.selection.getTextSelection()?.anchor;
        return [index, block?.offset];
    });
    for (const load of [true, false]) {
        await page.evaluate((source) => {
            window.muya!.setContent(source, true);
            window.muya!.domNode.focus();
        }, load ? markdown : '');
        if (!load) {
            for (const key of ['a', 'Enter', 'Shift+Enter', 'Enter', 'Shift+Enter', 'Enter', 'c'])
                await page.keyboard.press(key);
        }
        const heights = await page.evaluate(() => {
            const m = window.muya!;
            m.editor.scrollPage!.firstContentInDescendant()!.setCursor(0, 0, true);
            return Array.from(m.domNode.querySelectorAll('.mu-content'), el => el.getBoundingClientRect().height);
        });
        expect(heights[1]).toBeCloseTo(2 * heights[0], 0);
        expect(heights[2]).toBeCloseTo(2 * heights[0], 0);
        const stops = [[1, 0], [1, 1], [2, 0], [2, 1]];
        for (const stop of [...stops, [3, 0]]) {
            await page.keyboard.press('ArrowDown');
            expect(await caret()).toEqual(stop);
        }
        for (const stop of stops.reverse()) {
            await page.keyboard.press('ArrowUp');
            expect(await caret()).toEqual(stop);
        }
        await page.keyboard.press('ArrowRight');
        expect(await caret()).toEqual([1, 1]);
        await page.keyboard.press('ArrowLeft');
        expect(await caret()).toEqual([1, 0]);
        await page.keyboard.press('ArrowUp');
        expect((await caret())[0]).toBe(0);
        expect(await page.evaluate(() => window.muya!.getMarkdown(true))).toBe(markdown);
    }
});

test('two consecutive breaks occupy three lines and accept text in the middle', async ({ page }) => {
    const lines = await page.evaluate(() => {
        window.__e2e!.rebuildMuya({
            githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
        });
        const m = window.muya!;
        m.setContent('&nbsp;  \n&nbsp;  \n&nbsp;\n\nc', true);
        m.domNode.focus();
        const first = m.editor.scrollPage!.firstContentInDescendant()!;
        first.setCursor(0, 0, true);
        return first.domNode!.getBoundingClientRect().height / m.editor.scrollPage!.lastContentInDescendant()!.domNode!.getBoundingClientRect().height;
    });
    expect(lines).toBeCloseTo(3, 1);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('y');
    expect(await page.evaluate(() => window.muya!.getMarkdown(true))).toBe('&nbsp;  \ny  \n&nbsp;\n\nc');
});

test('the painted caret matches the insertion line on both sides of empty breaks', async ({ page, browserName }) => {
    test.skip(browserName !== 'chromium', 'Checks Chromium native caret painting');
    test.slow();
    await page.evaluate(() => window.__e2e!.rebuildMuya({
        githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
    }));
    await page.addStyleTag({
        content: '.mu-editor, .mu-editor * { caret-color: red !important; caret-animation: manual !important; }',
    });
    for (const down of [true, false]) {
        for (let steps = 1; steps <= 4; steps++) {
            await page.evaluate((fromTop) => {
                const m = window.muya!;
                m.setContent('a\n\n&nbsp;  \n&nbsp;\n\n&nbsp;  \n&nbsp;\n\nc', true);
                m.domNode.focus();
                const root = m.editor.scrollPage!;
                const start = fromTop ? root.firstContentInDescendant() : root.lastContentInDescendant();
                start!.setCursor(0, 0, true);
            }, down);
            for (let i = 0; i < steps; i++)
                await page.keyboard.press(down ? 'ArrowDown' : 'ArrowUp');

            const row = down ? steps : 5 - steps;
            const block = page.locator('.mu-content').nth(Math.ceil(row / 2));
            expect(await paintedCaretLine(page, block)).toBe(row % 2 ? 1 : 2);
            await page.keyboard.press('x');
            expect(await block.textContent()).toBe(row % 2 ? 'x\n' : '\nx');
            const lines = ['a', '&nbsp;', '&nbsp;', '&nbsp;', '&nbsp;', 'c'];
            lines[row] = 'x';
            expect(await page.evaluate(() => window.muya!.getMarkdown(true))).toBe(
                `a\n\n${lines[1]}  \n${lines[2]}\n\n${lines[3]}  \n${lines[4]}\n\nc`,
            );
        }
    }
});
