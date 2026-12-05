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

  // 从图层列表选中最底层的 rug（初始 zIndex=10），验证一键上移一层与置顶
  await editorPanel.getByTestId('layer-item-rug').click();
  await expect(zIndexInput).toHaveValue('10');

  const btnLayerUp = editorPanel.getByTestId('btn-layer-up');
  const btnLayerTop = editorPanel.getByTestId('btn-layer-top');

  // 上移一层：越过紧邻其上的 cat（zIndex=25）变为 26
  await btnLayerUp.click();
  await expect(zIndexInput).toHaveValue('26');

  // 置顶：越过当前全关卡最高的 counter（zIndex=88）变为 89，且置顶/上移按钮自动禁用
  await btnLayerTop.click();
  await expect(zIndexInput).toHaveValue('89');
  await expect(btnLayerTop).toBeDisabled();
  await expect(btnLayerUp).toBeDisabled();

  expect(pageErrors).toEqual([]);
});
