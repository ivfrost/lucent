import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {WindowTintManager} from './window-tint.js';

// Keep GNOME's built-in Quick Settings order first, then extension-added
// switches (Caffeine, GSConnect, Night Light slider, ...) after, alphabetically.
const INDICATOR_ORDER = [
    '_system',
    '_volumeOutput',
    '_volumeInput',
    '_brightness',
    '_camera',
    '_remoteAccess',
    '_thunderbolt',
    '_location',
    '_network',
    '_bluetooth',
    '_powerProfiles',
    '_nightLight',
    '_darkMode',
    '_doNotDisturb',
    '_backlight',
    '_rfkill',
    '_autoRotate',
    '_unsafeMode',
];

function itemKey(item) {
    try {
        if (typeof item.title === 'string' && item.title)
            return item.title.toLocaleLowerCase();
        if (item.label_actor?.text)
            return item.label_actor.text.toLocaleLowerCase();
        if (item.slider?.accessible_name)
            return item.slider.accessible_name.toLocaleLowerCase();
        if (item.accessible_name)
            return item.accessible_name.toLocaleLowerCase();
        if (typeof item.iconName === 'string' && item.iconName)
            return item.iconName.toLocaleLowerCase();
    } catch (_e) {
        // actor may be in the middle of being destroyed
    }
    return item.constructor?.name?.toLowerCase?.() ?? '';
}

