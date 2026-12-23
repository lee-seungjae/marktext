import { expect, test } from '../fixtures/muya';

test('blank child labels keep their live whitespace and tight spacing across edits and reload', async ({ page }) => {
    await page.evaluate(() => window.__e2e!.rebuildMuya({
        githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
    }));
    const snapshot = () => page.evaluate(() => {
        const m = window.muya!;
        const lists = Array.from(m.domNode.querySelectorAll('ul'));
        return {
            markdown: m.getMarkdown(true),
            tight: lists.map(el => el.classList.contains('mu-tight-list')),
            label: m.domNode.querySelector('ul ul .mu-paragraph-content')?.textContent,
        };
    });
    const cases = [
        ['셋', 'Shift+Home Space'],
        ['셋', 'Space ArrowLeft Backspace'],
        ['둘', 'Enter Space'],
        ['둘', 'Enter Space Enter'],
        ['둘', 'Enter Space ArrowDown Tab'],
        ['둘', 'Enter Space Shift+Enter'],
        ['둘', 'Enter Shift+Enter'],
    ];
    for (const [label, keys] of cases) {
        await test.step(`${label}: ${keys}`, async () => {
            await page.evaluate(() => window.muya!.setContent('- 하나\n- 둘\n  - 셋\n  - 넷\n- 다섯', true));
            await page.locator('.mu-paragraph-content').filter({ hasText: label }).click();
            await page.keyboard.press('End');
            for (const key of keys.split(' '))
                await page.keyboard.press(key);
            const before = await snapshot();
            expect(before.tight.length).toBeGreaterThanOrEqual(2);
            expect(before.tight).not.toContain(false);
            expect(before.markdown).toContain(keys.includes('Shift+Enter') ? '&nbsp;  \n    &nbsp;' : '  - &nbsp;');
            if (!keys.includes('Shift+Enter'))
                expect(before.label).toBe(' ');
            await page.evaluate(md => window.muya!.setContent(md, true), before.markdown);
            const after = await snapshot();
            expect(after.tight).toEqual(before.tight);
            expect(after.label).toBe(keys.includes('Shift+Enter') ? '\n' : '');
            expect(after.markdown).toBe(before.markdown);
        });
    }
});

test('deleting down to a space in a grandchild keeps every list tight through undo and redo', async ({ page }) => {
    const source = '- 하나\n  - 둘\n    - 셋 넷\n    - 다섯\n  - 여섯\n- 일곱';
    await page.evaluate((md) => {
        window.__e2e!.rebuildMuya({
            githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
        });
        window.muya!.setContent(md, true);
    }, source);
    const label = page.locator('.mu-paragraph-content').nth(2);
    await label.click();
    await page.keyboard.press('Home');
    await page.keyboard.press('Delete');
    await page.keyboard.press('End');
    await page.evaluate(() => window.muya!.clearHistory());
    await page.keyboard.press('Backspace');
    const saved = source.replace('셋 넷', '&nbsp;');
    const tight = page.locator('ul.mu-tight-list');
    await expect(tight).toHaveCount(3);
    expect(await label.textContent()).toBe(' ');
    expect(await page.evaluate(() => window.muya!.getMarkdown(true))).toBe(saved);
    await page.evaluate(() => window.muya!.undo());
    expect(await label.textContent()).toBe(' 넷');
    await page.evaluate(() => window.muya!.redo());
    expect(await label.textContent()).toBe(' ');
    await expect(tight).toHaveCount(3);
    await page.evaluate(md => window.muya!.setContent(md, true), saved);
    await expect(tight).toHaveCount(3);
    expect(await label.textContent()).toBe('');
});
