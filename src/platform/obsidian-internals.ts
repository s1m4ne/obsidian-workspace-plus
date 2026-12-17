import type { App, Hotkey, Workspace } from 'obsidian';

export interface ObsidianHotkeyManager {
    getHotkeys?(commandId: string): Hotkey[] | null | undefined;
    getDefaultHotkeys?(commandId: string): Hotkey[] | null | undefined;
}

export interface ObsidianSearchComponent {
    setValue(value: string): this;
    onChanged?(): void;
    inputEl?: HTMLInputElement;
}

export interface ObsidianSettingTabInstance {
    id?: string;
    searchComponent?: ObsidianSearchComponent;
}

export interface ObsidianSetting {
    open(): void;
    openTabById(id: string): ObsidianSettingTabInstance | undefined;
    activeTab?: ObsidianSettingTabInstance;
}

export interface AppWithInternals extends App {
    hotkeyManager?: ObsidianHotkeyManager;
    setting?: ObsidianSetting;
}

export function getHotkeyManager(app: App): ObsidianHotkeyManager | null {
    const internals = app as AppWithInternals;
    return internals.hotkeyManager ?? null;
}

export function getSetting(app: App): ObsidianSetting | null {
    const internals = app as AppWithInternals;
    return internals.setting ?? null;
}

export function openSettingTab(app: App, tabId: string): ObsidianSettingTabInstance | undefined {
    const setting = getSetting(app);
    if (!setting) return undefined;
    try {
        setting.open();
        return setting.openTabById(tabId);
    } catch {
        return undefined;
    }
}

export function openHotkeysSetting(app: App, searchQuery?: string): void {
    const setting = getSetting(app);
    if (!setting) return;
    try {
        setting.open();
        setting.openTabById('hotkeys');
        if (searchQuery && setting.activeTab?.searchComponent) {
            const sc = setting.activeTab.searchComponent;
            sc.setValue(searchQuery);
            if (typeof sc.onChanged === 'function') {
                sc.onChanged();
            }
            if (sc.inputEl) {
                sc.inputEl.dispatchEvent(new Event('input'));
            }
        }
    } catch {
        // Safe fall-through if internal structure changes
    }
}

export function getCommandHotkeys(app: App, fullCommandId: string): Hotkey[] | null {
    try {
        const mgr = getHotkeyManager(app);
        if (!mgr) return null;
        const custom = typeof mgr.getHotkeys === 'function' ? mgr.getHotkeys(fullCommandId) : null;
        if (custom && custom.length > 0) {
            return custom;
        }
        const defaults = typeof mgr.getDefaultHotkeys === 'function' ? mgr.getDefaultHotkeys(fullCommandId) : null;
        if (defaults && defaults.length > 0) {
            return defaults;
        }
        return null;
    } catch {
        return null;
    }
}

export interface ElectronBounds {
    x: number;
    y: number;
    width: number;
    height: number;
}

export interface ObsidianElectronWindow {
    getBounds?(): ElectronBounds;
    getNormalBounds?(): ElectronBounds;
    setBounds?(bounds: ElectronBounds): void;
    isMaximized?(): boolean;
    maximize?(): void;
    unmaximize?(): void;
    isFullScreen?(): boolean;
    setFullScreen?(flag: boolean): void;
    isDestroyed?(): boolean;
}

export interface ObsidianPopoutWindow {
    id?: string;
    win?: {
        closed?: boolean;
        electronWindow?: ObsidianElectronWindow;
    };
}

export interface WorkspaceWithFloatingSplit extends Workspace {
    floatingSplit?: {
        children?: ObsidianPopoutWindow[];
    };
}

function isValidBounds(value: unknown): value is ElectronBounds {
    if (!value || typeof value !== 'object') return false;
    const b = value as Record<string, unknown>;
    return typeof b.x === 'number' && Number.isFinite(b.x)
        && typeof b.y === 'number' && Number.isFinite(b.y)
        && typeof b.width === 'number' && Number.isFinite(b.width) && b.width > 0
        && typeof b.height === 'number' && Number.isFinite(b.height) && b.height > 0;
}

function isCenterInside(inner: ElectronBounds, outer: ElectronBounds): boolean {
    const cx = inner.x + inner.width / 2;
    const cy = inner.y + inner.height / 2;
    return cx >= outer.x && cx <= outer.x + outer.width
        && cy >= outer.y && cy <= outer.y + outer.height;
}

function getFloatingChildren(layout: unknown): Record<string, unknown>[] | null {
    if (!layout || typeof layout !== 'object') return null;
    const floating = (layout as Record<string, unknown>).floating;
    if (!floating || typeof floating !== 'object') return null;
    const children = (floating as Record<string, unknown>).children;
    if (!Array.isArray(children) || children.length === 0) return null;
    return children.filter((c): c is Record<string, unknown> => !!c && typeof c === 'object');
}

