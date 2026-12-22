import { expect, test } from '../fixtures/muya';

test.describe('Korean composition at the last hard break', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Uses native Chromium IME via CDP');

    for (const replace of [false, true]) {
        test(replace ? 'replace the last line' : 'type between consecutive breaks after Backspace', async ({ page }) => {
            const cdp = await page.context().newCDPSession(page);
            const compose = (text: string) => cdp.send('Input.imeSetComposition', {
                text, selectionStart: text.length, selectionEnd: text.length,
            });
            await page.evaluate(() => {
                window.__e2e!.rebuildMuya({
                    githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
                });
            });
            for (const committed of ['ㅎ', '', '한']) {
                await page.evaluate(() => {
                    const m = window.muya!;
                    m.setContent('## 제목\n\n한 줄');
                    m.domNode.focus();
                    m.editor.scrollPage!.lastContentInDescendant()!.setCursor(3, 3, true);
                });
                await page.keyboard.press('Shift+Enter');
                await page.keyboard.insertText('가');
                if (replace) {
                    await page.keyboard.press('Shift+Home');
                }
                else {
                    await page.keyboard.press('Shift+Enter');
                    await page.keyboard.press('ArrowLeft');
                    await page.keyboard.press('Backspace');
                }
                const before = await page.evaluate(() => {
                    window.muya!.clearHistory();
                    return window.muya!.getMarkdown(true);
                });
                await compose('ㅎ');
                if (committed === '한')
                    await compose('한');
                if (committed)
                    await cdp.send('Input.insertText', { text: committed });
                else
                    await compose('');

                const snapshot = () => page.evaluate(() => {
                    const m = window.muya!;
                    const block = m.editor.scrollPage!.lastContentInDescendant()!;
                    return {
                        text: block.text,
                        dom: block.domNode!.textContent,
                        offset: block.getCursor()?.start.offset,
                        composing: m.editor.isComposing || Reflect.get(block, 'isComposed'),
                        markdown: m.getMarkdown(true),
                    };
                });
                const tail = replace ? '' : '\n';
                const line = '한 줄\n' + committed;
                expect(await snapshot()).toMatchObject({
                    text: line + tail, dom: line + tail, offset: line.length, composing: false,
                });
                if (committed === '한') {
                    const after = await snapshot();
                    await page.evaluate(() => window.muya!.undo());
                    expect((await snapshot()).markdown).toBe(before);
                    await page.evaluate(() => window.muya!.redo());
                    expect(await snapshot()).toEqual(after);
                }
                await page.keyboard.press('x');
                expect(await snapshot()).toMatchObject({
                    text: line + 'x' + tail, dom: line + 'x' + tail, offset: line.length + 1,
                    markdown: '## 제목\n\n한 줄  \n' + committed + 'x',
                });
                await page.keyboard.press('Enter');
                await page.keyboard.press('y');
                expect((await snapshot()).markdown).toBe(
                    '## 제목\n\n한 줄  \n' + committed + 'x\n\n' + (replace ? '' : '&nbsp;  \n') + 'y',
                );
            }
        });
    }
});
