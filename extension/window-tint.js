import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';

const ZEN_PROFILE_ROOTS = [
    '.var/app/app.zen_browser.zen/.zen',
    '.zen',
    '.config/zen',
    'snap/zen/current/.zen',
];

function rgbaTupleFromString(text) {
    const parts = text.split(',').map(part => part.trim());
    if (parts.length < 3)
        return null;
    const numbers = parts.slice(0, 4).map(part => Number.parseFloat(part));
    if (numbers.some(Number.isNaN))
        return null;
    return [
        Math.max(0, Math.min(1, numbers[0] / 255)),
        Math.max(0, Math.min(1, numbers[1] / 255)),
        Math.max(0, Math.min(1, numbers[2] / 255)),
        numbers.length > 3 ? Math.max(0, Math.min(1, numbers[3])) : 1,
    ];
}

export class WindowTintManager {
    constructor(extension) {
        this._extension = extension;
        this._cache = new Map();
        this._windowIds = new Map();
        this._settings = null;
        this._monitors = [];
        this._timerIds = new Set();
        this._pollId = 0;
        this._zenProfiles = [];
        this._zenSignatures = new Map();
        this._zenWindowCache = new Map();
        this._adwaitaWindowCache = new Map();
        this._sampleQueue = new Set();
        this._sampleId = 0;
        this._Pixbuf = null;
    }

