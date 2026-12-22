# Lucent

Lucent is a translucent glass theme for GNOME 51. It styles GNOME Shell surfaces,
libadwaita headerbars and sidebars, GNOME Settings, Nautilus, Planify, Ghostty, and Zen
Browser. It uses dynamic backdrop blur for floating windows, static wallpaper blur for
maximized and fullscreen windows, and glass tint that follows the active window color.

Lucent installs into the current user's home directory and does not need root access.

## Screenshots

![Lucent dark theme](docs/lucent-dark.png)

![Lucent light theme](docs/lucent-light.png)

## Requirements

- GNOME Shell 51 on Wayland
- [Blur my Shell](https://github.com/aunetx/blur-my-shell) 80 in
  `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- `python3`, `patch`, `dconf`, and `gsettings`
- `git` when Colloid-Dark and Colloid-Light are not installed
- Optional: Dash to Dock, Ghostty, Zen Browser, and Flatpak apps with libadwaita sidebars
  such as Planify

## Suggested base

Lucent was built around the [Colloid icon theme](https://github.com/vinceliuice/Colloid-icon-theme).
The install command adds Colloid-Dark and Colloid-Light when they are missing, then applies
the Colloid Mix overlay. Use `--no-icons` to skip Colloid installation and the icon overlay.

## Install

```sh
git clone https://github.com/ivfrost/lucent
cd lucent
./lucent install
```

Log out and back in after the install. GNOME Shell loads the Lucent extension at login.
Restart open Flatpak apps to load the new GTK CSS.

The installer links the `lucent` command into `~/.local/bin`. After the install, run
`lucent --status` or `lucent install --no-apps` from any directory. Use `--bin-dir DIR`
with `install` to install the command in another directory. Use `--no-path` to skip the
command link.

The install command runs these steps:

- installs the `lucent@ivfrost` GNOME Shell extension and enables it for the next session
- backs up Blur my Shell and loads the Lucent Blur my Shell settings
- appends the Lucent shell styling to the Blur my Shell stylesheets
- uses static wallpaper blur for maximized or fullscreen windows and samples window or
  Zen workspace colors for the blur tint
- backs up installed extensions and applies the bundled patches with safe backup copies
- styles Tiling Shell without changing user layouts
- writes GTK glass CSS for GNOME Settings, Nautilus, Planify, and installed Flatpak apps
  that use libadwaita sidebars
- installs Colloid-Dark and Colloid-Light when missing and applies the bundled Colloid Mix
  overlay
- adds Lucent styling to Ghostty and Zen Browser when they are installed
- sets translucent Dash to Dock settings when Dash to Dock is installed

Each option has one clear purpose:

| Option | Effect |
|---|---|
| `./lucent install` | Install or update the full Lucent theme |
| `./lucent install --no-icons` | Skip Colloid installation and the icon overlay |
| `./lucent install --no-apps` | Install everything except Ghostty and Zen styling |
| `./lucent --status` | Check dependencies and show the installed parts |
| `./lucent --uninstall` | Remove Lucent files, managed blocks, and the installed command |
| `./lucent install --bin-dir DIR` | Install the `lucent` command in `DIR` instead of `~/.local/bin` |
| `./lucent install --no-path` | Do not install the `lucent` command into PATH |
| `./lucent --help` | Show the option summary and the full description |

### What is touched

- `~/.local/share/gnome-shell/extensions/lucent@ivfrost`
- `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- patched extensions from `shell/patches/` when they are installed
- `~/.config/gtk-4.0/gtk.css` (managed `lucent:nautilus` block)
- `~/.config/lucent-settings/gtk-4.0/gtk.css`, `~/.local/bin/gnome-control-center`, and
  the `~/.local/bin/lucent` command link
- `~/.var/app/*/config/gtk-4.0/gtk.css` (managed `lucent:adwaita` blocks)
- `~/.config/ghostty/{config,lucent.conf,lucent.css}` (managed `lucent:ghostty` block)
- Zen profile `chrome/userChrome.css` and `user.js` (managed `lucent:zen` blocks)
- Colloid-Dark and Colloid-Light icon files from `icons/` and the Colloid icon theme when
  missing

Backups of Blur my Shell, patched extensions, changed Tiling Shell settings, the original
Ghostty config, and the original Colloid icon files are in `~/.local/state/lucent/backup`.

### Uninstall

```sh
./lucent --uninstall
```

Uninstall removes the extension and all managed CSS and config blocks. It restores backed
up extensions, changed Tiling Shell and Blur my Shell settings, and the original Colloid
icon files. It also removes icon files that the overlay added.

## Layout

```text
extension/   GNOME Shell extension, stylesheets, dock blur, Quick Settings ordering
gtk/         libadwaita, GNOME Settings, and Nautilus CSS
shell/       extension patches, Blur my Shell settings, and Tiling Shell files
icons/       bundled Colloid Mix dark and light icon overlay
apps/zen/    generic Zen Browser userChrome.css
scripts/     GNOME Settings launcher wrapper
lucent       installer, status checker, and uninstaller
```

## Credits and license

See [CREDITS.md](CREDITS.md). Code and original SVG additions are GPL-3.0-or-later.
Imported icons and the Blur my Shell patch remain under their upstream licenses.
