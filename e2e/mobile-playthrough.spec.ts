import { expect, test, type Page } from '@playwright/test';
import { touchDragSticker, touchSwipe } from './helpers/touchDrag.ts';

function computeTouchLiftOffsetY(renderedHeight: number): number {
  return Math.round(Math.max(64, Math.min(108, renderedHeight * 0.42 + 44)));
}

async function waitForMockLevelReady(page: Page): Promise<void> {
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('tray-item-rug')).toBeVisible();
  await page.waitForFunction(() => {
    const pt = window.__STICKER_TEST__?.getTargetScreenPoint('rug');
    return pt !== null && pt !== undefined && pt.renderedHeight > 0;
  });
}

async function snapStickerByTouch(page: Page, stickerId: string): Promise<void> {
  const trayItem = page.getByTestId(`tray-item-${stickerId}`);
  await expect(trayItem).toBeVisible();
  const box = await trayItem.boundingBox();
  expect(box).not.toBeNull();

  const target = await page.evaluate((id) => {
    return window.__STICKER_TEST__?.getTargetScreenPoint(id) ?? null;
  }, stickerId);
  expect(target).not.toBeNull();

  const offsetY = computeTouchLiftOffsetY(target!.renderedHeight);
  // 真实手指落点需位于目标下方 offsetY，使得抬升后的有效贴纸中心精准命中 target
  await touchDragSticker(page, {
    fromX: box!.x + box!.width / 2,
    fromY: box!.y + box!.height / 2,
    toX: target!.clientX,
    toY: target!.clientY + offsetY,
  });
}

test('mobile touch flow: tray swipe isolation, miss rebound, touch-lift snap, and Stage 2 unlock', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.goto('/?level=__mock__&e2e=1');
  await waitForMockLevelReady(page);

  await expect(page.getByTestId('progress-badge')).toHaveText('0 / 4');
  await expect(page.getByTestId('tray-item-counter')).toBeVisible();
  await expect(page.getByTestId('tray-item-cat')).toHaveCount(0);
  await expect(page.getByTestId('tray-item-coffee_machine')).toHaveCount(0);

  // 1. 横向滑动托盘：触发方向锁让位给横向滚动，不得误撕出贴纸
  const rugBoxForSwipe = await page.getByTestId('tray-item-rug').boundingBox();
  expect(rugBoxForSwipe).not.toBeNull();
  await touchSwipe(page, {
    fromX: rugBoxForSwipe!.x + rugBoxForSwipe!.width / 2,
    fromY: rugBoxForSwipe!.y + rugBoxForSwipe!.height / 2,
    toX: rugBoxForSwipe!.x + rugBoxForSwipe!.width / 2 - 90,
    toY: rugBoxForSwipe!.y + rugBoxForSwipe!.height / 2,
  });
  await expect(page.locator('.drag-preview')).toHaveCount(0);
  await expect(page.getByTestId('tray-item-rug')).toBeVisible();
  await expect(page.getByTestId('progress-badge')).toHaveText('0 / 4');

  // 2. 错位回弹：垂直向上撕出贴纸后放到明显错误位置，不得吸附且保留在托盘
  const rugBoxForMiss = await page.getByTestId('tray-item-rug').boundingBox();
  expect(rugBoxForMiss).not.toBeNull();
  await touchDragSticker(page, {
    fromX: rugBoxForMiss!.x + rugBoxForMiss!.width / 2,
    fromY: rugBoxForMiss!.y + rugBoxForMiss!.height / 2,
    toX: 48,
    toY: 160,
  });
  await expect(page.getByTestId('progress-badge')).toHaveText('0 / 4');
  await expect(page.getByTestId('tray-item-rug')).toBeVisible();

  // 3. Stage 1 触屏抬升偏移精准吸附：rug -> counter
  await snapStickerByTouch(page, 'rug');
  await expect(page.getByTestId('progress-badge')).toHaveText('1 / 4');
  await expect(page.getByTestId('tray-item-rug')).toHaveCount(0);
  // Stage 1 尚未全部完成，Stage 2 贴纸暂不解锁
  await expect(page.getByTestId('tray-item-cat')).toHaveCount(0);

  await snapStickerByTouch(page, 'counter');
  await expect(page.getByTestId('progress-badge')).toHaveText('2 / 4');
  await expect(page.getByTestId('tray-item-counter')).toHaveCount(0);

  // 4. 刷新续玩：进度与已解锁 Stage 2 持久恢复
  await page.reload();
  await expect(page.locator('canvas').first()).toBeVisible();
  await expect(page.getByTestId('progress-badge')).toHaveText('2 / 4');
  await expect(page.getByTestId('tray-item-cat')).toBeVisible();
  await expect(page.getByTestId('tray-item-coffee_machine')).toBeVisible();
  await page.waitForFunction(() => {
    const pt = window.__STICKER_TEST__?.getTargetScreenPoint('cat');
    return pt !== null && pt !== undefined && pt.renderedHeight > 0;
  });

  // 5. 完成 Stage 2 并触发通关仪式
  await snapStickerByTouch(page, 'cat');
  await expect(page.getByTestId('progress-badge')).toHaveText('3 / 4');

  await snapStickerByTouch(page, 'coffee_machine');
  await expect(page.getByTestId('progress-badge')).toHaveText('4 / 4');
  await expect(page.getByTestId('complete-banner')).toBeVisible();
  await expect(page.getByTestId('record-badge')).toBeVisible();
  await expect(page.getByTestId('btn-next-level')).toHaveCount(0);
  await expect(page.getByTestId('btn-more-levels')).toHaveCount(0);

  // 折叠通关卡片赏景后再展开恢复
  await page.getByTestId('btn-collapse-banner').click();
  await expect(page.getByTestId('complete-banner')).toHaveCount(0);
  await expect(page.getByTestId('btn-expand-banner')).toBeVisible();
  await page.getByTestId('btn-expand-banner').click();
  await expect(page.getByTestId('complete-banner')).toBeVisible();

  // 6. 延时回放：校验 isTimelapsing() 从 true 过渡到 false
  await page.getByTestId('btn-timelapse').click();
  const startedTimelapsing = await page.evaluate(
    () => window.__STICKER_TEST__?.isTimelapsing() ?? false
  );
  expect(startedTimelapsing).toBe(true);
  await page.waitForFunction(
    () => window.__STICKER_TEST__?.isTimelapsing() === false,
    undefined,
    { timeout: 5000 }
  );

  // 7. 纪念海报预览：校验 data:image/(png|jpeg);base64,
  await page.getByTestId('btn-poster').click();
  const posterImg = page.getByTestId('poster-preview');
  await expect(posterImg).toBeVisible();
  const posterSrc = await posterImg.getAttribute('src');
  expect(posterSrc).toMatch(/^data:image\/(png|jpeg);base64,/);

  expect(pageErrors).toEqual([]);
});
