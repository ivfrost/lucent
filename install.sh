#!/usr/bin/env bash
# Lucent installer: translucent GNOME 51 glass, calibrated libadwaita sidebars,
# native dock blur, optional Colloid Mix icons, Ghostty and Zen styling.
set -euo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
XDG_DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
XDG_STATE_HOME="${XDG_STATE_HOME:-$HOME/.local/state}"
EXT_DIR="$XDG_DATA_HOME/gnome-shell/extensions/lucent@ivfrost"
BMS_DIR="$XDG_DATA_HOME/gnome-shell/extensions/blur-my-shell@aunetx"
STATE_DIR="$XDG_STATE_HOME/lucent"
BACKUP_DIR="$STATE_DIR/backup"

NO_ICONS=0
NO_APPS=0
COMMAND="install"

say()  { printf 'lucent: %s\n' "$*"; }
warn() { printf 'lucent: warning: %s\n' "$*" >&2; }
die()  { printf 'lucent: error: %s\n' "$*" >&2; exit 1; }

usage() {
    cat <<'EOF'
Lucent: a translucent glass theme for GNOME 51.

Usage:
  ./install.sh                Install or update Lucent with bundled icons and app styling
  ./install.sh --no-icons     Install Lucent, but leave your icon theme unchanged
  ./install.sh --no-apps      Install Lucent, but do not modify Ghostty or Zen configs
  ./install.sh --uninstall    Remove Lucent's extension, CSS blocks, and managed configs
  ./install.sh --status       Check dependencies and show what Lucent has installed
  ./install.sh --help         Show this help

What the default install does:
  * installs the Lucent GNOME Shell extension (glass headerbars, sidebars, native dock blur)
  * patches Blur my Shell 80 for dynamic app blur and safe Alt+Tab previews
  * loads Lucent's Blur my Shell settings and shell stylesheets
  * adds libadwaita glass CSS for GNOME Settings, Nautilus, and Flatpak apps
  * installs the bundled Colloid Mix icon overlay if Colloid-Dark/Colloid-Light exist
  * styles Ghostty and Zen Browser if they are installed

After installing, log out and back in once so GNOME Shell loads the extension.
EOF
}

while (($#)); do
    case "$1" in
        install|apply) COMMAND="install" ;;
        --uninstall|uninstall|--remove|remove) COMMAND="uninstall" ;;
        --status|status) COMMAND="status" ;;
        --no-icons) NO_ICONS=1 ;;
        --no-apps) NO_APPS=1 ;;
        -h|--help) usage; exit 0 ;;
        *) die "unknown option '$1' (use --help)" ;;
    esac
    shift
done

check_deps() {
    local missing=0
    command -v python3 >/dev/null 2>&1 || { warn "python3 is required"; missing=1; }
    if [[ ! -d "$BMS_DIR" ]]; then
        warn "Blur my Shell is not installed at $BMS_DIR"
        warn "Install Blur my Shell (version 80) from Extension Manager, then re-run."
        missing=1
    fi
    if ! command -v gnome-shell >/dev/null 2>&1; then
        warn "gnome-shell not found; this theme targets GNOME Shell 51"
    fi
    return $missing
}

write_gtk_blocks() {
    python3 - "$ROOT" "${1:-on}" <<'PY'
import ast, re, subprocess, sys
from pathlib import Path

root = Path(sys.argv[1])
mode = sys.argv[2]
asset = root / 'gtk/adwaita-sidebar.css'
start, end = "/* lucent:adwaita:start */", "/* lucent:adwaita:end */"
needle = re.compile(rb"AdwToolbarView|AdwHeaderBar|AdwApplicationWindow|AdwNavigationSplitView|AdwOverlaySplitView|sidebar-pane|navigation-sidebar")

def uses_sidebar(files):
    for sub in ("bin", "libexec"):
        d = files / sub
        if not d.is_dir():
            continue
        for p in d.iterdir():
            if p.is_file():
                try:
                    if needle.search(p.read_bytes()[:16 * 1024 * 1024]):
                        return True
                except OSError:
                    pass
    for p in files.rglob("*.gresource"):
        try:
            if needle.search(p.read_bytes()[:32 * 1024 * 1024]):
                return True
        except OSError:
            pass
    return False

def write_block(path, body):
    raw = path.read_text() if path.exists() else ""
    raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S)
    raw = raw.strip("\n")
    if body:
        raw = raw + ("\n\n" if raw else "") + start + "\n" + body.rstrip() + "\n" + end
    if raw.strip():
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(raw.strip("\n") + "\n")
    elif path.exists():
        path.unlink()

