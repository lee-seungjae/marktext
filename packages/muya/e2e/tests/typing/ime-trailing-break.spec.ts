import { expect, test } from '../fixtures/muya';

test.describe('Korean composition at the last hard break', () => {
    test.skip(({ browserName }) => browserName !== 'chromium', 'Uses native Chromium IME via CDP');

    test('typing on either side of a lone break after splitting a paragraph', async ({ page }) => {
        await page.evaluate(() => window.__e2e!.rebuildMuya({
            githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
        }));
        const snapshot = () => page.evaluate(() => {
            const m = window.muya!;
            const block = m.editor.scrollPage!.lastContentInDescendant()!;
            return {
                text: block.text,
                dom: block.domNode!.textContent,
                offset: block.getCursor()?.start.offset,
                markdown: m.getMarkdown(true),
            };
        });
        for (const after of [false, true]) {
            await page.evaluate(() => {
                window.muya!.setContent('', true);
                window.muya!.domNode.focus();
            });
            for (const key of ['a', 'Shift+Enter', 'ArrowLeft', 'Enter'])
                await page.keyboard.press(key);
            expect(await snapshot()).toMatchObject({ text: '\n', offset: 0 });
            if (after) {
                await page.keyboard.press('ArrowDown');
                expect((await snapshot()).offset).toBe(1);
            }
            await page.keyboard.press('y');
            const text = after ? '\ny' : 'y\n';
            expect(await snapshot()).toEqual({
                text, dom: text, offset: after ? 2 : 1,
                markdown: after ? 'a\n\n&nbsp;  \ny' : 'a\n\ny',
            });
            await page.keyboard.press('z');
            expect((await snapshot()).text).toBe(after ? '\nyz' : 'yz\n');
        }
    });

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
                expect(await snapshot()).toMatchObject({
                    text: 'y' + tail, dom: 'y' + tail, offset: 1,
                    markdown: '## 제목\n\n한 줄  \n' + committed + 'x\n\ny',
                });
            }
        });
    }

    test('respects the selection endpoints on either side of the final break', async ({ page }) => {
        test.slow(); // Exercise both commit and cancellation at different native selections.
        const cdp = await page.context().newCDPSession(page);
        await page.evaluate(() => window.__e2e!.rebuildMuya({
            githubFormatting: true, githubParagraphBreaks: true, preferLooseListItem: false, tabSize: 4,
        }));
        const snapshot = () => page.evaluate(() => {
            const m = window.muya!;
            const block = m.editor.scrollPage!.firstContentInDescendant()!;
            const cursor = block.getCursor();
            return {
                text: block.text,
                dom: block.domNode!.textContent,
                range: [cursor?.anchor.offset, cursor?.focus.offset],
                composing: m.editor.isComposing || Reflect.get(block, 'isComposed'),
                markdown: m.getMarkdown(true),
            };
        });
        // Initial text, navigation from EOF, anchor and focus in model offsets.
        const cases: [string, string[], number, number][] = [
            ['\n', [], 0, 0],
            ['b\n', ['ArrowLeft', 'Shift+ArrowLeft'], 1, 0],
            ['a\nb\n', ['ArrowLeft', 'Shift+ArrowLeft'], 3, 2],
            ['a\nb\n', ['ArrowLeft', 'ArrowLeft', 'Shift+ArrowRight'], 2, 3],
            ['a\nbb\n', ['ArrowLeft', 'Shift+ArrowLeft', 'Shift+ArrowLeft'], 4, 2],
            ['a\nb\nc\n', ['ArrowLeft', 'Shift+ArrowLeft'], 5, 4],
            ['a\nb\n', ['Shift+ArrowLeft', 'Shift+ArrowLeft'], 4, 2],
            ['a\n', ['ArrowLeft'], 1, 1],
            ['a\nb\n', ['ArrowLeft'], 3, 3],
            ['a\nb\n', [], 4, 4],
        ];
        for (const [text, keys, anchor, focus] of cases) {
            for (const committed of ['ㅎ', '']) {
                await test.step(`${JSON.stringify(text)} ${anchor}→${focus} ${committed || 'cancel'}`, async () => {
                    await page.evaluate(() => {
                        window.muya!.setContent('', true);
                        window.muya!.domNode.focus();
                    });
                    for (const char of text)
                        await page.keyboard.press(char === '\n' ? 'Shift+Enter' : char);
                    // Left cannot cross a lone synthetic break in Chromium.
                    if (text === '\n')
                        await page.evaluate(() => window.muya!.editor.scrollPage!.firstContentInDescendant()!.setCursor(0, 0, true));
                    for (const key of keys)
                        await page.keyboard.press(key);
                    expect(await snapshot()).toMatchObject({ text, range: [anchor, focus] });

                    const left = text.slice(0, Math.min(anchor, focus));
                    const right = text.slice(Math.max(anchor, focus));
                    await cdp.send('Input.imeSetComposition', { text: 'ㅎ', selectionStart: 1, selectionEnd: 1 });
                    const mid = await snapshot();
                    expect(mid.text).toBe(left + right);
                    expect(mid.dom?.replace('\u200B', '')).toBe(`${left}ㅎ${right}`);
                    if (committed)
                        await cdp.send('Input.insertText', { text: committed });
                    else
                        await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });

                    const offset = left.length + committed.length;
                    const result = left + committed + right;
                    expect(await snapshot()).toMatchObject({
                        text: result, dom: result, range: [offset, offset], composing: false,
                    });
                    if (result === '\n') {
                        const height = await page.evaluate(() => {
                            const dom = window.muya!.editor.scrollPage!.firstContentInDescendant()!.domNode!;
                            return dom.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(dom).lineHeight);
                        });
                        expect(height).toBeCloseTo(2, 1);
                    }
                    await page.keyboard.press('x');
                    const line = `${left}${committed}x`;
                    const markdown = line.replaceAll('\n', '  \n');
                    expect(await snapshot()).toMatchObject({ text: line + right, dom: line + right, markdown });
                    await page.keyboard.press('Enter');
                    await page.keyboard.press('y');
                    expect((await snapshot()).markdown).toBe(`${markdown}\n\ny`);
                });
            }
        }
    });
});
