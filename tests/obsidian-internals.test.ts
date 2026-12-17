import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getHotkeyManager,
    getSetting,
    openSettingTab,
    openHotkeysSetting,
    getCommandHotkeys,
    captureWorkspaceLayout,
    restorePopoutWindowBounds,
    type AppWithInternals,
    type ElectronBounds,
    type ObsidianSettingTabInstance,
} from '../src/platform/obsidian-internals.ts';
import type { App, Hotkey } from 'obsidian';

test('obsidian internals: getHotkeyManager and getSetting return null when absent', () => {
    const fakeApp = {} as App;
    assert.equal(getHotkeyManager(fakeApp), null);
    assert.equal(getSetting(fakeApp), null);
});

test('obsidian internals: openSettingTab opens settings and tab', () => {
    let opened = false;
    let openedTab = '';
    const tabInstance: ObsidianSettingTabInstance = { id: 'workspace-plus' };
    const fakeApp: AppWithInternals = {
        setting: {
            open() {
                opened = true;
            },
            openTabById(id: string) {
                openedTab = id;
                return tabInstance;
            },
        },
    } as unknown as AppWithInternals;

    const res = openSettingTab(fakeApp, 'workspace-plus');
    assert.equal(opened, true);
    assert.equal(openedTab, 'workspace-plus');
    assert.equal(res, tabInstance);
});

test('obsidian internals: openHotkeysSetting opens hotkeys tab and sets search query', () => {
    let opened = false;
    let openedTab = '';
    let searchVal = '';
    let changeNotified = false;

    const fakeApp: AppWithInternals = {
        setting: {
            open() {
                opened = true;
            },
            openTabById(id: string) {
                openedTab = id;
                return this.activeTab;
            },
            activeTab: {
                searchComponent: {
                    setValue(val: string) {
                        searchVal = val;
                        return this;
                    },
                    onChanged() {
                        changeNotified = true;
                    },
                },
            },
        },
    } as unknown as AppWithInternals;

    openHotkeysSetting(fakeApp, 'Workspace++: next');
    assert.equal(opened, true);
    assert.equal(openedTab, 'hotkeys');
    assert.equal(searchVal, 'Workspace++: next');
    assert.equal(changeNotified, true);
});

test('obsidian internals: getCommandHotkeys returns custom or default hotkeys', () => {
    const customHotkey: Hotkey = { modifiers: ['Mod'], key: 'Enter' };
    const defaultHotkey: Hotkey = { modifiers: ['Mod', 'Shift'], key: 'Enter' };

    const appWithCustom: AppWithInternals = {
        hotkeyManager: {
            getHotkeys(cmd: string) {
                return cmd === 'plugin:custom' ? [customHotkey] : [];
            },
            getDefaultHotkeys(cmd: string) {
                return cmd === 'plugin:default' ? [defaultHotkey] : [];
            },
        },
    } as unknown as AppWithInternals;

    assert.deepEqual(getCommandHotkeys(appWithCustom, 'plugin:custom'), [customHotkey]);
    assert.deepEqual(getCommandHotkeys(appWithCustom, 'plugin:default'), [defaultHotkey]);
    assert.equal(getCommandHotkeys(appWithCustom, 'plugin:none'), null);
});