gradia_extra = """
/* Gradia's root stack must stay clear so the split-view sidebar and welcome
   headerbar can show the blurred backdrop; content/welcome bodies stay opaque. */
window.background > toastoverlay > toolbarview > stack {
  background-color: transparent;
}
window.background > toolbarview,
window.background > toolbarview > .top-bar,
window.background > toolbarview > .top-bar.raised,
window.background > toolbarview > .top-bar.raised:backdrop,
window.background > toolbarview > .bottom-bar,
window.background > toolbarview > .bottom-bar.raised,
window.background > toolbarview > .bottom-bar.raised:backdrop {
  background-color: var(--window-bg-color);
}
window.background > toolbarview > .top-bar headerbar,
window.background > toolbarview > .top-bar headerbar:backdrop,
window.background > toolbarview > .bottom-bar headerbar,
window.background > toolbarview > .bottom-bar headerbar:backdrop {
  background-color: var(--headerbar-bg-color);
}
window.background > toolbarview > .top-bar headerbar:backdrop,
window.background > toolbarview > .bottom-bar headerbar:backdrop {
  background-color: var(--headerbar-backdrop-color);
}
"""

matched = []
if mode == "on":
    for base in (Path("/var/lib/flatpak/app"), Path.home() / ".local/share/flatpak/app"):
        if not base.is_dir():
            continue
        for appdir in base.iterdir():
            files = appdir / "current/active/files"
            if appdir.is_dir() and files.is_dir():
                if uses_sidebar(files):
                    matched.append(appdir.name)
    body = asset.read_text().rstrip()
    for app in sorted(set(matched)):
        extra = gradia_extra if app == "be.alexandervanhee.gradia" else ""
        write_block(Path.home() / ".var/app" / app / "config/gtk-4.0/gtk.css", body + ("\n\n" + extra if extra else ""))
else:
    for path in (Path.home() / ".var/app").glob("*/config/gtk-4.0/gtk.css"):
        write_block(path, "")

# Keep the Blur my Shell whitelist in sync with installed libadwaita Flatpaks.
if mode == "on" and matched:
    try:
        out = subprocess.check_output(
            ["dconf", "read", "/org/gnome/shell/extensions/blur-my-shell/applications/whitelist"],
            text=True).strip()
        wl = ast.literal_eval(out)
        changed = False
        for app in matched:
            pat = f"*{app.lower()}*"
            if pat not in wl:
                wl.append(pat); changed = True
        if changed:
            subprocess.run(["dconf", "write", "/org/gnome/shell/extensions/blur-my-shell/applications/whitelist", str(wl)], check=False)
    except Exception:
        pass
PY
}

write_shell_css() {
    python3 - "$ROOT" "$BMS_DIR" "${1:-on}" <<'PY'
import re, sys
from pathlib import Path
root, bms, mode = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
start, end = "/* lucent:shell:start */", "/* lucent:shell:end */"
variants = [("stylesheet.css", "stylesheet-dark.css"),
            ("stylesheet-dark.css", "stylesheet-dark.css"),
            ("stylesheet-light.css", "stylesheet-light.css")]
for target_name, asset_name in variants:
    path = bms / target_name
    if not path.exists():
        continue
    raw = path.read_text()
    raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).rstrip() + "\n"
    if mode == "on":
        asset = (root / "extension" / asset_name).read_text().rstrip()
        raw += "\n" + start + "\n" + asset + "\n" + end + "\n"
    path.write_text(raw)
PY
}

