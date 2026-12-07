import { expect, test, type Page } from '@playwright/test';
import { touchDragSticker } from './helpers/touchDrag.ts';

function computeTouchLiftOffsetY(renderedHeight: number): number {
  return Math.round(Math.max(64, Math.min(108, renderedHeight * 0.42 + 44)));
}

async function waitForMockReady(page: Page): Promise<void> {
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('tray-item-rug')).toBeVisible();
  await page.waitForFunction(() => {
    const pt = window.__STICKER_TEST__?.getTargetScreenPoint('rug');
    return pt !== null && pt !== undefined && pt.renderedHeight > 0;
  });
}

async function assertHudFitsWithinViewport(
  page: Page,
  viewportWidth: number
): Promise<void> {
  const leftGroup = page.locator('.hud-group-left');
  const rightGroup = page.locator('.hud-group-right');
  await expect(leftGroup).toBeVisible();
  await expect(rightGroup).toBeVisible();

  const leftBox = await leftGroup.boundingBox();
  const rightBox = await rightGroup.boundingBox();
  expect(leftBox).not.toBeNull();
  expect(rightBox).not.toBeNull();

  // 两侧 HUD 均在视口范围内且彼此不重叠
  expect(leftBox!.x).toBeGreaterThanOrEqual(0);
  expect(rightBox!.x + rightBox!.width).toBeLessThanOrEqual(viewportWidth + 1);
  expect(leftBox!.x + leftBox!.width).toBeLessThanOrEqual(rightBox!.x + 1);
}

test('tablet portrait & landscape: full HUD, zoom controls, touch snap, and rotation recenter', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/?level=__mock__&e2e=1');
  await waitForMockReady(page);

  // 1. 平板竖屏：HUD 不溢出，计时器可见
  await assertHudFitsWithinViewport(page, 820);
  await expect(page.locator('.timer-badge')).toBeVisible();

  // 2. 浮动缩放按钮（放大 / 缩小 / 回正）精确生效
  const initialTransform = await page.evaluate(() =>
    window.__STICKER_TEST__?.getStageTransform()
  );
  expect(initialTransform).not.toBeNull();

  await page.getByTestId('btn-zoom-in').click();
  const zoomedInTransform = await page.evaluate(() =>
    window.__STICKER_TEST__?.getStageTransform()
  );
  expect(zoomedInTransform!.scale).toBeGreaterThan(initialTransform!.scale);

  await page.getByTestId('btn-zoom-out').click();
  const zoomedOutTransform = await page.evaluate(() =>
    window.__STICKER_TEST__?.getStageTransform()
  );
  expect(zoomedOutTransform!.scale).toBeLessThan(zoomedInTransform!.scale);

  await page.getByTestId('btn-recenter').click();

  // 3. 平板触屏拖放吸附贴纸
  const trayBox = await page.getByTestId('tray-item-rug').boundingBox();
  expect(trayBox).not.toBeNull();
  const target = await page.evaluate(
    () => window.__STICKER_TEST__?.getTargetScreenPoint('rug') ?? null
  );
  expect(target).not.toBeNull();

  await touchDragSticker(page, {
    fromX: trayBox!.x + trayBox!.width / 2,
    fromY: trayBox!.y + trayBox!.height / 2,
    toX: target!.clientX,
    toY: target!.clientY + computeTouchLiftOffsetY(target!.renderedHeight),
  });
  await expect(page.getByTestId('progress-badge')).toHaveText('1 / 4');

  // 4. 旋转至平板横屏（1180x820）：画布自动重新居中，目标贴纸仍在可视区内
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.waitForTimeout(120);
  await assertHudFitsWithinViewport(page, 1180);

  const counterAfterRotate = await page.evaluate(
    () => window.__STICKER_TEST__?.getTargetScreenPoint('counter') ?? null
  );
  expect(counterAfterRotate).not.toBeNull();
  expect(counterAfterRotate!.clientX).toBeGreaterThan(60);
  expect(counterAfterRotate!.clientX).toBeLessThan(1120);
  expect(counterAfterRotate!.clientY).toBeGreaterThan(60);
  expect(counterAfterRotate!.clientY).toBeLessThan(700);

  expect(pageErrors).toEqual([]);
});

test('compact phone portrait & landscape: zero HUD overflow, compact landscape tray, and collapsible bottom-sheet editor', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));

  // 1. 小屏手机竖屏（iPhone SE 375x667）：HUD 严格不重叠、不溢出
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/?level=__mock__&e2e=1');
  await waitForMockReady(page);
  await assertHudFitsWithinViewport(page, 375);

  // 2. 旋转至手机横屏（844x390）：托盘自动紧凑化，画布仍居中可见
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(120);
  await assertHudFitsWithinViewport(page, 844);

  const landscapeTrayBox = await page
    .getByTestId('tray-container')
    .boundingBox();
  expect(landscapeTrayBox).not.toBeNull();
  expect(landscapeTrayBox!.height).toBeLessThanOrEqual(84);

  const rugLandscape = await page.evaluate(
    () => window.__STICKER_TEST__?.getTargetScreenPoint('rug') ?? null
  );
  expect(rugLandscape).not.toBeNull();
  expect(rugLandscape!.clientY).toBeGreaterThan(40);
  expect(rugLandscape!.clientY).toBeLessThan(330);

  // 3. 手机竖屏编辑模式：面板作为底部抽屉不遮挡上方画布，并支持收起/展开
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?editor=1&level=__mock__&e2e=1');
  const editorPanel = page.getByTestId('editor-panel');
  const collapseBtn = page.getByTestId('btn-collapse-editor');
  await expect(collapseBtn).toBeVisible();
  await expect(editorPanel).toBeVisible();

  const panelBox = await editorPanel.boundingBox();
  expect(panelBox).not.toBeNull();
  expect(panelBox!.y).toBeGreaterThan(350);

  await collapseBtn.click();
  await expect(editorPanel).toHaveCount(0);
  await expect(page.getByTestId('btn-expand-editor')).toBeVisible();

  await page.getByTestId('btn-expand-editor').click();
  await expect(editorPanel).toBeVisible();

  expect(pageErrors).toEqual([]);
});
