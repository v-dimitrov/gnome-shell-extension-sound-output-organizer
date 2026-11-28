/*
    This file is part of Sound Output Organizer

    Sound Output Organizer is free software: you can redistribute it and/or modify
    it under the terms of the GNU General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    Sound Output Organizer is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU General Public License for more details.

    You should have received a copy of the GNU General Public License
    along with Sound Output Organizer.  If not, see <http://www.gnu.org/licenses/>.

    SPDX-FileCopyrightText: Valentin Dimitrov <valio86@gmail.com>
    SPDX-License-Identifier: GPL-3.0-or-later
*/

import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';
import Adw from 'gi://Adw';

import { ExtensionPreferences } from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class SoundOutputOrganizerPreferences extends ExtensionPreferences {

    fillPreferencesWindow(window) {
        window.set_default_size(640, 480);
        const settings = this.getSettings();
        const page = new Adw.PreferencesPage({
            title: 'Devices',
            icon_name: 'audio-speakers-symbolic',
        });
        window.add(page);

        const featuresGroup = new Adw.PreferencesGroup({ title: 'Features' });
        page.add(featuresGroup);

        const volLevelsRow = new Adw.SwitchRow({
            title: 'Display volume mixer',
            subtitle: 'Shows application volume levels in Quick Settings when more than one application is playing audio.',
        });
        volLevelsRow.active = settings.get_boolean('show-volume-levels');
        volLevelsRow.connect('notify::active', () => {
            settings.set_boolean('show-volume-levels', volLevelsRow.active);
        });
        featuresGroup.add(volLevelsRow);

        const group = new Adw.PreferencesGroup({
            title: 'Sound Output Devices',
            description: 'Hide or rename audio devices in your Quick Settings menu:',
        });
        page.add(group);

        const hasPWCLI = GLib.find_program_in_path('pw-cli');
        const hasPACTL = GLib.find_program_in_path('pactl');

        if (!hasPWCLI && !hasPACTL) {
            const messageRow = new Adw.PreferencesRow();
            messageRow.child = new Gtk.Label({
                label: '⛔ Missing tools: `pw-cli` (from pipewire) or `pactl` (from pulseaudio)!\n\n' +
                    'Please install the following packages for your preferred audio system:\n\n' +
                    '🔈 For PipeWire:\n' +
                    '\t• Make sure `pipewire` package is installed.\n' +
                    '\t\t• On Fedora additionally install `pipewire-utils`.\n' +
                    '\t\t• On openSUSE additionally install `pipewire-tools`.\n' +
                    '\t\t• On Debian/Ubuntu make sure `pipewire-bin` is installed.\n' +
                    '\t• Finally, make sure the PipeWire daemon is running.\n\n' +
                    '🔈 For PulseAudio:\n' +
                    '\t• Make sure `pulseaudio` package is installed.\n' +
                    '\t• Additionally install `pulseaudio-utils` (or `libpulse` if unavailable).\n' +
                    '\t• Finally, make sure the PulseAudio daemon is running.\n\n' +
                    '✅ Once the necessary packages are installed, restart your gnome session and open these preferences again to be able to manage your sound output devices.',
                xalign: 0,
                wrap: true,
                selectable: true,
                margin_top: 12,
                margin_bottom: 12,
                margin_start: 12,
                margin_end: 12,
            });
            group.add(messageRow);
            return;
        }

        const devices = this._getDevices(hasPWCLI, hasPACTL);
        if (devices.length < 1) {
            group.add(new Adw.ActionRow({
                title: 'No sound output devices found.',
                subtitle: 'Make sure your PipeWire/PulseAudio daemon is running.',
            }));
            return;
        }

        this._buildRows(group, devices, settings);
    }

    _getDevices(hasPWCLI, hasPACTL) {
        if (hasPWCLI) {
            const devices = this._getPipeWireDevices();
            if (devices.length > 0) return devices;
        }
        return hasPACTL ? this._getPulseAudioDevices() : [];
    }

    _getPulseAudioDevices() {
        const devices = [];
        const json = this._run(['pactl', '--format=json', 'list', 'cards']);
        if (!json.trimStart().startsWith('[')) return devices;

        let cards;
        try {
            cards = JSON.parse(json);
        }
        catch (e) {
            console.warn(`Sound Output Organizer: cannot parse pactl output: ${e.message}`);
            return devices;
        }
        // pactl JSON format replaces non-ASCII strings with "(null)" [Example: RØDE]
        if (json.includes('"(null)"')) this._restorePulseAudioNames(cards);

        for (const card of cards) {
            const cardProps = card.properties ?? {};
            const cardDesc = cardProps['device.description'] ?? card.name;
            const cardPorts = card.ports ?? {};
            if (typeof cardPorts !== 'object' || Array.isArray(cardPorts)) continue;

            for (const portName in cardPorts) {
                const portInfo = cardPorts[portName];
                if (typeof portInfo !== 'object') continue;

                // skip unavailable ports
                if (portInfo.availability === 'not available') continue;

                // UCM and Bluetooth ports identify direction in the port name.
                const profiles = portInfo.profiles ?? [];
                if (!portName.startsWith('[Out] ') &&
                    !portName.endsWith('-output') &&
                    !profiles.some(p => p.startsWith('output:') && !p.includes('input:'))) continue;

                const portDesc = portInfo.description ?? portInfo.name;
                const key = `${portDesc}|${cardDesc}`;

                devices.push({
                    key,
                    displayName: `${portDesc} - ${cardDesc}`,
                    subtitle: cardDesc,
                });
            }
        }
        return devices;
    }

    _restorePulseAudioNames(cards) {
        const cardsText = this._run(['pactl', 'list', 'cards']).split(/^Card #/m);
        for (const card of cards) {
            const lines = cardsText.find(text => text.startsWith(`${card.index}\n`))?.split('\n') ?? [];

            if (card.properties['device.description'] === '(null)') {
                const line = lines.find(l => l.startsWith('\t\tdevice.description = "'));
                if (line) card.properties['device.description'] = line.slice(line.indexOf('"') + 1, -1).replaceAll('\\"', '"');
            }

            // port lines look like "\t\tanalog-output: Analog Output (type: Analog, ...)"
            const portLines = lines.slice(lines.indexOf('\tPorts:'));
            for (const [portName, port] of Object.entries(card.ports)) {
                if (port.description !== '(null)') continue;
                const line = portLines.find(l => l.startsWith(`\t\t${portName}: `));
                if (line) port.description = line.slice(portName.length + 4, line.lastIndexOf(' ('));
            }
        }
    }

    _getPipeWireDevices() {
        const devices = [];
        const cards = this._run(['pw-cli', 'ls', 'Device']).split(/^\s*id /m);
        for (const card of cards) {
            if (!card.includes('media.class = "Audio/Device"')) continue;

            const cardId = card.match(/^(\d+),/)?.[1];
            const cardDesc = card.match(/device\.description = "(.*)"/)?.[1];
            if (!cardId || !cardDesc) continue;

            const ports = this._run(['pw-cli', 'enum-params', cardId, 'EnumRoute']).split(/^\s*Object:/m);
            for (const port of ports) {
                // skip input and unavailable ports
                if (!port.includes('Direction:Output')) continue;
                if (port.includes('ParamAvailability:no')) continue;

                const portDesc = port.match(/Route:description.*\n\s*String "(.*)"/)?.[1];
                if (!portDesc) continue;

                devices.push({
                    key: `${portDesc}|${cardDesc}`,
                    displayName: `${portDesc} - ${cardDesc}`,
                    subtitle: cardDesc,
                });
            }
        }
        return devices;
    }

    _run(argv) {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
        });
        // make sure to keep it in english and not change the decimal separator
        launcher.setenv('LC_ALL', 'C', true);
        return launcher.spawnv(argv).communicate_utf8(null, null)[1] ?? '';
    }

    _buildRows(group, devices, settings) {
        const hiddenSinks = settings.get_strv('hidden-sinks');
        const renamedSinks = settings.get_value('renamed-sinks').deepUnpack();
        for (const { key, displayName, subtitle } of devices) {
            const expanderRow = new Adw.ExpanderRow({
                title: renamedSinks[key] ?? displayName,
                subtitle,
            });
            // show or hide device in quick settings
            const visibilityToggle = new Gtk.Switch({
                active: !hiddenSinks.includes(key),
                valign: Gtk.Align.CENTER,
                tooltip_text: 'Show this device in Quick Settings',
            });
            visibilityToggle.connect('notify::active', () => {
                const current = settings.get_strv('hidden-sinks');
                if (visibilityToggle.active) {
                    const i = current.indexOf(key);
                    if (i > -1) {
                        current.splice(i, 1);
                        settings.set_strv('hidden-sinks', current);
                    }
                }
                else if (!current.includes(key)) {
                    settings.set_strv('hidden-sinks', [...current, key]);
                }
            });
            expanderRow.add_suffix(visibilityToggle);

            // allow assigning a custom name to the device
            const entryRow = new Adw.EntryRow({
                title: 'Custom display name',
                text: renamedSinks[key] ?? '',
            });
            entryRow.connect('changed', () => {
                const current = settings.get_value('renamed-sinks').deepUnpack();
                const text = entryRow.text.trim();
                if (text) {
                    current[key] = text;
                    expanderRow.title = text;
                }
                else {
                    delete current[key];
                    expanderRow.title = displayName;
                }
                settings.set_value(
                    'renamed-sinks',
                    new GLib.Variant('a{ss}', current),
                );
            });
            expanderRow.add_row(entryRow);
            group.add(expanderRow);
        }
    }
}