install_extension() {
    mkdir -p "$EXT_DIR"
    cp "$ROOT"/extension/{metadata.json,extension.js,stylesheet.css,stylesheet-dark.css,stylesheet-light.css} "$EXT_DIR/"
    mkdir -p "$STATE_DIR"
    printf 'on\n' > "$STATE_DIR/mode"

    if [[ -d "$BMS_DIR" ]]; then
        mkdir -p "$BACKUP_DIR"
        if [[ ! -d "$BACKUP_DIR/blur-my-shell@aunetx" ]]; then
            cp -a "$BMS_DIR" "$BACKUP_DIR/blur-my-shell@aunetx"
        fi
        local patch_file="$ROOT/shell/blur-my-shell.patch"
        if grep -q 'lucent-fullscreen' "$BMS_DIR/components/panel/index.js" 2>/dev/null; then
            say "Blur my Shell patch already applied"
        elif patch --batch -N -p1 --dry-run -s -d "$BMS_DIR" < "$patch_file" >/dev/null 2>&1; then
            patch --batch -N -p1 -s -d "$BMS_DIR" < "$patch_file"
            say "patched Blur my Shell"
        else
            warn "Blur my Shell patch did not apply; expected version 80. Theme installed without the patch."
        fi
        if [[ ! -f "$BACKUP_DIR/blur-my-shell.dconf" ]]; then
            dconf dump /org/gnome/shell/extensions/blur-my-shell/ > "$BACKUP_DIR/blur-my-shell.dconf" 2>/dev/null || true
        fi
        dconf load /org/gnome/shell/extensions/blur-my-shell/ < "$ROOT/shell/blur.dconf"
        write_shell_css on
    fi

    # Add the extension UUID to enabled-extensions for the next GNOME session.
    python3 - "$EXT_DIR" <<'PY'
import ast, subprocess, sys
from pathlib import Path
uuid = "lucent@ivfrost"
out = subprocess.check_output(["gsettings", "get", "org.gnome.shell", "enabled-extensions"], text=True).strip()
apps = ast.literal_eval(out.replace("@as ", ""))
if uuid not in apps:
    apps.append(uuid)
    subprocess.check_call(["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(apps)])
PY
    if command -v gnome-extensions >/dev/null 2>&1; then
        gnome-extensions enable lucent@ivfrost >/dev/null 2>&1 || true
    fi
}

install_gtk() {
    # Nautilus: sidebar glass only, stock content/headerbar untouched.
    python3 - "$ROOT" <<'PY'
import os, re, sys
from pathlib import Path
root = Path(sys.argv[1])
config_home = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config"))
path = config_home / "gtk-4.0/gtk.css"
start, end = "/* lucent:nautilus:start */", "/* lucent:nautilus:end */"
raw = path.read_text() if path.exists() else ""
raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).strip("\n")
body = (root / "gtk/nautilus.css").read_text().rstrip()
raw = (raw + "\n\n" if raw else "") + start + "\n" + body + "\n" + end
path.parent.mkdir(parents=True, exist_ok=True)
path.write_text(raw + "\n")
PY
    # Settings uses a private config home so its headerbar/body rules stay separate.
    mkdir -p "$XDG_CONFIG_HOME/lucent-settings/gtk-4.0"
    cat "$ROOT/gtk/adwaita-sidebar.css" > "$XDG_CONFIG_HOME/lucent-settings/gtk-4.0/gtk.css"
    printf '\n' >> "$XDG_CONFIG_HOME/lucent-settings/gtk-4.0/gtk.css"
    cat "$ROOT/gtk/control-center.css" >> "$XDG_CONFIG_HOME/lucent-settings/gtk-4.0/gtk.css"
    mkdir -p "$HOME/.local/bin"
    install -m 755 "$ROOT/scripts/gnome-control-center" "$HOME/.local/bin/gnome-control-center"
    write_gtk_blocks on
}

install_icons() {
    local icons_dir="$XDG_DATA_HOME/icons"
    if [[ ! -d "$icons_dir/Colloid-Dark" || ! -d "$icons_dir/Colloid-Light" ]]; then
        warn "Colloid-Dark/Colloid-Light not found in $icons_dir; skipping icon overlay"
        return 0
    fi
    for variant in dark light; do
        theme="$icons_dir/Colloid-Dark"
        [[ "$variant" == light ]] && theme="$icons_dir/Colloid-Light"
        while IFS= read -r -d '' src; do
            rel="${src#"$ROOT/icons/$variant/"}"
            target="$theme/$rel"
            [[ -d "$(dirname -- "$target")" ]] || continue
            cp "$src" "$target"
            chmod 644 "$target"
        done < <(find "$ROOT/icons/$variant" -type f -name '*.svg' -print0)
        command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -f -t "$theme" 2>/dev/null || true
    done
    # Refresh icon theme so Shell picks up new symbolic icons immediately.
    if command -v gsettings >/dev/null 2>&1; then
        local scheme theme current
        scheme="$(gsettings get org.gnome.desktop.interface color-scheme 2>/dev/null || true)"
        theme="Colloid-Light"
        [[ "$scheme" == "'prefer-dark'" ]] && theme="Colloid-Dark"
        current="$(gsettings get org.gnome.desktop.interface icon-theme 2>/dev/null || true)"
        if [[ "$current" == "'$theme'" ]]; then
            gsettings set org.gnome.desktop.interface icon-theme 'Adwaita'
            sleep 0.2
        fi
        gsettings set org.gnome.desktop.interface icon-theme "$theme"
    fi
    say "installed Colloid Mix icon overlay"
}

install_apps() {
    # Ghostty
    if command -v ghostty >/dev/null 2>&1 || [[ -d "$XDG_CONFIG_HOME/ghostty" ]]; then
        mkdir -p "$XDG_CONFIG_HOME/ghostty"
        local gcss="$XDG_CONFIG_HOME/ghostty/lucent.css"
        cat > "$gcss" <<'CSS'
/* Lucent: unified Ghostty terminal glass and headerbar. */
window.window,
window.window.csd,
window.window.solid-csd {
    background-color: transparent;
    background-image: none;
    --window-bg-color: transparent;
    --headerbar-bg-color: rgba(40, 40, 44, 0.72);
    --headerbar-backdrop-color: rgba(40, 40, 44, 0.72);
}
window.window windowhandle,
window.window.csd windowhandle,
window.window.solid-csd windowhandle,
window.window windowhandle:backdrop,
window.window.csd windowhandle:backdrop,
window.window.solid-csd windowhandle:backdrop {
    background-color: transparent;
    background-image: none;
}
CSS
        cat > "$XDG_CONFIG_HOME/ghostty/lucent.conf" <<EOF
# Lucent: unified terminal glass matching the headerbar.
background = #222226
background-opacity = 0.94
background-blur = true
gtk-custom-css = $gcss
EOF
        local gconf="$XDG_CONFIG_HOME/ghostty/config"
        mkdir -p "$BACKUP_DIR"
        [[ -f "$gconf" && ! -f "$BACKUP_DIR/ghostty-config" ]] && cp "$gconf" "$BACKUP_DIR/ghostty-config"
        python3 - "$gconf" <<'PY'
import re, sys
from pathlib import Path
p = Path(sys.argv[1])
raw = p.read_text() if p.exists() else ""
start, end = "# lucent:ghostty:start", "# lucent:ghostty:end"
raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).rstrip()
block = f"{start}\nwindow-theme = dark\nconfig-file = ?lucent.conf\n{end}"
p.write_text((raw + "\n" if raw else "") + block + "\n")
PY
        for pid in $(pgrep -x ghostty 2>/dev/null || true); do
            kill -USR2 "$pid" 2>/dev/null || true
        done
        say "configured Ghostty"
    fi

    # Zen Browser profiles
    local found_zen=0
    for root in "$HOME/.var/app/app.zen_browser.zen/.zen" "$HOME/.zen" "$XDG_CONFIG_HOME/zen" "$HOME/snap/zen/current/.zen"; do
        [[ -d "$root" ]] || continue
        while IFS= read -r profile; do
            found_zen=1
            mkdir -p "$profile/chrome"
            python3 - "$profile/chrome/userChrome.css" "$ROOT/apps/zen/userChrome.css" <<'PY'
import re, sys
from pathlib import Path
dst, src = Path(sys.argv[1]), Path(sys.argv[2])
raw = dst.read_text() if dst.exists() else ""
start, end = "/* lucent:zen:start */", "/* lucent:zen:end */"
raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).rstrip()
block = f"{start}\n{src.read_text().rstrip()}\n{end}"
dst.write_text((raw + "\n\n" if raw else "") + block + "\n")
PY
            python3 - "$profile" <<'PY'
