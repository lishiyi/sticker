import { describe, expect, it } from 'vitest';
import {
  computeFitViewport,
  computePortraitFocusViewport,
  computePreviewSize,
  computeViewportInsets,
  getDragOffsetY,
  getEffectiveSnapRadius,
  isSnapHit,
  screenToWorld,
  worldToScreen,
  type ViewportTransform,
} from '../geometry.ts';

describe('geometry', () => {
  it('round-trips screenToWorld and worldToScreen accurately', () => {
    const view: ViewportTransform = {
      rectLeft: 16,
      rectTop: 48,
      stageX: -120,
      stageY: 85,
      scale: 0.75,
    };

    const world = screenToWorld(520, 410, view);
    const back = worldToScreen(world.x, world.y, view);

    expect(back.clientX).toBeCloseTo(520, 6);
    expect(back.clientY).toBeCloseTo(410, 6);
  });

  it('computes preview size with 44px min-side floor and viewport 55% max-side clamp', () => {
    // 常规缩放：无钳制
    expect(computePreviewSize(200, 100, 1, 0.8, 412)).toEqual({
      width: 160,
      height: 80,
    });

    // 极小贴纸：短边抬升至 44px 并保持宽高比
    expect(computePreviewSize(80, 40, 1, 0.5, 412)).toEqual({
      width: 88,
      height: 44,
    });

    // 超大贴纸：长边钳制到 viewportWidth * 0.55（412 * 0.55 = 226.6）并保持宽高比
    const clampedMobile = computePreviewSize(444, 244, 1, 1.2, 412);
    expect(clampedMobile.width).toBe(227);
    expect(clampedMobile.height).toBe(125);

    // 极窄视口：maxAllowed 下限为 120px
    const narrow = computePreviewSize(400, 200, 1, 1, 180);
    expect(narrow).toEqual({ width: 120, height: 60 });

    // 0 尺寸保护：不触发除零
    expect(computePreviewSize(0, 100, 1, 1, 412)).toEqual({
      width: 0,
      height: 100,
    });
  });

  it('returns 0 drag offset for mouse and clamped upward offset for touch', () => {
    expect(getDragOffsetY('mouse', 120)).toBe(0);
    expect(getDragOffsetY('mouse', 0)).toBe(0);

    // 很小的贴纸时下限为 64
    expect(getDragOffsetY('touch', 10)).toBe(64);
    // 常规尺寸：round(100 * 0.42 + 44) = 86
    expect(getDragOffsetY('touch', 100)).toBe(86);
    // 很大的贴纸时上限为 108
    expect(getDragOffsetY('touch', 300)).toBe(108);
    expect(getDragOffsetY('pen', 100)).toBe(86);
  });

  it('computes effective snap radius with screen-space floor', () => {
    // 放大时保持 baseSnapRadius
    expect(getEffectiveSnapRadius(55, 1.5, 'mouse')).toBe(55);
    expect(getEffectiveSnapRadius(55, 1.5, 'touch')).toBe(55);

    // 缩小时自动按屏幕像素最小容差放大世界半径
    expect(getEffectiveSnapRadius(50, 0.25, 'mouse')).toBeCloseTo(88, 5);
    expect(getEffectiveSnapRadius(50, 0.25, 'touch')).toBeCloseTo(136, 5);

    // 极小 scale 时由 0.05 保护避免除零
    expect(getEffectiveSnapRadius(50, 0.01, 'touch')).toBeCloseTo(34 / 0.05, 5);
  });

  it('checks snap hit correctly at boundary and zoomed-out scale', () => {
    const sticker = { targetX: 600, targetY: 790, snapRadius: 65 };

    expect(isSnapHit(sticker, 600, 790, 1, 'mouse')).toBe(true);
    expect(isSnapHit(sticker, 665, 790, 1, 'mouse')).toBe(true);
    expect(isSnapHit(sticker, 666, 790, 1, 'mouse')).toBe(false);

    // 缩放到 0.25 时触屏有效半径为 136，世界偏移 120 应命中
    expect(isSnapHit(sticker, 720, 790, 0.25, 'touch')).toBe(true);
    expect(isSnapHit(sticker, 740, 790, 0.25, 'touch')).toBe(false);
  });

  it('computes fit viewport with dynamic minScale < fitScale on narrow portrait screens', () => {
    // 竖屏 393x852 展示 1600x1200 场景：fitScale ≈ 0.221 < 0.3
    const portrait = computeFitViewport(393, 852, 1600, 1200);
    expect(portrait.fitScale).toBeCloseTo((393 * 0.9) / 1600, 5);
    expect(portrait.minScale).toBeLessThan(portrait.fitScale);
    expect(portrait.minScale).toBeCloseTo(portrait.fitScale * 0.9, 5);
    expect(portrait.maxScale).toBe(2.5);
    expect(portrait.x).toBeCloseTo((393 - 1600 * portrait.fitScale) / 2, 5);
    expect(portrait.y).toBeCloseTo((852 - 1200 * portrait.fitScale) / 2, 5);

    // 桌面 1440x900：fitScale = 0.675 > 0.3，minScale 保持 0.3
    const desktop = computeFitViewport(1440, 900, 1600, 1200);
    expect(desktop.fitScale).toBeCloseTo((900 * 0.9) / 1200, 5);
    expect(desktop.minScale).toBe(0.3);
  });

  it('zooms in around focus box on portrait viewport and keeps fit on landscape', () => {
    const focusBox = { minX: 400, minY: 500, maxX: 1200, maxY: 900 };
    const fitPortrait = computeFitViewport(393, 852, 1600, 1200);
    const portraitFocus = computePortraitFocusViewport(
      393,
      852,
      1600,
      1200,
      focusBox
    );
    expect(portraitFocus.scale).toBeGreaterThan(fitPortrait.fitScale);
    expect(portraitFocus.scale).toBeLessThanOrEqual(fitPortrait.fitScale * 1.75 + 1e-6);

    const fitLandscape = computeFitViewport(1280, 800, 1600, 1200);
    const landscapeFocus = computePortraitFocusViewport(
      1280,
      800,
      1600,
      1200,
      focusBox
    );
    expect(landscapeFocus.scale).toBeCloseTo(fitLandscape.fitScale, 6);
    expect(landscapeFocus.x).toBeCloseTo(fitLandscape.x, 6);
    expect(landscapeFocus.y).toBeCloseTo(fitLandscape.y, 6);
  });

  it('centers fit viewport inside custom HUD/tray insets without overlap', () => {
    const insets = { top: 68, right: 20, bottom: 136, left: 20 };
    const tablet = computeFitViewport(1024, 768, 1600, 1200, 0.9, insets);
    const usableW = 1024 - 40;
    const usableH = 768 - 68 - 136;
    const expectedScale = Math.min((usableW * 0.9) / 1600, (usableH * 0.9) / 1200);
    expect(tablet.fitScale).toBeCloseTo(expectedScale, 5);
    expect(tablet.y).toBeGreaterThanOrEqual(insets.top);
    expect(tablet.y + 1200 * tablet.fitScale).toBeLessThanOrEqual(768 - insets.bottom + 1);
  });

  it('computes responsive viewport insets across phone, landscape phone, tablet, and desktop', () => {
    const phonePortraitPlay = computeViewportInsets(390, 844, {
      mode: 'play',
      hasTray: true,
      hasOpenEditorPanel: false,
    });
    expect(phonePortraitPlay.top).toBe(60);
    expect(phonePortraitPlay.bottom).toBe(122);

    const phoneLandscapePlay = computeViewportInsets(844, 390, {
      mode: 'play',
      hasTray: true,
      hasOpenEditorPanel: false,
    });
    expect(phoneLandscapePlay.top).toBe(52);
    expect(phoneLandscapePlay.bottom).toBe(90);

    const tabletPlay = computeViewportInsets(820, 1180, {
      mode: 'play',
      hasTray: true,
      hasOpenEditorPanel: false,
    });
    expect(tabletPlay.top).toBe(68);
    expect(tabletPlay.bottom).toBe(136);

    const tabletEditorOpen = computeViewportInsets(1024, 768, {
      mode: 'editor',
      hasTray: false,
      hasOpenEditorPanel: true,
    });
    expect(tabletEditorOpen.right).toBe(324);

    const phoneEditorOpen = computeViewportInsets(390, 844, {
      mode: 'editor',
      hasTray: false,
      hasOpenEditorPanel: true,
    });
    expect(phoneEditorOpen.bottom).toBeGreaterThanOrEqual(240);
    expect(phoneEditorOpen.bottom).toBeLessThanOrEqual(290);
    expect(phoneEditorOpen.right).toBe(12);

    const completeNoTray = computeViewportInsets(820, 1180, {
      mode: 'play',
      hasTray: false,
      hasOpenEditorPanel: false,
    });
    expect(completeNoTray.bottom).toBe(24);
  });
});
