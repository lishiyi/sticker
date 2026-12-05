import { expect, test } from '@playwright/test';

test('desktop editor mode: hides tray, selects sticker via canvas click, and updates zIndex & scale', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/?editor=1&level=__mock__&e2e=1');

  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('tray-container')).toHaveCount(0);
  await expect(page.getByTestId('editor-panel')).toBeVisible();

  // 等待测试桥就绪并获取贴纸屏幕中心坐标
  await page.waitForFunction(() => {
    const pt = window.__STICKER_TEST__?.getTargetScreenPoint('counter');
    return pt !== null && pt !== undefined && pt.renderedHeight > 0;
  });

  // 点击画布上的贴纸（透明像素精准命中）唤出对应编辑表单
  const counterPoint = await page.evaluate(() => {
    return window.__STICKER_TEST__?.getTargetScreenPoint('counter') ?? null;
  });
  expect(counterPoint).not.toBeNull();

  await page.mouse.click(counterPoint!.clientX, counterPoint!.clientY);

  const editorPanel = page.getByTestId('editor-panel');
  const zIndexInput = editorPanel.locator('input[name="zIndex"]');
  const scaleInput = editorPanel.locator('input[name="scale"]');

  await expect(zIndexInput).toBeVisible();
  await expect(scaleInput).toBeVisible();

  // 修改 zIndex 与 scale 并验证生效
  await zIndexInput.fill('88');
  await expect(zIndexInput).toHaveValue('88');

  await scaleInput.fill('1.5');
  await expect(scaleInput).toHaveValue('1.5');
  await expect(editorPanel).toContainText('有效总缩放: 1.5');

  expect(pageErrors).toEqual([]);
});