import re, sys
from pathlib import Path
profile = Path(sys.argv[1])
def set_pref(text, pref, val):
    line = f'user_pref("{pref}", {val});'
    pat = r'user_pref\("' + re.escape(pref) + r'",\s*(?:true|false)\);'
    if re.search(pat, text):
        return re.sub(pat, line, text)
    return text.rstrip("\n") + "\n" + line + "\n"
prefs = profile / "prefs.js"
if prefs.exists():
    t = prefs.read_text()
    for pref in ("browser.tabs.allow_transparent_browser", "zen.widget.linux.transparency", "toolkit.legacyUserProfileCustomizations.stylesheets"):
        t = set_pref(t, pref, "true")
    t = set_pref(t, "zen.view.compact.enable-at-startup", "false")
    prefs.write_text(t)
ujs = profile / "user.js"
raw = ujs.read_text() if ujs.exists() else ""
start, end = "// lucent:zen-prefs:start", "// lucent:zen-prefs:end"
raw = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).rstrip()
block = (f'{start}\n'
         'user_pref("browser.tabs.allow_transparent_browser", true);\n'
         'user_pref("zen.widget.linux.transparency", true);\n'
         'user_pref("toolkit.legacyUserProfileCustomizations.stylesheets", true);\n'
         'user_pref("zen.view.compact.enable-at-startup", false);\n'
         f'{end}')