export default class GnomeStyleExtension extends Extension {
    enable() {
        this._panel = Main.panel.statusArea.quickSettings ?? null;
        this._grid = this._panel?.menu?._grid ?? null;
        this._connections = [];
        this._timeoutId = 0;
        this._timers = [];
        this._reordering = false;
        this._gdmDialogGroup = null;
        this._gdmUiGroup = null;
        this._gdmBackgrounds = [];
        this._gdmConnections = [];
        this._activities = null;
        this._origActivitiesToggleAction = null;
        this._origActivitiesClickGesture = null;
        this._dockBlurTargets = new Map();
        this._dockBlurScanId = 0;
        this._tintManager = null;

        if (Main.sessionMode.currentMode === 'gdm') {
            this._syncGdmThemeMode();
            this._enableGdmBackgroundBlur();
        } else {
            this._setupWorkspaceSwitcher();
            if (this._styleMode() === 'on')
                this._setupDockBlur();
            this._tintManager = new WindowTintManager(this);
            this._tintManager.enable();
            global.lucent_tint_provider = this._tintManager;
            this._tintManager.refreshAll();
        }

        if (!this._panel || !this._grid)
            return;

        this._connect(this._grid, 'child-added');
        this._connect(this._grid, 'child-removed');
        if (this._panel._indicators) {
            this._connect(this._panel._indicators, 'child-added');
            this._connect(this._panel._indicators, 'child-removed');
        }

        this._schedule(0);
        // Give delayed extension items (e.g. Night Light slider at 1.5s) time to appear.
        for (const ms of [700, 1800, 3500]) {
            this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
                this._reorder();
                return GLib.SOURCE_REMOVE;
            }));
        }
    }

    disable() {
        if (global.lucent_tint_provider === this._tintManager) {
            delete global.lucent_tint_provider;
            global.blur_my_shell?._applications_blur?.refresh_all_window_tints?.();
        }
        this._tintManager?.destroy();
        this._tintManager = null;
        this._disableGdmBackgroundBlur();
        if (this._activities) {
            if (this._origActivitiesClickGesture &&
                this._activities._clickGesture !== this._origActivitiesClickGesture) {
                this._activities.remove_action(this._activities._clickGesture);
                this._activities._clickGesture = this._origActivitiesClickGesture;
                this._activities.add_action(this._origActivitiesClickGesture);
            }
            this._origActivitiesClickGesture = null;
            if (this._origActivitiesToggleAction)
                this._activities._toggleAction = this._origActivitiesToggleAction;
            this._activities = null;
            this._origActivitiesToggleAction = null;
        }
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        this._timers.forEach(id => GLib.source_remove(id));
        this._timers = [];
        this._connections.forEach(([object, id]) => {
            try {
                object.disconnect(id);
            } catch (_e) {
                // actor already destroyed
            }
        });
        this._connections = [];
        this._disableDockBlur();
        this._grid = null;
        this._panel = null;
    }

    _gdmThemeMode() {
        try {
            const marker = Gio.File.new_for_path('/etc/gnome-style/gdm-theme-mode');
            const [ok, contents] = marker.load_contents(null);
            if (ok) {
                const mode = new TextDecoder().decode(contents).trim();
                if (mode === 'dark' || mode === 'light')
                    return mode;
            }
        } catch (_e) {
            // Marker is optional.
        }
        try {
            const conf = Gio.File.new_for_path('/etc/dconf/db/gdm.d/40-gnome-style-theme');
            const [ok, contents] = conf.load_contents(null);
            if (ok) {
                const text = new TextDecoder().decode(contents);
                if (/color-scheme='prefer-dark'/.test(text))
                    return 'dark';
                if (/color-scheme='prefer-light'/.test(text))
                    return 'light';
            }
        } catch (_e) {
            // Fall back to the system dconf database.
        }
        return null;
    }

    _syncGdmThemeMode() {
        const mode = this._gdmThemeMode();
        if (!mode)
            return;
        try {
            const settings = new Gio.Settings({ schema_id: 'org.gnome.desktop.interface' });
            const scheme = mode === 'dark' ? 'prefer-dark' : 'prefer-light';
            if (settings.get_string('color-scheme') !== scheme)
                settings.set_string('color-scheme', scheme);
            const iconTheme = mode === 'dark' ? 'Colloid-Dark' : 'Colloid-Light';
            if (settings.get_string('icon-theme') !== iconTheme)
                settings.set_string('icon-theme', iconTheme);
        } catch (_e) {
            // Keep the system dconf values if user dconf is read-only.
        }
    }

    _enableGdmBackgroundBlur() {
        const dialogGroup = Main.screenShield?._lockDialogGroup ?? null;
        if (!dialogGroup)
            return;
        this._gdmDialogGroup = dialogGroup;
        dialogGroup.add_style_class_name('lucent-gdm');
        const uiGroup = Main.layoutManager?.uiGroup ?? null;
        if (uiGroup) {
            this._gdmUiGroup = uiGroup;
            uiGroup.add_style_class_name('lucent-gdm');
            // The panel and popup menus are created before extensions start,
            // so force a stylesheet reload now that the ancestor class exists.
            this._reloadExtensionStylesheets();
        }
        this._createGdmBackgrounds();

        const layoutManager = Main.layoutManager;
        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._gdmConnections.push(
            [layoutManager, layoutManager.connect('monitors-changed',
                () => this._createGdmBackgrounds())],
            [themeContext, themeContext.connect('notify::scale-factor', () => {
                const scale = themeContext.scale_factor;
                for (const {widget} of this._gdmBackgrounds) {
                    const effect = widget.get_effect('lucent-gdm-blur');
                    if (effect)
                        effect.set({radius: 90 * scale, brightness: 0.65});
                }
            })],
        );
        console.log('lucent: GDM lock-screen background blur enabled');
    }

    _createGdmBackgrounds() {
        if (!this._gdmDialogGroup)
            return;
        this._destroyGdmBackgrounds();
        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        const monitors = Main.layoutManager.monitors;
        for (let i = 0; i < monitors.length; i++) {
            const monitor = monitors[i];
            const widget = new St.Widget({
                style_class: 'screen-shield-background lucent-gdm-background',
                x: monitor.x,
                y: monitor.y,
                width: monitor.width,
                height: monitor.height,
                reactive: false,
                can_focus: false,
            });
            const effect = new Shell.BlurEffect({name: 'lucent-gdm-blur'});
            effect.set({brightness: 0.65, radius: 90 * themeContext.scale_factor});
            widget.add_effect_with_name('lucent-gdm-blur', effect);
            const bgManager = new Background.BackgroundManager({
                container: widget,
                monitorIndex: i,
                controlPosition: false,
            });
            this._gdmDialogGroup.insert_child_at_index(widget, 0);
            this._gdmBackgrounds.push({widget, bgManager});
        }
    }

    _destroyGdmBackgrounds() {
        for (const {widget, bgManager} of this._gdmBackgrounds) {
            bgManager.destroy();
            widget.destroy();
        }
        this._gdmBackgrounds = [];
    }

    _disableGdmBackgroundBlur() {
        for (const [object, id] of this._gdmConnections) {
            try {
                object.disconnect(id);
            } catch (_e) {
                // object already destroyed
            }
        }
        this._gdmConnections = [];
        this._destroyGdmBackgrounds();
        if (this._gdmDialogGroup) {
            this._gdmDialogGroup.remove_style_class_name('lucent-gdm');
            this._gdmDialogGroup = null;
        }
        if (this._gdmUiGroup) {
            this._gdmUiGroup.remove_style_class_name('lucent-gdm');
            this._gdmUiGroup = null;
        }
    }

    _reloadExtensionStylesheets() {
        const theme = St.ThemeContext.get_for_stage(global.stage).get_theme();
        if (!theme)
            return;
        for (const sheet of theme.get_custom_stylesheets()) {
            const path = sheet.get_path();
            if (!path || !path.includes('lucent@ivfrost'))
                continue;
            try {
                theme.unload_stylesheet(sheet);
                theme.load_stylesheet(sheet);
            } catch (e) {
                logError(e, 'lucent: failed to reload GDM stylesheet');
            }
        }
    }

    _setupWorkspaceSwitcher() {
        // Keep GNOME's stock click handling so clicking the workspace
        // switcher opens the overview.
    }

    _styleMode() {
        const stateDir = GLib.getenv('XDG_STATE_HOME') ??
            GLib.build_filenamev([GLib.get_home_dir(), '.local', 'state']);
        const path = GLib.build_filenamev([stateDir, 'lucent', 'mode']);
        try {
            const [ok, contents] = GLib.file_get_contents(path);
            if (!ok)
                return '';
            return new TextDecoder().decode(contents).trim();
        } catch (_e) {
            return '';
        }
    }

    _setupDockBlur() {
        this._applyDockBlur();
        const queue = () => {
            if (this._dockBlurScanId)
                return;
            this._dockBlurScanId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
                this._dockBlurScanId = 0;
                this._applyDockBlur();
                return GLib.SOURCE_REMOVE;
            });
        };
        this._connections.push(
            [Main.uiGroup, Main.uiGroup.connect('child-added', queue)],
            [Main.uiGroup, Main.uiGroup.connect('child-removed', queue)],
            [Main.extensionManager,
                Main.extensionManager.connect('extension-state-changed', queue)],
        );
        const themeContext = St.ThemeContext.get_for_stage(global.stage);
        this._connections.push(
            [themeContext, themeContext.connect('notify::scale-factor', queue)]
        );
    }

    _findDockBackgrounds() {
        const backgrounds = [];
        for (const actor of Main.uiGroup.get_children()) {
            if (actor.get_name?.() !== 'dashtodockContainer')
                continue;
            const dash = actor.dash ?? actor._box?.get_children?.()
                .find(child => child?.get_name?.() === 'dash');
            const background = dash?._background ?? null;
            if (background)
                backgrounds.push(background);
        }
        return backgrounds;
    }

    _applyDockBlur() {
        const backgrounds = new Set(this._findDockBackgrounds());
        for (const [actor, effect] of [...this._dockBlurTargets]) {
            if (backgrounds.has(actor) && actor.get_stage())
                continue;
            try {
                actor.remove_effect_by_name('lucent-dock-blur');
            } catch (_e) {
                try {
                    actor.remove_effect(effect);
                } catch (_e2) {
                    // actor already destroyed
                }
            }
            this._dockBlurTargets.delete(actor);
        }

        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor || 1;
        for (const actor of backgrounds) {
            let effect = this._dockBlurTargets.get(actor);
            if (!effect) {
                effect = new Shell.BlurEffect({name: 'lucent-dock-blur'});
                effect.set_mode(Shell.BlurMode.BACKGROUND);
                actor.add_effect_with_name('lucent-dock-blur', effect);
                this._dockBlurTargets.set(actor, effect);
            }
            effect.set_brightness(0.85);
            if (typeof effect.set_radius === 'function')
                effect.set_radius(64 * scale);
            else if (typeof effect.set_sigma === 'function')
                effect.set_sigma(32 * scale);
        }
    }

    _disableDockBlur() {
        if (this._dockBlurScanId) {
            GLib.source_remove(this._dockBlurScanId);
            this._dockBlurScanId = 0;
        }
        for (const [actor, effect] of [...this._dockBlurTargets]) {
            try {
                actor.remove_effect_by_name('lucent-dock-blur');
            } catch (_e) {
                try {
                    actor.remove_effect(effect);
                } catch (_e2) {
                    // actor already destroyed
                }
            }
        }
        this._dockBlurTargets.clear();
    }

    _connect(object, signal) {
        const id = object.connect(signal, () => {
            if (!this._reordering)
                this._schedule();
        });
        this._connections.push([object, id]);
    }

    _schedule(delay = 80) {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delay, () => {
            this._timeoutId = 0;
            this._reorder();
            return GLib.SOURCE_REMOVE;
        });
    }

    _backgroundItems() {
        const items = this._panel?._backgroundApps?.quickSettingsItems;
        return new Set(Array.isArray(items) ? items : []);
    }

    _isNightLightSlider(item) {
        const ctor = item?.constructor?.name ?? '';
        return /temperature/i.test(ctor) ||
            /night.?light|temperature/i.test(itemKey(item));
    }

    _builtinRanks(children) {
        const ranks = new Map();
        INDICATOR_ORDER.forEach((property, group) => {
            const items = this._panel?.[property]?.quickSettingsItems;
            if (!Array.isArray(items))
                return;
            items.forEach((item, index) => ranks.set(item, group * 1000 + index));
        });
        // The Night Light Slider extension adds its own QuickSlider after
        // brightness; keep it there instead of treating it as a generic extra.
        const brightGroup = INDICATOR_ORDER.indexOf('_brightness');
        const nightLightRank = brightGroup * 1000 + 900;
        for (const child of children) {
            if (!ranks.has(child) && this._isNightLightSlider(child))
                ranks.set(child, nightLightRank);
        }
        return ranks;
    }

    _reorder() {
        if (!this._grid || this._reordering)
            return;

        const children = [...this._grid.get_children()];
        if (children.length < 2)
            return;

        const ranks = this._builtinRanks(children);
        const backgroundItems = this._backgroundItems();
        const builtins = children
            .filter(child => ranks.has(child))
            .sort((a, b) => ranks.get(a) - ranks.get(b));
        const extras = children
            .filter(child => !ranks.has(child) && !backgroundItems.has(child))
            .sort((a, b) => itemKey(a).localeCompare(itemKey(b)));
        const backgroundApps = children.filter(child => backgroundItems.has(child));

        const desired = [...builtins, ...extras, ...backgroundApps];
        if (desired.every((child, index) => children[index] === child))
            return;

        this._reordering = true;
        try {
            desired.forEach((child, index) => {
                if (this._grid.get_child_at_index(index) !== child)
                    this._grid.set_child_at_index(child, index);
            });
        } finally {
            this._reordering = false;
        }
    }
}
