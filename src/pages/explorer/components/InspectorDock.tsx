import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';

import {
  loadInspectorPreferences,
  saveInspectorPreferences,
  type InspectorDockPlacement,
} from '@/application/preferences/inspector-preferences';
import Tooltip from '@/components/base/Tooltip';
import { useDialogFocus } from '@/components/base/useDialogFocus';

interface InspectorRenderActions {
  readonly exitFullScreen: () => void;
}

interface InspectorDockProps {
  readonly open: boolean;
  readonly path: string | null;
  readonly children: ReactNode;
  readonly renderInspector: (actions: InspectorRenderActions) => ReactNode;
  readonly onOpen: () => void;
  readonly onClose: () => void;
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

/**
 * Tracks a resize handle 1:1 with the pointer, keeping the edge where it was
 * grabbed instead of jumping to the pointer.
 */
function startPointerResize(
  event: PointerEvent<HTMLDivElement>,
  update: (coordinate: number) => void,
  coordinate: 'clientX' | 'clientY',
) {
  event.preventDefault();
  const handle = event.currentTarget;
  const bounds = handle.getBoundingClientRect();
  const handleCenter = coordinate === 'clientX'
    ? bounds.left + bounds.width / 2
    : bounds.top + bounds.height / 2;
  const grabOffset = event[coordinate] - handleCenter;
  handle.setPointerCapture?.(event.pointerId);
  const move = (moveEvent: globalThis.PointerEvent) => update(moveEvent[coordinate] - grabOffset);
  const stop = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', stop);
    handle.removeEventListener('pointercancel', stop);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', stop);
  handle.addEventListener('pointercancel', stop);
}

// Leave space for the folder controls even when a saved desktop width
// is restored on a tablet or the sidebar expands.
function useRightDockLimit(container: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState(window.innerWidth);
  useEffect(() => {
    const root = container.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(root);
    return () => observer.disconnect();
  }, [container]);
  return Math.min(720, Math.floor(width) - 366);
}

export default function InspectorDock({
  open,
  path,
  children,
  renderInspector,
  onOpen,
  onClose,
}: InspectorDockProps) {
  const containerRef = useRef<HTMLElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [preferences, setPreferences] = useState(() => (
    loadInspectorPreferences(browserStorage(), window.innerWidth)
  ));
  const [fullScreen, setFullScreen] = useState(false);
  const [narrow, setNarrow] = useState(() => window.innerWidth < 768);
  const limit = useRightDockLimit(containerRef);
  const allowRight = limit >= 280;
  const placement = allowRight ? preferences.placement : 'bottom';
  const rightWidth = Math.min(preferences.rightWidth, limit);
  const visible = open && Boolean(path);
  const fullScreenVisible = visible && (fullScreen || narrow);
  const dockedVisible = visible && !fullScreenVisible;

  useEffect(() => {
    saveInspectorPreferences(browserStorage(), preferences);
  }, [preferences]);

  useEffect(() => {
    const update = () => setNarrow(window.innerWidth < 768);
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  const exitFullScreen = () => {
    if (narrow) onClose();
    else setFullScreen(false);
  };
  useDialogFocus(fullScreenVisible, dialogRef, exitFullScreen);

  const setPlacement = (placement: InspectorDockPlacement) => {
    setPreferences((current) => ({ ...current, placement }));
    setFullScreen(false);
  };
  const updateBottomRatio = (clientY: number) => {
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds?.height) return;
    const ratio = (bounds.bottom - clientY) / bounds.height;
    setPreferences((current) => ({
      ...current,
      bottomRatio: clamp(ratio, 0.2, 0.75),
    }));
  };
  const updateRightWidth = (clientX: number) => {
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds?.width) return;
    const maximum = limit;
    setPreferences((current) => ({
      ...current,
      rightWidth: clamp(bounds.right - clientX, 280, maximum),
    }));
  };
  const resizeFromKeyboard = (
    event: KeyboardEvent<HTMLDivElement>,
    placement: InspectorDockPlacement,
  ) => {
    if (placement === 'bottom' && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    if (placement === 'right' && !['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    setPreferences((current) => placement === 'bottom'
      ? {
          ...current,
          bottomRatio: clamp(
            current.bottomRatio + (event.key === 'ArrowUp' ? 0.05 : -0.05),
            0.2,
            0.75,
          ),
        }
      : {
          ...current,
          rightWidth: clamp(
            Math.min(current.rightWidth, limit) + (event.key === 'ArrowLeft' ? 24 : -24),
            280,
            limit,
          ),
        });
  };

  const inspector = renderInspector({
    exitFullScreen: () => setFullScreen(false),
  });

  return (
    <main ref={containerRef} id="main-content" tabIndex={-1} className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      {placement === 'bottom' ? (
        <>
          <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
          {dockedVisible && (
            <>
              <div
                role="separator"
                aria-label="Resize bottom inspector"
                aria-orientation="horizontal"
                aria-valuemin={20}
                aria-valuemax={75}
                aria-valuenow={Math.round(preferences.bottomRatio * 100)}
                tabIndex={0}
                onPointerDown={(event) => startPointerResize(event, updateBottomRatio, 'clientY')}
                onKeyDown={(event) => resizeFromKeyboard(event, 'bottom')}
                className="group flex h-1.5 shrink-0 cursor-row-resize items-center justify-center bg-background-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              >
                <span className="h-0.5 w-12 rounded-full bg-background-400 group-hover:bg-primary-400" />
              </div>
              <aside aria-label="Secret inspector" className="flex min-h-[180px] shrink-0 flex-col border-t border-background-200 bg-background-50" style={{ height: `${preferences.bottomRatio * 100}%` }}>
                <InspectorHeader
                  path={path}
                  placement={placement} allowRight={allowRight}
                  fullScreen={false}
                  onPlacementChange={setPlacement}
                  onEnterFullScreen={() => setFullScreen(true)}
                  onExitFullScreen={exitFullScreen}
                  onClose={onClose}
                />
                <div className="min-h-0 flex-1 overflow-hidden">{inspector}</div>
              </aside>
            </>
          )}
        </>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
          {dockedVisible && (
            <>
              <div
                role="separator"
                aria-label="Resize right inspector"
                aria-orientation="vertical"
                aria-valuemin={280}
                aria-valuemax={limit}
                aria-valuenow={Math.round(rightWidth)}
                tabIndex={0}
                onPointerDown={(event) => startPointerResize(event, updateRightWidth, 'clientX')}
                onKeyDown={(event) => resizeFromKeyboard(event, 'right')}
                className="group flex w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-background-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400"
              >
                <span className="h-12 w-0.5 rounded-full bg-background-400 group-hover:bg-primary-400" />
              </div>
              <aside aria-label="Secret inspector" className="flex min-h-0 shrink-0 flex-col border-l border-background-200 bg-background-50" style={{ width: rightWidth }}>
                <InspectorHeader
                  path={path}
                  placement={placement} allowRight={allowRight}
                  fullScreen={false}
                  onPlacementChange={setPlacement}
                  onEnterFullScreen={() => setFullScreen(true)}
                  onExitFullScreen={exitFullScreen}
                  onClose={onClose}
                />
                <div className="min-h-0 flex-1 overflow-hidden">{inspector}</div>
              </aside>
            </>
          )}
        </div>
      )}

      {!visible && path && <OpenInspectorButton path={path} onOpen={onOpen} />}

      {fullScreenVisible && (
        <div className="fixed inset-0 z-fullscreen bg-background-50">
          <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={path ?? 'Secret inspector'} tabIndex={-1} className="flex h-full min-h-0 flex-col">
            <InspectorHeader
              path={path}
              placement={placement} allowRight={allowRight}
              fullScreen
              onPlacementChange={setPlacement}
              onEnterFullScreen={() => setFullScreen(true)}
              onExitFullScreen={exitFullScreen}
              onClose={onClose}
            />
            <div className="min-h-0 flex-1 overflow-hidden">
              {inspector}
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function OpenInspectorButton({ path, onOpen }: { readonly path: string; readonly onOpen: () => void }) {
  return (
    <button
      type="button"
      aria-label="Open inspector"
      title={path}
      onClick={onOpen}
      className="flex min-h-11 w-full shrink-0 items-center gap-2 border-t border-background-300 bg-background-50 px-4 text-xs hover:bg-background-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400 sm:min-h-9"
    >
      <i aria-hidden="true" className="ri-layout-bottom-2-line text-base text-primary-600" />
      <span className="shrink-0 font-medium text-primary-700">Open inspector</span>
      <span className="min-w-0 flex-1 truncate text-left font-mono text-foreground-600">{path}</span>
      <i aria-hidden="true" className="ri-arrow-up-s-line text-base" />
    </button>
  );
}

function InspectorHeader({
  path,
  placement,
  allowRight,
  fullScreen,
  onPlacementChange,
  onEnterFullScreen,
  onExitFullScreen,
  onClose,
}: {
  readonly path: string | null;
  readonly placement: InspectorDockPlacement;
  readonly allowRight: boolean;
  readonly fullScreen: boolean;
  readonly onPlacementChange: (placement: InspectorDockPlacement) => void;
  readonly onEnterFullScreen: () => void;
  readonly onExitFullScreen: () => void;
  readonly onClose: () => void;
}) {
  const placementClass = (target: InspectorDockPlacement) => (
    !fullScreen && placement === target
      ? 'bg-primary-100 text-primary-700'
      : 'text-foreground-400 hover:bg-background-100 hover:text-foreground-700'
  );
  return (
    <div className="flex min-h-12 shrink-0 items-center gap-2 border-b border-background-200 bg-background-50 px-2 sm:h-9 sm:min-h-0 sm:px-3">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-foreground-500">Inspector</span>
      <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-foreground-400">{path}</span>
      <div className="flex items-center gap-0.5">
        <Tooltip content="Dock inspector at bottom">
          <button type="button" aria-label="Dock inspector at bottom" onClick={() => onPlacementChange('bottom')} className={`hidden h-11 w-11 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6 md:flex ${placementClass('bottom')}`}><i className="ri-layout-bottom-2-line text-xs" aria-hidden="true" /></button>
        </Tooltip>
        {allowRight && <Tooltip content="Dock inspector at right">
          <button type="button" aria-label="Dock inspector at right" onClick={() => onPlacementChange('right')} className={`hidden h-11 w-11 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6 md:flex ${placementClass('right')}`}><i className="ri-layout-right-2-line text-xs" aria-hidden="true" /></button>
        </Tooltip>}
        <Tooltip content={fullScreen ? 'Exit full screen' : 'Open inspector full screen'}>
          <button type="button" aria-label={fullScreen ? 'Exit inspector full screen' : 'Open inspector full screen'} onClick={fullScreen ? onExitFullScreen : onEnterFullScreen} className="flex h-11 w-11 items-center justify-center rounded text-foreground-400 hover:bg-background-100 hover:text-foreground-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6"><i className={fullScreen ? 'ri-fullscreen-exit-line text-xs' : 'ri-fullscreen-line text-xs'} aria-hidden="true" /></button>
        </Tooltip>
        <Tooltip content="Close inspector">
          <button type="button" aria-label="Close inspector" onClick={onClose} className="flex h-11 w-11 items-center justify-center rounded text-foreground-400 hover:bg-background-100 hover:text-foreground-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 sm:h-6 sm:w-6"><i className="ri-close-line text-xs" aria-hidden="true" /></button>
        </Tooltip>
      </div>
    </div>
  );
}
