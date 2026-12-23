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
import St from 'gi://St';
import Clutter from 'gi://Clutter';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import { Slider } from 'resource:///org/gnome/shell/ui/slider.js';
import { Extension } from 'resource:///org/gnome/shell/extensions/extension.js';

export default class SoundOutputOrganizerExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._slider = null;
        this._originalAddDevice = null;
        this._originalSync = null;
        this._originalLabels = new Map(); // device id -> original label
        this._appVolumeItems = null;
        this._appSeparator = null;
        this._appVolumeSection = null;
        this._initId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._initId = null;
            this._initSlider();
            return GLib.SOURCE_REMOVE;
        });
    }

    disable() {
        if (this._initId !== null) {
            GLib.source_remove(this._initId);
            this._initId = null;
        }

        this._restoreSlider();
        this._settings.disconnectObject(this);

        this._originalLabels = null;
        this._settings = null;
    }

    _initSlider() {
        const slider = Main.panel.statusArea.quickSettings?._volumeOutput?._output;
        if (!slider) {
            console.warn('Sound Output Organizer: the audio menu is not loaded. Aborting extension start.');
            return;
        }

        this._slider = slider;
        this._originalAddDevice = slider._addDevice.bind(slider);
        this._originalSync = slider._sync.bind(slider);

        slider._addDevice = id => this._onAddDevice(id);
        slider._sync = () => this._onSync();

        this._applyModifications();
        this._initAppVolumes();

        this._settings.connectObject('changed', () => {
            this._applyModifications();
            this._syncAppVolumes();
        }, this);
    }

    _onAddDevice(id) {
        this._originalAddDevice(id);
        const item = this._slider._deviceItems.get(id);
        if (item) {
            this._applyToItem(id, item);
        }
        this._updateMenuEnabled();
    }

    _onSync() {
        this._originalSync();
        this._updateMenuEnabled();
    }

    _applyModifications() {
        for (const [id, item] of this._slider._deviceItems) {
            this._applyToItem(id, item);
        }
        this._updateMenuEnabled();
    }

    _applyToItem(id, item) {
        const device = this._slider._control.lookup_output_id(id);
        if (!device) {
            return;
        }

        // keep the original label to restore it on disable() or when custom name is removed
        if (!this._originalLabels.has(id)) {
            this._originalLabels.set(id, item.label.text);
        }

        const key = this._getDeviceKey(device);
        const customName = this._settings.get_value('renamed-sinks').deepUnpack()[key]?.trim();
        item.visible = !this._settings.get_strv('hidden-sinks').includes(key);
        item.label.text = customName || this._originalLabels.get(id);
    }

    _updateMenuEnabled() {
        const visibleCount = [...this._slider._deviceItems.values()].filter(item => item.visible).length;
        const hasAppVolumes = this._settings.get_boolean('show-volume-levels') && this._appVolumeItems?.size > 0;
        this._slider.menuEnabled = visibleCount > 1 || hasAppVolumes;
    }

    _getDeviceKey(device) {
        const description = device.get_description();
        const origin = device.get_origin();
        return origin ? `${description}|${origin}` : description;
    }

    _restoreSlider() {
        if (!this._slider) {
            return;
        }

        delete this._slider._addDevice;
        delete this._slider._sync;

        for (const [id, item] of this._slider._deviceItems) {
            item.visible = true;
            if (this._originalLabels.has(id)) {
                item.label.text = this._originalLabels.get(id);
            }
        }
        // let GNOME recalculate menuEnabled
        this._slider._sync();

        this._removeAppVolumes();

        this._originalAddDevice = null;
        this._originalSync = null;
        this._slider = null;
    }

    _initAppVolumes() {
        this._appVolumeItems = new Map();
        this._appSeparator = new PopupMenu.PopupSeparatorMenuItem();
        this._appVolumeSection = new PopupMenu.PopupMenuSection();

        this._slider.menu.addMenuItem(this._appSeparator, 1);
        this._slider.menu.addMenuItem(this._appVolumeSection, 2);

        const control = this._slider._control;
        for (const stream of control.get_sink_inputs()) {
            this._addAppVolumeItem(stream);
        }

        control.connectObject(
            'stream-added', (_control, id) => this._onStreamAdded(id),
            'stream-removed', (_control, id) => this._onStreamRemoved(id),
            this
        );

        this._syncAppVolumes();
    }

    _removeAppVolumes() {
        if (!this._appVolumeSection) {
            return;
        }

        this._slider._control.disconnectObject(this);

        // destroying the section also destroys the app volume items
        this._appVolumeSection.destroy();
        this._appSeparator.destroy();
        this._appVolumeSection = null;
        this._appSeparator = null;
        this._appVolumeItems = null;
    }

    _onStreamAdded(id) {
        const stream = this._slider._control.get_sink_inputs().find(sinkInput => sinkInput.get_id() === id);
        if (stream) {
            this._addAppVolumeItem(stream);
        }
    }

    _onStreamRemoved(id) {
        const item = this._appVolumeItems.get(id);
        if (!item) {
            return;
        }
        item.destroy();
        this._appVolumeItems.delete(id);
        this._syncAppVolumes();
    }

    _addAppVolumeItem(stream) {
        const id = stream.get_id();
        if (this._appVolumeItems.has(id)) {
            return;
        }

        const maxVolume = this._slider._control.get_vol_max_norm();
        const item = new PopupMenu.PopupBaseMenuItem({ activate: false });
        const verticalBox = new St.BoxLayout({ x_expand: true });
        if ('orientation' in verticalBox) {
            // gnome >= 51
            verticalBox.orientation = Clutter.Orientation.VERTICAL;
        }
        else {
            // gnome <= 50
            verticalBox.vertical = true;
        }
        item.add_child(verticalBox);

        const horizontalBox = new St.BoxLayout();
        horizontalBox.add_child(new St.Icon({
            icon_name: stream.get_icon_name() || 'application-x-executable-symbolic',
            style_class: 'popup-menu-icon',
        }));
        horizontalBox.add_child(new St.Label({
            text: ` ${stream.get_name() || 'Application'}`,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        }));
        verticalBox.add_child(horizontalBox);

        const volumeSlider = new Slider(stream.get_volume() / maxVolume);
        verticalBox.add_child(volumeSlider);

        volumeSlider.connect('notify::value', () => {
            stream.set_volume(Math.round(volumeSlider.value * maxVolume));
            stream.push_volume();
        });

        stream.connectObject('notify::volume', () => {
            const volume = stream.get_volume() / maxVolume;
            if (Math.abs(volumeSlider.value - volume) > 0.005) {
                volumeSlider.value = volume;
            }
        }, item);

        this._appVolumeSection.addMenuItem(item);
        this._appVolumeItems.set(id, item);
        this._syncAppVolumes();
    }

    _syncAppVolumes() {
        if (!this._appVolumeSection) {
            return;
        }
        const enabled = this._settings.get_boolean('show-volume-levels');
        const visible = enabled && this._appVolumeItems.size > 1;
        this._appSeparator.visible = visible;
        this._appVolumeSection.actor.visible = visible;
        this._updateMenuEnabled();
    }
}
