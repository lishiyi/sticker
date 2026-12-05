import Konva from 'konva';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './index.css';

// iOS Safari 显存红线：渲染 React 前强制限制 Konva 像素比上限为 2
Konva.pixelRatio = Math.min(window.devicePixelRatio || 1, 2);

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
