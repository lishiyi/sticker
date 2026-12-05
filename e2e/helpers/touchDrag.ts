import type { Page } from '@playwright/test';

export interface TouchDragOptions {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  steps?: number;
  stepDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 通过 Chromium CDP Input.dispatchTouchEvent 派发真实直线触屏滑动（用于测试托盘横向滚动不误拖）。
 */
export async function touchSwipe(
  page: Page,
  { fromX, fromY, toX, toY, steps = 10, stepDelayMs = 16 }: TouchDragOptions
): Promise<void> {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: Math.round(fromX), y: Math.round(fromY), id: 1 }],
    });
    await sleep(stepDelayMs);

    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = Math.round(fromX + (toX - fromX) * t);
      const y = Math.round(fromY + (toY - fromY) * t);
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y, id: 1 }],
      });
      await sleep(stepDelayMs);
    }

    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } finally {
    await client.detach();
  }
}

/**
 * 通过 Chromium CDP Input.dispatchTouchEvent 模拟触屏从托盘向上撕出贴纸并拖至目标点。
 *
 * 方向锁防呆约束：
 * 前两步 touchMove 必须先纯垂直向上移动至少 16px（此处两步合计向上 20px，横向位移为 0），
 * 确保稳定通过 8px 方向锁定进入 dragging 态，再平滑插值移向目标坐标，
 * 避免目标在斜侧方时首帧横向位移偏大被误判为托盘横向滚动。
 */
export async function touchDragSticker(
  page: Page,
  { fromX, fromY, toX, toY, steps = 14, stepDelayMs = 16 }: TouchDragOptions
): Promise<void> {
  const client = await page.context().newCDPSession(page);
  const startX = Math.round(fromX);
  const startY = Math.round(fromY);
  // 前两步纯垂直向上移动合计 20px（>= 16px）
  const lockStep1Y = startY - 10;
  const lockStep2Y = startY - 20;

  try {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: startX, y: startY, id: 1 }],
    });
    await sleep(stepDelayMs);

    // Step 1: 纯垂直向上 10px
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX, y: lockStep1Y, id: 1 }],
    });
    await sleep(stepDelayMs);

    // Step 2: 纯垂直向上至 20px（满足至少 16px 纯垂直启动，确保进入 dragging 态）
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: startX, y: lockStep2Y, id: 1 }],
    });
    await sleep(stepDelayMs);

    // 后续平滑移向目标坐标
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const x = Math.round(startX + (toX - startX) * t);
      const y = Math.round(lockStep2Y + (toY - lockStep2Y) * t);
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y, id: 1 }],
      });
      await sleep(stepDelayMs);
    }

    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
  } finally {
    await client.detach();
  }
}
