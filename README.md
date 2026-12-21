# Lucent

A translucent glass theme for GNOME 51. Lucent styles GNOME Shell surfaces, libadwaita
headerbars and sidebars, GNOME Settings, Nautilus, Ghostty, and Zen Browser with dynamic
backdrop blur and calibrated sidebar glass that matches the top bar.

Lucent installs into the current user's home directory. It needs no root access.

## Requirements

- GNOME Shell 51 on Wayland
- [Blur my Shell](https://github.com/aunetx/blur-my-shell) 80 installed in
  `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- `python3`, `patch`, `dconf`, and `gsettings`
- Optional: Colloid-Dark and Colloid-Light icon themes in `~/.local/share/icons`
- Optional: Dash to Dock, Ghostty, Zen Browser, and Flatpak apps

## Install

```sh
git clone https://github.com/ivfrost/lucent
cd lucent
./install.sh
```

Log out and back in once after installing so GNOME Shell loads the Lucent extension.
Restart open Flatpak apps to load the new GTK CSS.

The default install does all of the following:

- installs the `lucent@ivfrost` GNOME Shell extension and enables it for the next session
- backs up Blur my Shell, patches it for dynamic app blur and safe Alt+Tab previews, and
  loads Lucent's Blur my Shell settings
- appends Lucent's shell styling to Blur my Shell's stylesheets
- writes GTK glass CSS for GNOME Settings, Nautilus, and installed libadwaita Flatpak apps
- copies the bundled Colloid Mix icon overlay into Colloid-Dark and Colloid-Light when
  those themes are installed
- adds Lucent styling to Ghostty and Zen Browser when they are installed
- sets translucent Dash to Dock settings when Dash to Dock is installed

Install options are clear about what they change:

| Option | Effect |
|---|---|
| `./install.sh` | Install or update the full Lucent theme |
| `./install.sh --no-icons` | Install everything except the icon overlay |
| `./install.sh --no-apps` | Install everything except Ghostty and Zen styling |
| `./install.sh --status` | Check dependencies and show what is installed |
| `./install.sh --uninstall` | Remove the Lucent extension, managed CSS blocks, and managed app configs |
| `./install.sh --help` | Show the same option summary with the full description |

### What is touched

- `~/.local/share/gnome-shell/extensions/lucent@ivfrost`
- `~/.local/share/gnome-shell/extensions/blur-my-shell@aunetx`
- `~/.config/gtk-4.0/gtk.css` (managed `lucent:nautilus` block)
- `~/.config/lucent-settings/gtk-4.0/gtk.css` and `~/.local/bin/gnome-control-center`
- `~/.var/app/*/config/gtk-4.0/gtk.css` (managed `lucent:adwaita` blocks)
- `~/.config/ghostty/{config,lucent.conf,lucent.css}` (managed `lucent:ghostty` block)
- Zen profile `chrome/userChrome.css` and `user.js` (managed `lucent:zen` blocks)
- Colloid-Dark and Colloid-Light icon files from `icons/`

Backups of Blur my Shell and the original Ghostty config are stored under
`~/.local/state/lucent/backup`.

### Uninstall

```sh
./install.sh --uninstall
```

Uninstall removes the extension and all managed CSS and config blocks, restores the
Blur my Shell backup, and restores the Blur my Shell dconf backup. Reinstall Colloid to
remove the icon overlay.

## Layout

```text
extension/   GNOME Shell extension, stylesheets, dock blur, Quick Settings ordering
gtk/         libadwaita, GNOME Settings, and Nautilus CSS
shell/       Blur my Shell 80 patch and Lucent Blur my Shell settings
icons/       bundled Colloid Mix dark and light icon overlay
apps/zen/    generic Zen Browser userChrome.css
scripts/     GNOME Settings launcher wrapper
install.sh   installer, status checker, and uninstaller
```

## Credits and license

See [CREDITS.md](CREDITS.md). Code and original SVG additions are GPL-3.0-or-later.
Imported icons and the Blur my Shell patch remain under their upstream licenses.
