# Lucent

Lucent is a translucent glass theme for GNOME 51. It styles GNOME Shell surfaces,
libadwaita headerbars and sidebars, GNOME Settings, Nautilus, Ghostty, and Zen Browser.
It uses dynamic backdrop blur and calibrated sidebar glass that matches the top bar.

Lucent installs into the current user's home directory and does not need root access.

## Requirements

- GNOME Shell 51 on Wayland
- [Blur my Shell](https://github.com/aunetx/blur-my-shell) 80 in
  `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- `python3`, `patch`, `dconf`, and `gsettings`
- Optional: Colloid-Dark and Colloid-Light icon themes in `~/.local/share/icons`
- Optional: Dash to Dock, Ghostty, Zen Browser, and Flatpak apps

## Suggested base

Lucent was built around the Colloid icon theme. For the intended look, install
[Colloid-Dark and Colloid-Light](https://github.com/vinceliuice/Colloid-icon-theme).
This is only a suggestion. Lucent runs without Colloid and uses no icon overlay when
those themes are not installed.

## Install

```sh
git clone https://github.com/ivfrost/lucent
cd lucent
./lucent install
```

Running `lucent` without arguments shows the help text.

Log out and back in after the install. GNOME Shell loads the Lucent extension at login.
Restart open Flatpak apps to load the new GTK CSS.

The installer links the `lucent` command into `~/.local/bin`. After the install, run
`lucent --status` or `lucent install --no-apps` from any directory. Use `--bin-dir DIR`
with `install` to install the command in another directory. Use `--no-path` to skip the
command link.

The install command runs these steps:

- installs the `lucent@ivfrost` GNOME Shell extension and enables it for the next session
- backs up Blur my Shell, patches it for dynamic app blur and safe Alt+Tab previews, and
  loads the Lucent Blur my Shell settings
- appends the Lucent shell styling to the Blur my Shell stylesheets
- writes GTK glass CSS for GNOME Settings, Nautilus, and installed libadwaita Flatpak apps
- copies the bundled Colloid Mix icon overlay into Colloid-Dark and Colloid-Light when
  those themes are installed
- adds Lucent styling to Ghostty and Zen Browser when they are installed
- sets translucent Dash to Dock settings when Dash to Dock is installed

Each option has one clear purpose:

| Option | Effect |
|---|---|
| `./lucent install` | Install or update the full Lucent theme |
| `./lucent install --no-icons` | Install everything except the icon overlay |
| `./lucent install --no-apps` | Install everything except Ghostty and Zen styling |
| `./lucent --status` | Check dependencies and show the installed parts |
| `./lucent --uninstall` | Remove Lucent files, managed blocks, and the installed command |
| `./lucent install --bin-dir DIR` | Install the `lucent` command in `DIR` instead of `~/.local/bin` |
| `./lucent install --no-path` | Do not install the `lucent` command into PATH |
| `./lucent --help` | Show the option summary and the full description |

### What is touched

- `~/.local/share/gnome-shell/extensions/lucent@ivfrost`
- `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- `~/.config/gtk-4.0/gtk.css` (managed `lucent:nautilus` block)
- `~/.config/lucent-settings/gtk-4.0/gtk.css`, `~/.local/bin/gnome-control-center`, and
  the `~/.local/bin/lucent` command link
- `~/.var/app/*/config/gtk-4.0/gtk.css` (managed `lucent:adwaita` blocks)
- `~/.config/ghostty/{config,lucent.conf,lucent.css}` (managed `lucent:ghostty` block)
- Zen profile `chrome/userChrome.css` and `user.js` (managed `lucent:zen` blocks)
- Colloid-Dark and Colloid-Light icon files from `icons/`

Backups of Blur my Shell, the original Ghostty config, and the original Colloid icon files
are in `~/.local/state/lucent/backup`.

### Uninstall

```sh
./lucent --uninstall
```

Uninstall removes the extension and all managed CSS and config blocks. It restores the
Blur my Shell files, the Blur my Shell dconf settings, and the original Colloid icon files.
It also removes icon files that the overlay added.

## Layout

```text
extension/   GNOME Shell extension, stylesheets, dock blur, Quick Settings ordering
gtk/         libadwaita, GNOME Settings, and Nautilus CSS
shell/       Blur my Shell 80 patch and Lucent Blur my Shell settings
icons/       bundled Colloid Mix dark and light icon overlay
apps/zen/    generic Zen Browser userChrome.css
scripts/     GNOME Settings launcher wrapper
lucent       installer, status checker, and uninstaller
```

## Credits and license

See [CREDITS.md](CREDITS.md). Code and original SVG additions are GPL-3.0-or-later.
Imported icons and the Blur my Shell patch remain under their upstream licenses.
