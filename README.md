# Sound Output Organizer
Gnome Shell Extension that lets you rename or hide sound output devices in the Quick Settings > Sound Output menu

<img width="1334" height="727" alt="screen-before-after" src="https://github.com/user-attachments/assets/0b7c30a3-8ec6-4720-8c41-fe648df43e57" />

## Preferences
Device detection supports traditional PulseAudio profiles, PipeWire UCM outputs, and Bluetooth headphone and handsfree outputs. Unavailable ports and input-only ports are excluded.

<img width="686" height="594" alt="screen-prefs" src="https://github.com/user-attachments/assets/d5977b10-ce33-4fa7-a043-1f0789bebe37" />

## Device detection troubleshooting
Preferences require `pw-cli` or `pactl` to list sound output devices. Install PipeWire and its utilities (`pipewire-utils` on Fedora, `pipewire-tools` on openSUSE, or `pipewire-bin` on Debian/Ubuntu), or install PulseAudio and `pulseaudio-utils` (or `libpulse` if unavailable). Make sure the corresponding audio daemon is running, then restart your GNOME session and reopen preferences.

## Online install
- Online install: this extension is available on [GNOME Extensions Website](https://extensions.gnome.org/extension/10341/sound-output-organizer/).

## Local install
1. Create new folder:
   - $HOME/.local/share/gnome-shell/extensions/sound-output-organizer@sound-output-organizer
2. Put the contents of this repository inside it
3. Logout and Login again
4. Open up your extensions app and enable `Sound Output Organizer` extension
5. Go to settings of the extension to rename/hide any of your audio devices

## Uninstall
To bring back original sound device names you can do any of these:
- Delete the custom names from extension settings (automatically brings back the original names)
- Disable the extension (removes all customizations)
- Uninstall the extension (removes all customizations)