    enable() {
        this._settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
        this._schemeChangedId = this._settings.connect(
            'changed::color-scheme', () => this._onSchemeChanged());
        this._decoder = new TextDecoder();
        this._discoverZenProfiles();
        this._connectDisplay();
        for (const actor of global.get_window_actors()) {
            if (actor.meta_window)
                this._watchWindow(actor.meta_window);
        }
        this._queueSample(global.display.focus_window);
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._refreshZen(false);
            return GLib.SOURCE_CONTINUE;
        });
        this.refreshAll();
    }

    destroy() {
        if (!global.lucent_tint_provider || global.lucent_tint_provider === this)
            global.blur_my_shell?._panel_blur?.set_tint?.(null);
        if (this._sampleId) {
            GLib.source_remove(this._sampleId);
            this._sampleId = 0;
        }
        if (this._pollId) {
            GLib.source_remove(this._pollId);
            this._pollId = 0;
        }
        for (const id of this._timerIds)
            GLib.source_remove(id);
        this._timerIds.clear();
        for (const [window, ids] of this._windowIds) {
            for (const id of ids) {
                try {
                    window.disconnect(id);
                } catch (_e) {
                    // window already gone
                }
            }
        }
        this._windowIds.clear();
        for (const monitor of this._monitors)
            monitor.cancel();
        this._monitors = [];
        if (this._settings) {
            if (this._schemeChangedId)
                this._settings.disconnect(this._schemeChangedId);
            this._settings = null;
            this._schemeChangedId = 0;
        }
        if (this._displayIds) {
            for (const [object, id] of this._displayIds) {
                try {
                    object.disconnect(id);
                } catch (_e) {
                    // already gone
                }
            }
            this._displayIds = null;
        }
        this._cache.clear();
        this._zenWindowCache.clear();
        this._adwaitaWindowCache.clear();
    }

    _connectDisplay() {
        this._displayIds = [
            [global.display, global.display.connect('notify::focus-window', () => {
                const focused = global.display.focus_window;
                this._queueSample(focused);
                this._updatePanelTint();
            })],
            [global.display, global.display.connect('window-created', (_d, w) => {
                this._watchWindow(w);
                if (w === global.display.focus_window)
                    this._queueSample(w);
                this._updatePanelTint();
            })],
            [global.workspace_manager, global.workspace_manager.connect(
                'active-workspace-changed', () => this._updatePanelTint())],
        ];
    }

    _watchWindow(window) {
        if (this._windowIds.has(window))
            return;
        const ids = [];
        for (const signal of [
            'notify::maximized-horizontally',
            'notify::maximized-vertically',
            'notify::fullscreen',
            'notify::minimized',
            'notify::wm-class',
        ])
            ids.push(window.connect(signal, () => {
                if (signal === 'notify::wm-class') {
                    this._cache.delete(window);
                    this._adwaitaWindowCache.delete(window);
                }
                this._queueSample(window);
                this._updatePanelTint();
            }));
        ids.push(window.connect('unmanaging', () => {
            this._cache.delete(window);
            this._zenWindowCache.delete(window);
            this._adwaitaWindowCache.delete(window);
            this._windowIds.delete(window);
            this._updatePanelTint();
        }));
        this._windowIds.set(window, ids);
    }

    _isDark() {
        return St.Settings.get().color_scheme === St.SystemColorScheme.PREFER_DARK;
    }

    _defaultTint() {
        return this._isDark()
            ? [46 / 255, 46 / 255, 50 / 255, 0.45]
            : [250 / 255, 250 / 255, 251 / 255, 0.40];
    }

    _isZen(window) {
        if (!window)
            return false;
        if (this._zenWindowCache.get(window))
            return true;
        let isZen = false;
        try {
            const ids = [
                window.get_gtk_application_id?.(),
                window.get_wm_class?.(),
                window.get_wm_class_instance?.(),
                window.get_sandboxed_app_id?.(),
            ].filter(Boolean).join(' ').toLowerCase();
            if (ids.includes('zen'))
                isZen = true;
        } catch (_e) {
            // fall through to app tracker and process checks
        }
        if (!isZen) {
            try {
                const app = Shell.WindowTracker.get_default()?.get_window_app?.(window);
                const appText = `${app?.get_id?.() ?? ''} ${app?.get_name?.() ?? ''}`.toLowerCase();
                if (appText.includes('zen'))
                    isZen = true;
            } catch (_e) {
                // no app match
            }
        }
        if (!isZen) {
            try {
                const pid = window.get_pid?.();
                if (pid > 0) {
                    const [ok, contents] = GLib.file_get_contents(`/proc/${pid}/cmdline`);
                    if (ok) {
                        const cmd = (this._decoder ?? new TextDecoder())
                            .decode(contents).toLowerCase();
                        if (cmd.includes('zen'))
                            isZen = true;
                    }
                }
            } catch (_e) {
                // keep as non-Zen
            }
        }
        if (isZen)
            this._zenWindowCache.set(window, true);
        return isZen;
    }

    _isAdwaita(window) {
        if (!window)
            return false;
        if (this._adwaitaWindowCache.has(window))
            return this._adwaitaWindowCache.get(window);
        let isAdwaita = false;
        try {
            const pid = window.get_pid?.();
            if (pid > 0) {
                const [ok, contents] = GLib.file_get_contents(`/proc/${pid}/maps`);
                if (ok) {
                    const text = (this._decoder ?? new TextDecoder()).decode(contents);
                    if (text.includes('libadwaita'))
                        isAdwaita = true;
                }
            }
        } catch (_e) {
            // Leave unrecognised apps on the neutral top bar.
        }
        this._adwaitaWindowCache.set(window, isAdwaita);
        return isAdwaita;
    }

    should_tint_window(window) {
        if (this._isExcludedWindow(window))
            return false;
        return this._isZen(window) || this._isAdwaita(window);
    }

    get_window_tint(window) {
        if (!window)
            return this._defaultTint();
        if (this._isZen(window)) {
            const entry = this._zenProfileForWindow(window);
            const result = entry ? this._parseZenEntry(entry) : null;
            if (result?.color)
                return result.color;
            return this._defaultTint();
        }
        if (!this._isAdwaita(window))
            return this._defaultTint();
        return this._cache.get(window) ?? this._defaultTint();
    }

    refreshAll() {
        global.blur_my_shell?._applications_blur?.refresh_all_window_tints?.();
        this._updatePanelTint();
        this._queueSample(global.display.focus_window);
    }

    _refreshWindow(window) {
        global.blur_my_shell?._applications_blur?.refresh_window_tint?.(window);
    }

    _isStaticWindow(window) {
        if (!window)
            return false;
        try {
            return (window.maximized_horizontally && window.maximized_vertically)
                || window.fullscreen;
        } catch (_e) {
            return false;
        }
    }

    _panelReferenceWindow() {
        const focused = global.display.focus_window;
        if (this._isStaticWindow(focused))
            return focused;
        try {
            const workspace = global.workspace_manager.get_active_workspace();
            if (!workspace)
                return null;
            const windows = global.display.get_tab_list(Meta.TabList.NORMAL, workspace);
            for (const window of windows) {
                if (!this._isStaticWindow(window) || window.minimized)
                    continue;
                const windowWorkspace = window.get_workspace?.();
                if (windowWorkspace && windowWorkspace !== workspace)
                    continue;
                if (window.showing_on_its_workspace &&
                    !window.showing_on_its_workspace())
                    continue;
                return window;
            }
        } catch (_e) {
            // Fall back to the neutral top bar.
        }
        return null;
    }

    _updatePanelTint() {
        if (global.lucent_tint_provider && global.lucent_tint_provider !== this)
            return;
        const panelWindow = this._panelReferenceWindow();
        if (panelWindow && this._isZen(panelWindow)) {
            const entry = this._zenProfileForWindow(panelWindow);
            const result = entry ? this._parseZenEntry(entry) : null;
            if (result?.color) {
                const baseAlpha = result.color[3];
                const alpha = result.alpha ?? baseAlpha;
                const tintAlpha = Math.min(1, alpha + baseAlpha * (1 - alpha));
                const tint = [result.color[0], result.color[1], result.color[2], tintAlpha];
                const pipeline = this._isDark()
                    ? 'pipeline_app_glass_blur'
                    : 'pipeline_app_glass_light_blur';
                global.blur_my_shell?._panel_blur?.set_tint?.(tint, pipeline);
                return;
            }
        }
        if (panelWindow && this._isAdwaita(panelWindow)) {
            const base = this.get_window_tint(panelWindow);
            const sidebarAlpha = 0.78;
            const baseAlpha = base[3];
            const tintAlpha = Math.min(1, sidebarAlpha + baseAlpha * (1 - sidebarAlpha));
            const tint = [base[0], base[1], base[2], tintAlpha];
            const pipeline = this._isDark()
                ? 'pipeline_app_glass_blur'
                : 'pipeline_app_glass_light_blur';
            global.blur_my_shell?._panel_blur?.set_tint?.(tint, pipeline);
            return;
        }
        const tint = panelWindow
            ? this.get_window_tint(panelWindow)
            : null;
        global.blur_my_shell?._panel_blur?.set_tint?.(tint);
    }

    _onSchemeChanged() {
        this._cache.clear();
        this._refreshZen(false);
        this.refreshAll();
    }

    _isExcludedWindow(window) {
        try {
            if (!window)
                return true;
            if (window.is_fullscreen?.() || window.fullscreen)
                return true;
            if (window.get_layer?.() === Meta.StackLayer.FULLSCREEN)
                return true;
            const wmClass = (window.get_wm_class?.() || '').toLowerCase();
            if (wmClass.includes('anomaly') || wmClass.includes('wine'))
                return true;
        } catch (_e) {
            // Assume excluded when window state cannot be checked.
            return true;
        }
        return false;
    }

    _queueSample(window) {
        if (this._isExcludedWindow(window))
            return;
        if (this._isZen(window) || !this._isAdwaita(window))
            return;
        if (global.lucent_tint_provider && global.lucent_tint_provider !== this)
            return;
        this._sampleQueue.add(window);
        if (this._sampleId)
            return;
        this._sampleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 350, () => {
            this._sampleId = 0;
            const queue = [...this._sampleQueue];
            this._sampleQueue.clear();
            this._processSampleQueue(queue);
            return GLib.SOURCE_REMOVE;
        });
    }

    async _processSampleQueue(queue) {
        for (const window of queue)
            await this._sampleWindow(window);
    }

    async _loadPixbuf() {
        if (this._Pixbuf)
            return this._Pixbuf;
        try {
            const mod = await import('gi://GdkPixbuf');
            this._Pixbuf = mod.default ?? mod;
            return this._Pixbuf;
        } catch (_e) {
            return null;
        }
    }

    async _captureWindow() {
        const stream = Gio.MemoryOutputStream.new_resizable();
        try {
            await new Promise((resolve, reject) => {
                try {
                    const shooter = new Shell.Screenshot();
                    shooter.screenshot_window(false, false, stream, (obj, res) => {
                        try {
                            obj.screenshot_window_finish(res);
                            resolve();
                        } catch (e) {
                            reject(e);
                        }
                    });
                } catch (e) {
                    reject(e);
                }
            });
        } finally {
            try {
                stream.close(null);
            } catch (_e) {
                // stream already closed
            }
        }
        return stream.steal_as_bytes();
    }

    async _sampleWindow(window) {
        if (!window || window.get_compositor_private() === null)
            return;
        if (this._isExcludedWindow(window) || !this._isAdwaita(window))
            return;
        if (global.lucent_tint_provider && global.lucent_tint_provider !== this)
            return;
        if (global.display.focus_window !== window)
            return;
        try {
            const bytes = await this._captureWindow();
            const GdkPixbuf = await this._loadPixbuf();
            if (!GdkPixbuf)
                return;
            const loader = GdkPixbuf.PixbufLoader.new();
            let closed = false;
            try {
                loader.write_bytes(bytes);
                loader.close();
                closed = true;
                const pixbuf = loader.get_pixbuf();
                if (!pixbuf)
                    return;
                const width = pixbuf.get_width();
                const height = pixbuf.get_height();
                const channels = pixbuf.get_n_channels();
                const stride = pixbuf.get_rowstride();
                const pixels = pixbuf.get_pixels();
                const counts = new Map();
                const addPixel = (x, y, weight) => {
                    if (x < 0 || y < 0 || x >= width || y >= height)
                        return;
                    const i = y * stride + x * channels;
                    if (pixels[i + 3] !== undefined && pixels[i + 3] < 160)
                        return;
                    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
                    if (r === undefined)
                        return;
                    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
                    const entry = counts.get(key) ?? [0, 0, 0, 0];
                    entry[0] += r * weight;
                    entry[1] += g * weight;
                    entry[2] += b * weight;
                    entry[3] += weight;
                    counts.set(key, entry);
                };
                // Sidebar/left-side surface, then the headerbar/frame strip.
                const leftWidth = Math.min(width, Math.max(24, Math.min(240, Math.round(width * 0.18))));
                const y0 = Math.round(height * 0.12);
                const y1 = Math.round(height * 0.88);
                for (let y = y0; y < y1; y += Math.max(1, Math.floor(height / 80)))
                    for (let x = 2; x < leftWidth; x += Math.max(1, Math.floor(leftWidth / 32)))
                        addPixel(x, y, 3);
                const topHeight = Math.min(height, Math.max(24, Math.min(56, Math.round(height * 0.10))));
                for (let y = 2; y < topHeight; y += 2)
                    for (let x = 4; x < width - 4; x += Math.max(4, Math.floor(width / 64)))
                        addPixel(x, y, 1);
                let best = null;
                for (const entry of counts.values()) {
                    if (!best || entry[3] > best[3])
                        best = entry;
                }
                if (!best || best[3] < 8)
                    return;
                const count = best[3];
                const alpha = this._isDark() ? 0.45 : 0.40;
                const tint = [best[0] / count / 255, best[1] / count / 255, best[2] / count / 255, alpha];
                this._cache.set(window, tint);
                this._refreshWindow(window);
                this._updatePanelTint();
            } finally {
                if (!closed) {
                    try {
                        loader.close();
                    } catch (_e) {
                        // invalid image data
                    }
                }
            }
        } catch (_e) {
            // Keep the neutral tint if the Shell capture API is unavailable.
        }
    }

    _discoverZenProfiles() {
        for (const root of ZEN_PROFILE_ROOTS) {
            const dir = Gio.File.new_for_path(GLib.build_filenamev([GLib.get_home_dir(), ...root.split('/')]));
            const profileNames = new Map();
            try {
                const ini = dir.get_child('profiles.ini');
                const [ok, bytes] = ini.load_contents(null);
                if (ok) {
                    const text = this._decoder.decode(bytes);
                    for (const block of text.split(/^\[/m)) {
                        if (!/^Profile\d+\]/m.test(block))
                            continue;
                        const name = block.match(/^Name=(.+)$/m)?.[1]?.trim();
                        const path = block.match(/^Path=(.+)$/m)?.[1]?.trim();
                        if (name && path)
                            profileNames.set(path, name);
                    }
                }
            } catch (_e) {
                // Fall back to profile directory names.
            }
            let children = [];
            try {
                children = dir.enumerate_children('standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
            } catch (_e) {
                continue;
            }
            let info;
            try {
                while ((info = children.next_file(null)) !== null) {
                    if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                        continue;
                    const profile = dir.get_child(info.get_name());
                    const prefs = profile.get_child('prefs.js');
                    if (!prefs.query_exists(null))
                        continue;
                    if (this._zenProfiles.some(p => p.prefs.get_path() === prefs.get_path()))
                        continue;
                    const css = profile.get_child('chrome').get_child('userChrome.css');
                    const entry = {
                        profile,
                        name: profileNames.get(info.get_name()) ??
                            this._zenGuessProfileName(info.get_name()),
                        prefs,
                        css,
                        prefsStamp: null,
                        prefsActive: null,
                        cssStamp: null,
                        cssText: null,
                        monitors: [],
                    };
                    try {
                        const dirMonitor = profile.monitor_directory(
                            Gio.FileMonitorFlags.WATCH_MOVES, null);
                        dirMonitor.connect('changed', (_m, file) => {
                            const name = file?.get_basename?.();
                            if (!name || name === 'prefs.js' || name === 'userChrome.css')
                                this._refreshZen(false);
                        });
                        entry.monitors.push(dirMonitor);
                        this._monitors.push(dirMonitor);
                    } catch (_e) {
                        // Polling covers profile updates.
                    }
                    try {
                        const fileMonitor = prefs.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
                        fileMonitor.connect('changed', () => this._refreshZen(false));
                        entry.monitors.push(fileMonitor);
                        this._monitors.push(fileMonitor);
                    } catch (_e) {
                        // Polling covers prefs updates.
                    }
                    this._zenProfiles.push(entry);
                }
            } finally {
                try {
                    children.close(null);
                } catch (_e) {
                    // already closed
                }
            }
        }
    }

    _fileStamp(file) {
        try {
            const info = file.query_info(
                'time::modified,time::modified-usec,standard::size',
                Gio.FileQueryInfoFlags.NONE, null);
            return `${info.get_attribute_uint64('time::modified')}:` +
                `${info.get_attribute_uint32('time::modified-usec')}:` +
                `${info.get_size()}`;
        } catch (_e) {
            return null;
        }
    }

    _zenGuessProfileName(dirName) {
        const lower = dirName.toLowerCase();
        if (lower.includes('.default'))
            return 'default';
        const dot = lower.lastIndexOf('.');
        if (dot >= 0)
            return lower.slice(dot + 1).replace(/\s*\(.*$/, '');
        return lower;
    }

    _zenProfileForWindow(window) {
        let name = 'default';
        try {
            const pid = window?.get_pid?.();
            if (pid > 0) {
                const [ok, contents] = GLib.file_get_contents(`/proc/${pid}/cmdline`);
                if (ok) {
                    const args = (this._decoder ?? new TextDecoder())
                        .decode(contents).split('\0').filter(Boolean);
                    for (let i = 0; i < args.length; i++) {
                        const arg = args[i];
                        if ((arg === '-P' || arg === '--profile') && i + 1 < args.length) {
                            name = args[i + 1];
                            break;
                        }
                        if (arg.startsWith('--profile=')) {
                            name = arg.slice('--profile='.length);
                            break;
                        }
                        if (arg.startsWith('-P') && arg.length > 2 && !arg.startsWith('--')) {
                            name = arg.slice(2);
                            break;
                        }
                    }
                }
            }
        } catch (_e) {
            // Default profile when the process command line cannot be read.
        }
        name = name.toLowerCase();
        return this._zenProfiles.find(entry => (entry.name ?? '').toLowerCase() === name)
            ?? this._zenProfiles.find(entry => (entry.name ?? '').toLowerCase() === 'default')
            ?? this._zenProfiles[0]
            ?? null;
    }

    _parseZenEntry(entry) {
        if (!entry)
            return {uuid: null, color: null, alpha: null, signature: ''};
        const stamp = this._fileStamp(entry.prefs);
        if (stamp !== entry.prefsStamp) {
            entry.prefsStamp = stamp;
            entry.prefsActive = null;
            try {
                const text = this._decoder.decode(entry.prefs.load_contents(null)[1]);
                const matches = [...text.matchAll(/user_pref\("zen\.workspaces\.active",\s*"\{?([^"}]+)\}?"\)/g)];
                if (matches.length)
                    entry.prefsActive = matches[matches.length - 1][1];
            } catch (_e) {
                // Ignore transient prefs.js writes.
            }
        }
        const activeUuid = entry.prefsActive ?? null;
        let color = null;
        let alpha = null;
        if (activeUuid) {
            try {
                const cssStamp = this._fileStamp(entry.css);
                if (cssStamp !== entry.cssStamp) {
                    entry.cssStamp = cssStamp;
                    entry.cssText = this._decoder.decode(entry.css.load_contents(null)[1]);
                }
                const css = entry.cssText ?? '';
                const escaped = activeUuid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const re = new RegExp(
                    `zen-workspace-id="\\{${escaped}\\}"[\\s\\S]{0,500}?--zen-main-browser-background:\\s*light-dark\\(rgba\\(([^)]+)\\),\\s*rgba\\(([^)]+)\\)\\)`
                );
                const match = css.match(re);
                if (match) {
                    const light = rgbaTupleFromString(match[1]);
                    const dark = rgbaTupleFromString(match[2]);
                    const chosen = this._isDark() ? dark : light;
                    if (chosen) {
                        color = [chosen[0], chosen[1], chosen[2], this._isDark() ? 0.45 : 0.40];
                        alpha = chosen[3];
                    }
                }
            } catch (_e) {
                color = null;
                alpha = null;
            }
        }
        const signature = `${activeUuid ?? ''}|${color ? color.join(',') : ''}|${alpha ?? ''}|${this._isDark()}`;
        return {uuid: activeUuid, color, alpha, signature};
    }

    _refreshZen(_force) {
        if (global.lucent_tint_provider && global.lucent_tint_provider !== this)
            return;
        let changed = false;
        for (const entry of this._zenProfiles) {
            const result = this._parseZenEntry(entry);
            const previous = this._zenSignatures.get(entry);
            if (!previous || previous.signature !== result.signature) {
                changed = true;
                this._zenSignatures.set(entry, result);
            }
        }
        if (!changed && !_force)
            return;
        for (const window of this._windowIds.keys()) {
            if (this._isZen(window))
                this._refreshWindow(window);
        }
        this._updatePanelTint();
    }
}
