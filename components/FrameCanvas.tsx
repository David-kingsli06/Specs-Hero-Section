'use client';

import React, { useRef, useEffect, useState } from 'react';
import { TOTAL_FRAMES, getFramePath, progressToFrameIndex } from '@/lib/frames';
import { createFrameStore, getDecodeWindowSize } from '@/lib/frameStore';
import { drawCover, fitCanvas } from '@/lib/canvas';

interface FrameCanvasProps {
  progress: number; // raw progress (0 to 1)
  reducedMotion: boolean;
  onFirstFramesDecoded?: () => void;
  onLoadingProgress?: (ratio: number) => void;
}

const FRAME_ZOOM = 1.04; // slight centre crop

const toFrame = (progress: number) => progressToFrameIndex(progress);

export const FrameCanvas: React.FC<FrameCanvasProps> = ({
  progress,
  reducedMotion,
  onFirstFramesDecoded,
  onLoadingProgress,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetRef = useRef(progress);
  const wakeRef = useRef<() => void>(() => {});
  const [canvasVisible, setCanvasVisible] = useState(false);

  // The callbacks are new on every parent render. Keeping them in refs stops
  // that from restarting the frame loader.
  const onReadyRef = useRef(onFirstFramesDecoded);
  const onProgressRef = useRef(onLoadingProgress);
  useEffect(() => {
    onReadyRef.current = onFirstFramesDecoded;
    onProgressRef.current = onLoadingProgress;
  });

  useEffect(() => {
    targetRef.current = progress;
    wakeRef.current();
  }, [progress]);

  // Frame loading, canvas drawing and smoothed playback
  useEffect(() => {
    if (reducedMotion) return;

    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;

    let current = targetRef.current; // eased progress, 0 to 1
    let targetFrame = toFrame(current);
    let drawnBitmap: ImageBitmap | null = null;
    let drawRequest = 0;
    let loop = 0;
    let lastTime = 0;

    const store = createFrameStore({
      scenes: [{ folder: 'verity', frameCount: TOTAL_FRAMES }],
      getUrl: (_folder, frameNumber) => getFramePath(frameNumber - 1),
      windowSize: getDecodeWindowSize(),
      // Decodes finish in bursts, so draw at most once per screen refresh.
      onDecoded: () => {
        if (drawRequest) return;
        drawRequest = requestAnimationFrame(() => {
          drawRequest = 0;
          draw();
        });
      },
      onProgress: (percent, ready) => {
        onProgressRef.current?.(percent / 100);
        if (ready) {
          setCanvasVisible(true);
          onReadyRef.current?.();
        }
      },
    });

    // Draws the best available frame, skipping repeat draws.
    function draw() {
      if (!ctx) return;
      const nearest = store.getNearest(targetFrame);
      if (!nearest || nearest.bitmap === drawnBitmap) return;
      drawCover(ctx, nearest.bitmap, FRAME_ZOOM);
      drawnBitmap = nearest.bitmap;
    }

    const showFrame = () => {
      const frame = toFrame(current);
      if (frame !== targetFrame) {
        targetFrame = frame;
        store.setPlayhead(frame);
      }
      draw();
    };

    // Eases at the same speed on any refresh rate, and stops once caught up.
    const tick = (time: number) => {
      const elapsed = Math.min(0.1, lastTime ? (time - lastTime) / 1000 : 1 / 60);
      lastTime = time;
      const target = targetRef.current;
      current += (target - current) * (1 - Math.exp(-elapsed / 0.27));
      const settled = Math.abs(target - current) < 0.0005;
      if (settled) current = target;
      showFrame();
      loop = settled ? 0 : requestAnimationFrame(tick);
      if (settled) lastTime = 0;
    };
    wakeRef.current = () => {
      if (!loop) loop = requestAnimationFrame(tick);
    };

    const resizeObserver = new ResizeObserver(() => {
      if (fitCanvas(canvas)) {
        drawnBitmap = null; // resizing clears the canvas
        draw();
      }
    });
    resizeObserver.observe(canvas);
    fitCanvas(canvas);
    store.setPlayhead(targetFrame);
    store.start();
    wakeRef.current();

    return () => {
      wakeRef.current = () => {};
      resizeObserver.disconnect();
      cancelAnimationFrame(loop);
      cancelAnimationFrame(drawRequest);
      store.destroy();
    };
  }, [reducedMotion]);

  if (reducedMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label="Verity Frame Co. sunglasses, shown flexing in hand, turning to show every side, and settling in their final form as you scroll."
      className={`absolute inset-0 w-full h-full transition-opacity duration-600 ease-out pointer-events-none ${
        canvasVisible ? 'opacity-100' : 'opacity-0'
      }`}
    />
  );
};