test('obsidian internals: captureWorkspaceLayout records live bounds, maximize, and fullScreen', () => {
    const mockApp = {
        workspace: {
            getLayout: () => ({
                main: { id: 'main-1' },
                floating: {
                    id: 'floating-root',
                    type: 'floating',
                    children: [
                        { id: 'win-normal', type: 'window', x: 10, y: 10, width: 500, height: 500 },
                        { id: 'win-max-moved', type: 'window', x: 100, y: 100, width: 800, height: 600 },
                        { id: 'win-full', type: 'window', x: 20, y: 20, width: 600, height: 400 },
                    ],
                },
            }),
            floatingSplit: {
                children: [
                    {
                        id: 'win-normal',
                        win: {
                            electronWindow: {
                                getBounds: () => ({ x: 442, y: -938, width: 1089, height: 732 }),
                                isMaximized: () => false,
                                isFullScreen: () => false,
                            },
                        },
                    },
                    {
                        // Maximized after moving to upper monitor while normalBounds still points to main display
                        id: 'win-max-moved',
                        win: {
                            electronWindow: {
                                getBounds: () => ({ x: 0, y: -1050, width: 1920, height: 1050 }),
                                getNormalBounds: () => ({ x: 300, y: 100, width: 800, height: 600 }),
                                isMaximized: () => true,
                                isFullScreen: () => false,
                            },
                        },
                    },
                    {
                        id: 'win-full',
                        win: {
                            electronWindow: {
                                getBounds: () => ({ x: 0, y: -1080, width: 1920, height: 1080 }),
                                getNormalBounds: () => ({ x: 200, y: -900, width: 1000, height: 700 }),
                                isMaximized: () => false,
                                isFullScreen: () => true,
                            },
                        },
                    },
                ],
            },
        },
    } as unknown as App;

    const captured = captureWorkspaceLayout(mockApp) as {
        floating: { children: Array<Record<string, unknown>> };
    };

    const [normal, maxMoved, full] = captured.floating.children;
    assert.equal(normal?.x, 442);
    assert.equal(normal?.y, -938);
    assert.equal(normal?.width, 1089);
    assert.equal(normal?.height, 732);
    assert.equal(normal?.maximize, false);
    assert.equal('fullScreen' in (normal || {}), false);

    assert.equal(maxMoved?.x, 0);
    assert.equal(maxMoved?.y, -1050);
    assert.equal(maxMoved?.width, 1920);
    assert.equal(maxMoved?.height, 1050);
    assert.equal(maxMoved?.maximize, true);
    assert.equal('fullScreen' in (maxMoved || {}), false);

    assert.equal(full?.x, 200);
    assert.equal(full?.y, -900);
    assert.equal(full?.width, 1000);
    assert.equal(full?.height, 700);
    assert.equal(full?.fullScreen, true);
    assert.equal(full?.maximize, false);
});

test('obsidian internals: restorePopoutWindowBounds reapplies bounds, maximize, and fullScreen', async () => {
    const events: string[] = [];
    const boundsById = new Map<string, ElectronBounds>();

    const makeWin = (id: string, initiallyMax: boolean): { id: string; win: { electronWindow: Record<string, unknown> } } => ({
        id,
        win: {
            electronWindow: {
                isMaximized: () => initiallyMax,
                isFullScreen: () => false,
                unmaximize: () => { events.push(`${id}:unmaximize`); },
                setBounds: (b: ElectronBounds) => {
                    boundsById.set(id, b);
                    events.push(`${id}:setBounds`);
                },
                maximize: () => { events.push(`${id}:maximize`); },
                setFullScreen: (flag: boolean) => { events.push(`${id}:setFullScreen:${String(flag)}`); },
            },
        },
    });

    const mockApp = {
        workspace: {
            floatingSplit: {
                children: [
                    makeWin('win-pos', false),
                    makeWin('win-max', true),
                    makeWin('win-full', false),
                ],
            },
        },
    } as unknown as App;

    await restorePopoutWindowBounds(mockApp, {
        floating: {
            children: [
                { id: 'win-pos', x: 442.4, y: -938.2, width: 1089, height: 732 },
                { id: 'win-max', x: 0, y: -1050, width: 1920, height: 1050, maximize: true },
                { id: 'win-full', x: 200, y: -900, width: 1000, height: 700, fullScreen: true },
            ],
        },
    }, { settleDelayMs: 0 });

    assert.deepEqual(boundsById.get('win-pos'), { x: 442, y: -938, width: 1089, height: 732 });
    assert.deepEqual(boundsById.get('win-max'), { x: 0, y: -1050, width: 1920, height: 1050 });
    assert.deepEqual(boundsById.get('win-full'), { x: 200, y: -900, width: 1000, height: 700 });
    assert.deepEqual(events, [
        'win-pos:setBounds',
        'win-max:unmaximize',
        'win-max:setBounds',
        'win-full:setBounds',
        'win-max:maximize',
        'win-full:setFullScreen:true',
    ]);
});