function indexLivePopoutWindows(app: App): Map<string, ObsidianPopoutWindow> {
    const map = new Map<string, ObsidianPopoutWindow>();
    const workspace = app.workspace as WorkspaceWithFloatingSplit | undefined;
    const children = workspace?.floatingSplit?.children;
    if (!Array.isArray(children)) return map;
    for (const child of children) {
        if (child && typeof child.id === 'string' && child.id) {
            map.set(child.id, child);
        }
    }
    return map;
}

/**
 * Capture the workspace layout and enrich popout windows with live Electron
 * bounds, maximize, and fullScreen state. Obsidian's own WorkspaceWindow
 * skips updating its cached bounds while maximized or full-screen and does not
 * persist isFullScreen at all.
 */
export function captureWorkspaceLayout(app: App): unknown {
    const layout = app.workspace.getLayout();
    const floatingChildren = getFloatingChildren(layout);
    if (!floatingChildren) return layout;

    const liveById = indexLivePopoutWindows(app);
    if (liveById.size === 0) return layout;

    for (const child of floatingChildren) {
        if (typeof child.id !== 'string') continue;
        const wsWin = liveById.get(child.id);
        const ew = wsWin?.win && !wsWin.win.closed ? wsWin.win.electronWindow : undefined;
        if (!ew) continue;

        try {
            if (ew.isDestroyed?.()) continue;
            const isFullScreen = Boolean(ew.isFullScreen?.());
            const isMaximized = !isFullScreen && Boolean(ew.isMaximized?.());
            const liveBounds = ew.getBounds ? ew.getBounds() : undefined;
            const normalBounds = ew.getNormalBounds ? ew.getNormalBounds() : undefined;

            let chosen: ElectronBounds | null = null;
            if (!isFullScreen && !isMaximized) {
                chosen = isValidBounds(liveBounds) ? liveBounds : (isValidBounds(normalBounds) ? normalBounds : null);
            } else if (isValidBounds(normalBounds) && (!isValidBounds(liveBounds) || isCenterInside(normalBounds, liveBounds))) {
                chosen = normalBounds;
            } else if (isValidBounds(liveBounds)) {
                chosen = liveBounds;
            }

            if (chosen) {
                child.x = chosen.x;
                child.y = chosen.y;
                child.width = chosen.width;
                child.height = chosen.height;
            }

            if (isFullScreen) {
                child.fullScreen = true;
                child.maximize = false;
            } else {
                delete child.fullScreen;
                child.maximize = isMaximized;
            }
        } catch {
            // Safe fall-through if Electron window internals change
        }
    }

    return layout;
}

export interface RestorePopoutBoundsOptions {
    settleDelayMs?: number;
}

/**
 * Re-apply saved bounds, maximize, and fullScreen state to popout windows
 * created by workspace.changeLayout(). Obsidian recreates popouts via
 * window.open(), which macOS and Windows can clamp back to the primary display
 * for negative coordinates or edge-aligned multi-monitor bounds.
 */
export async function restorePopoutWindowBounds(
    app: App,
    layout: unknown,
    options?: RestorePopoutBoundsOptions
): Promise<void> {
    const floatingChildren = getFloatingChildren(layout);
    if (!floatingChildren) return;

    const liveById = indexLivePopoutWindows(app);
    if (liveById.size === 0) return;

    const pendingPostState: Array<{ ew: ObsidianElectronWindow; mode: 'fullscreen' | 'maximize' }> = [];

    for (const child of floatingChildren) {
        if (typeof child.id !== 'string') continue;
        const wsWin = liveById.get(child.id);
        const ew = wsWin?.win && !wsWin.win.closed ? wsWin.win.electronWindow : undefined;
        if (!ew) continue;

        try {
            if (ew.isDestroyed?.()) continue;
            const wantFullScreen = child.fullScreen === true;
            const wantMaximize = !wantFullScreen && child.maximize === true;

            if (isValidBounds(child)) {
                if (ew.isFullScreen?.()) {
                    ew.setFullScreen?.(false);
                }
                if (ew.isMaximized?.()) {
                    ew.unmaximize?.();
                }
                ew.setBounds?.({
                    x: Math.round(child.x),
                    y: Math.round(child.y),
                    width: Math.round(child.width),
                    height: Math.round(child.height),
                });
            }

            if (wantFullScreen) {
                pendingPostState.push({ ew, mode: 'fullscreen' });
            } else if (wantMaximize) {
                pendingPostState.push({ ew, mode: 'maximize' });
            }
        } catch {
            // Safe fall-through if Electron window internals change
        }
    }

    if (pendingPostState.length === 0) return;

    const delayMs = options?.settleDelayMs ?? 80;
    if (delayMs > 0 && typeof window !== 'undefined') {
        await new Promise<void>((resolve) => {
            window.setTimeout(resolve, delayMs);
        });
    }

    for (const item of pendingPostState) {
        try {
            if (item.ew.isDestroyed?.()) continue;
            if (item.mode === 'fullscreen') {
                item.ew.setFullScreen?.(true);
            } else {
                item.ew.maximize?.();
            }
        } catch {
            // Safe fall-through if Electron window internals change
        }
    }
}
