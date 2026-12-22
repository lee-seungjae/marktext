import type { Locator, Page } from '@playwright/test';

// A collapsed range right after a newline has no client rects, so the painted
// caret is located in a screenshot instead: glyphs hidden, caret pure red.
export async function paintedCaretLine(page: Page, block: Locator): Promise<number | null> {
    const clip = (await block.boundingBox())!;
    const lineHeight = await block.evaluate(el => Number.parseFloat(getComputedStyle(el).lineHeight));
    clip.x -= 2;
    clip.width += 4;

    for (let attempt = 0; attempt < 10; attempt++) {
        const png = await page.screenshot({ clip, caret: 'initial', scale: 'css' });
        const caretY = await page.evaluate(async (base64) => {
            const image = new Image();
            image.src = `data:image/png;base64,${base64}`;
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = image.width;
            canvas.height = image.height;
            const context = canvas.getContext('2d')!;
            context.drawImage(image, 0, 0);
            const { data, width, height } = context.getImageData(0, 0, image.width, image.height);
            const rows: number[] = [];
            for (let y = 0; y < height; y++) {
                for (let x = 0; x < width; x++) {
                    const i = (y * width + x) * 4;
                    if (data[i] > 200 && data[i + 1] < 60 && data[i + 2] < 60) {
                        rows.push(y);
                        break;
                    }
                }
            }
            return rows.length ? (rows[0] + rows[rows.length - 1]) / 2 : null;
        }, png.toString('base64'));

        if (caretY != null)
            return Math.floor(caretY / lineHeight) + 1;
        await page.waitForTimeout(100);
    }

    return null;
}
