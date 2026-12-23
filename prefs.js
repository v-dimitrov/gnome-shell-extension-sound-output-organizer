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

        const volumeLevelsRow = new Adw.SwitchRow({
            title: 'Display volume mixer',
            subtitle: 'Shows application volume levels in Quick Settings when more than one application is playing audio.',
        });
        volumeLevelsRow.active = settings.get_boolean('show-volume-levels');
        volumeLevelsRow.connect('notify::active', () => {
            settings.set_boolean('show-volume-levels', volumeLevelsRow.active);
        });
        featuresGroup.add(volumeLevelsRow);

        const devicesGroup = new Adw.PreferencesGroup({
            title: 'Sound Output Devices',
            description: 'Hide or rename audio devices in your Quick Settings menu:',
        });
        page.add(devicesGroup);

        const hasPwCli = GLib.find_program_in_path('pw-cli');
        const hasPactl = GLib.find_program_in_path('pactl');

        if (!hasPwCli && !hasPactl) {
            const messageRow = new Adw.PreferencesRow();
            messageRow.child = new Gtk.Label({
                label: 'Missing audio tools. Install any of the available packages for your distro and restart GNOME:\n\n' +
                    'For PipeWire: pipewire-utils or pipewire-tools or pipewire-bin\n' +
                    'For PulseAudio: pulseaudio-utils',
                xalign: 0,
                wrap: true,
                selectable: true,
                margin_top: 12,
                margin_bottom: 12,
                margin_start: 12,
                margin_end: 12,
            });
            devicesGroup.add(messageRow);
            return;
        }

        const devices = this._getDevices(hasPwCli, hasPactl);
        if (devices.length < 1) {
            devicesGroup.add(new Adw.ActionRow({
                title: 'No sound output devices found.',
                subtitle: 'Make sure your PipeWire/PulseAudio daemon is running.',
            }));
            return;
        }

        this._buildRows(devicesGroup, devices, settings);
    }

    _getDevices(hasPwCli, hasPactl) {
        if (hasPwCli) {
            const devices = this._getPipeWireDevices();
            if (devices.length > 0) {
                return devices;
            }
        }
        return hasPactl ? this._getPulseAudioDevices() : [];
    }

    _getPulseAudioDevices() {
        const devices = [];
        const cardsJson = this._run(['pactl', '--format=json', 'list', 'cards']);
        let cards;
        try {
            cards = JSON.parse(cardsJson);
        }
        catch (error) {
            console.warn(`Sound Output Organizer: cannot parse pactl output: ${error.message}`);
            return devices;
        }
        // fix pactl replacing non-ASCII chars like RØDE with null
        if (cardsJson.includes('"(null)"')) {
            this._restorePulseAudioNames(cards);
        }

        for (const card of cards) {
            const cardDescription = card.properties['device.description'] ?? card.name;
            for (const [portName, port] of Object.entries(card.ports)) {
                if (port.availability === 'not available') {
                    continue;
                }
                const isOutput = portName.startsWith('[Out] ') ||
                    portName.endsWith('-output') ||
                    port.profiles.some(profile =>
                        profile.startsWith('output:') && !profile.includes('input:'));
                if (isOutput) {
                    devices.push(this._makeDevice(port.description, cardDescription));
                }
            }
        }
        return [...devices, ...this._getPulseAudioVirtualSinks()];
    }

    _getPulseAudioVirtualSinks() {
        let sinks;
        try {
            sinks = JSON.parse(this._run(['pactl', '--format=json', 'list', 'sinks']));
        }
        catch (error) {
            console.warn(`Sound Output Organizer: cannot parse pactl output: ${error.message}`);
            return [];
        }
        const virtualSinks = sinks.filter(sink => sink.ports.length === 0);

        if (virtualSinks.some(sink => sink.description === '(null)')) {
            const sinksText = this._run(['pactl', 'list', 'sinks']).split(/^Sink #/m);
            for (const sink of virtualSinks.filter(virtualSink => virtualSink.description === '(null)')) {
                const lines = sinksText.find(text => text.startsWith(`${sink.index}\n`))?.split('\n') ?? [];
                const line = lines.find(candidate => candidate.startsWith('\tDescription: '));
                if (line) {
                    sink.description = line.slice('\tDescription: '.length);
                }
            }
        }
        return virtualSinks.map(sink => this._makeDevice(sink.description));
    }

    _restorePulseAudioNames(cards) {
        const cardsText = this._run(['pactl', 'list', 'cards']).split(/^Card #/m);
        for (const card of cards) {
            const lines = cardsText.find(text => text.startsWith(`${card.index}\n`))?.split('\n') ?? [];

            if (card.properties['device.description'] === '(null)') {
                const line = lines.find(candidate => candidate.startsWith('\t\tdevice.description = "'));
                if (line) {
                    card.properties['device.description'] = line
                        .slice(line.indexOf('"') + 1, -1)
                        .replaceAll('\\"', '"');
                }
            }

            const portLines = lines.slice(lines.indexOf('\tPorts:'));
            for (const [portName, port] of Object.entries(card.ports)) {
                if (port.description !== '(null)') {
                    continue;
                }
                const line = portLines.find(candidate => candidate.startsWith(`\t\t${portName}: `));
                if (line) {
                    port.description = line.slice(portName.length + 4, line.lastIndexOf(' ('));
                }
            }
        }
    }

    _getPipeWireDevices() {
        const devices = [];
        const cards = this._run(['pw-cli', 'ls', 'Device']).split(/^\s*id /m);
        for (const card of cards) {
            if (!card.includes('media.class = "Audio/Device"')) {
                continue;
            }

            const cardId = card.match(/^(\d+),/)?.[1];
            const cardDescription = card.match(/device\.description = "(.*)"/)?.[1];
            if (!cardId || !cardDescription) {
                continue;
            }

            const ports = this._run(['pw-cli', 'enum-params', cardId, 'EnumRoute']).split(/^\s*Object:/m);
            for (const port of ports) {
                if (!port.includes('Direction:Output')) {
                    continue;
                }
                if (port.includes('ParamAvailability:no')) {
                    continue;
                }
                const portDescription = port.match(/Route:description.*\n\s*String "(.*)"/)?.[1];
                if (portDescription) {
                    devices.push(this._makeDevice(portDescription, cardDescription));
                }
            }
        }

        const nodes = this._run(['pw-cli', 'ls', 'Node']).split(/^\s*id /m);
        for (const node of nodes) {
            if (!node.includes('media.class = "Audio/Sink"') || node.includes('device.id = ')) {
                continue;
            }
            const nodeDescription = node.match(/node\.description = "(.*)"/)?.[1];
            if (nodeDescription) {
                devices.push(this._makeDevice(nodeDescription));
            }
        }
        return devices;
    }

    _makeDevice(portDescription, cardDescription) {
        return {
            key: cardDescription ? `${portDescription}|${cardDescription}` : portDescription,
            displayName: cardDescription ? `${portDescription} - ${cardDescription}` : portDescription,
            subtitle: cardDescription ?? 'Virtual device',
        };
    }

    _run(command) {
        const launcher = new Gio.SubprocessLauncher({
            flags: Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE,
        });
        launcher.setenv('LC_ALL', 'C', true);
        return launcher.spawnv(command).communicate_utf8(null, null)[1] ?? '';
    }

    _buildRows(devicesGroup, devices, settings) {
        const hiddenSinks = settings.get_strv('hidden-sinks');
        const renamedSinks = settings.get_value('renamed-sinks').deepUnpack();
        for (const { key, displayName, subtitle } of devices) {
            const expanderRow = new Adw.ExpanderRow({
                title: renamedSinks[key] ?? displayName,
                subtitle,
            });
            const visibilityToggle = new Gtk.Switch({
                active: !hiddenSinks.includes(key),
                valign: Gtk.Align.CENTER,
                tooltip_text: 'Show this device in Quick Settings',
            });
            const updateDimmed = () => {
                if (visibilityToggle.active) {
                    expanderRow.remove_css_class('dim-label');
                }
                else {
                    expanderRow.add_css_class('dim-label');
                }
            };
            visibilityToggle.connect('notify::active', () => {
                const hidden = settings.get_strv('hidden-sinks').filter(hiddenKey => hiddenKey !== key);
                if (!visibilityToggle.active) {
                    hidden.push(key);
                }
                settings.set_strv('hidden-sinks', hidden);
                updateDimmed();
            });
            updateDimmed();
            expanderRow.add_suffix(visibilityToggle);

            const entryRow = new Adw.EntryRow({
                title: 'Custom display name',
                text: renamedSinks[key] ?? '',
            });
            entryRow.connect('changed', () => {
                const currentRenamedSinks = settings.get_value('renamed-sinks').deepUnpack();
                const text = entryRow.text.trim();
                if (text) {
                    currentRenamedSinks[key] = text;
                    expanderRow.title = text;
                }
                else {
                    delete currentRenamedSinks[key];
                    expanderRow.title = displayName;
                }
                settings.set_value('renamed-sinks', new GLib.Variant('a{ss}', currentRenamedSinks));
            });
            expanderRow.add_row(entryRow);
            devicesGroup.add(expanderRow);
        }
    }
}