ujs.write_text((raw + "\n" if raw else "") + block + "\n")
PY
        done < <(find "$root" -maxdepth 1 -mindepth 1 -type d 2>/dev/null)
    done
    (( found_zen )) && say "configured Zen Browser profiles"
}

install_dock() {
    if [[ -d "$XDG_DATA_HOME/gnome-shell/extensions/dash-to-dock@micxgx.gmail.com" ]]; then
        dconf write /org/gnome/shell/extensions/dash-to-dock/transparency-mode "'fixed'" 2>/dev/null || true
        dconf write /org/gnome/shell/extensions/dash-to-dock/custom-background-color true 2>/dev/null || true
        dconf write /org/gnome/shell/extensions/dash-to-dock/background-color "'#18181b'" 2>/dev/null || true
        dconf write /org/gnome/shell/extensions/dash-to-dock/background-opacity 0.3 2>/dev/null || true
    fi
}

cleanup_managed() {
    python3 - "$ROOT" "$HOME" "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" <<'PY'
import re, sys
from pathlib import Path
root, home, xdg_data, xdg_config = map(Path, sys.argv[1:5])
def remove_block(path, start, end):
    if not path.exists():
        return
    raw = path.read_text()
    new = re.sub(r"\n?%s.*?%s\n?" % (re.escape(start), re.escape(end)), "", raw, flags=re.S).strip("\n")
    if new:
        path.write_text(new + "\n")
    else:
        path.unlink()
# Nautilus
remove_block(xdg_config / "gtk-4.0/gtk.css", "/* lucent:nautilus:start */", "/* lucent:nautilus:end */")
# Flatpak app blocks
for path in (home / ".var/app").glob("*/config/gtk-4.0/gtk.css"):
    remove_block(path, "/* lucent:adwaita:start */", "/* lucent:adwaita:end */")
# BMS stylesheets
bms = xdg_data / "gnome-shell/extensions/blur-my-shell@aunetx"
for name in ("stylesheet.css", "stylesheet-dark.css", "stylesheet-light.css"):
    remove_block(bms / name, "/* lucent:shell:start */", "/* lucent:shell:end */")
# Ghostty
gconf = xdg_config / "ghostty/config"
remove_block(gconf, "# lucent:ghostty:start", "# lucent:ghostty:end")
for p in (xdg_config / "ghostty/lucent.conf", xdg_config / "ghostty/lucent.css"):
    if p.exists():
        p.unlink()
# Zen
for rootp in (home / ".var/app/app.zen_browser.zen/.zen", home / ".zen", xdg_config / "zen", home / "snap/zen/current/.zen"):
    if not rootp.is_dir():
        continue
    for prof in rootp.iterdir():
        if not prof.is_dir():
            continue
        remove_block(prof / "chrome/userChrome.css", "/* lucent:zen:start */", "/* lucent:zen:end */")
        remove_block(prof / "user.js", "// lucent:zen-prefs:start", "// lucent:zen-prefs:end")
# Settings CSS + wrapper
import shutil
cfg = xdg_config / "lucent-settings"
if cfg.exists():
    shutil.rmtree(cfg)
wrap = home / ".local/bin/gnome-control-center"
if wrap.exists() and "lucent-settings" in wrap.read_text(errors="ignore"):
    wrap.unlink()
PY
}

uninstall_theme() {
    say "removing Lucent"
    if command -v gsettings >/dev/null 2>&1; then
        python3 - <<'PY'
import ast, subprocess
try:
    out = subprocess.check_output(["gsettings", "get", "org.gnome.shell", "enabled-extensions"], text=True).strip()
    apps = [a for a in ast.literal_eval(out.replace("@as ", "")) if a != "lucent@ivfrost"]
    subprocess.run(["gsettings", "set", "org.gnome.shell", "enabled-extensions", str(apps)], check=False)
except Exception:
    pass
PY
    fi
    command -v gnome-extensions >/dev/null 2>&1 && gnome-extensions disable lucent@ivfrost >/dev/null 2>&1 || true
    local dconf_backup=""
    if [[ -f "$BACKUP_DIR/blur-my-shell.dconf" ]]; then
        dconf_backup="$(mktemp)"
        cp "$BACKUP_DIR/blur-my-shell.dconf" "$dconf_backup"
    fi
    cleanup_managed
    python3 - "$EXT_DIR" "$STATE_DIR" "$BMS_DIR" "$BACKUP_DIR" <<'PY'
import shutil, sys
from pathlib import Path
ext, state, bms, backup = map(Path, sys.argv[1:5])
if ext.exists(): shutil.rmtree(ext)
src = backup / "blur-my-shell@aunetx"
if src.is_dir() and bms.is_dir():
    shutil.copytree(src, bms, dirs_exist_ok=True)
if state.exists(): shutil.rmtree(state)
PY
    if [[ -n "$dconf_backup" ]]; then
        dconf load /org/gnome/shell/extensions/blur-my-shell/ < "$dconf_backup" 2>/dev/null || true
        python3 - "$dconf_backup" <<'PY'
import sys
from pathlib import Path
Path(sys.argv[1]).unlink(missing_ok=True)
PY
    fi
    say "removed Lucent. Reinstall Colloid icons if you want to undo the icon overlay."
}

show_status() {
    say "Lucent status"
    [[ -d "$EXT_DIR" ]] && say "  extension: installed" || say "  extension: not installed"
    [[ -d "$BMS_DIR" ]] && say "  Blur my Shell: found at $BMS_DIR" || say "  Blur my Shell: missing"
    if [[ -d "$BMS_DIR" ]]; then
        if grep -q 'lucent-fullscreen' "$BMS_DIR/components/panel/index.js" 2>/dev/null; then
            say "  Blur my Shell patch: applied"
        else
            say "  Blur my Shell patch: not applied"
        fi
    fi
    if [[ -d "$XDG_DATA_HOME/icons/Colloid-Dark" && -d "$XDG_DATA_HOME/icons/Colloid-Light" ]]; then
        say "  Colloid icon themes: found"
    else
        say "  Colloid icon themes: missing"
    fi
    [[ -f "$STATE_DIR/mode" ]] && say "  mode: $(cat "$STATE_DIR/mode")" || say "  mode: not set"
    [[ -f "$XDG_CONFIG_HOME/lucent-settings/gtk-4.0/gtk.css" ]] && say "  Settings CSS: installed" || say "  Settings CSS: missing"
    [[ -f "$XDG_CONFIG_HOME/ghostty/lucent.css" ]] && say "  Ghostty styling: installed" || say "  Ghostty styling: not installed"
    [[ -d "$BACKUP_DIR" ]] && say "  backups: $BACKUP_DIR"
}

case "$COMMAND" in
    install)
        check_deps || die "missing required dependencies (run './install.sh --status' for details)"
        mkdir -p "$BACKUP_DIR" "$STATE_DIR"
        install_extension
        install_gtk
        install_dock
        (( NO_ICONS )) || install_icons
        (( NO_APPS )) || install_apps
        say "installed. Log out and back in once so GNOME Shell loads Lucent."
        ;;
    uninstall) uninstall_theme ;;
    status) show_status ;;
esac
