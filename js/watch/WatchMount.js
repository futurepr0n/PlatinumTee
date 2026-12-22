// WatchMount.js - Feeds socket messages to the watch view, mounting 3D or the 2D map fallback
import { decode } from '../net/protocol.js';
import { WatchModel } from './WatchModel.js';

export class WatchMount {
    /**
     * @param {HTMLElement} container - Where the view goes once mounted
     * @param {Object} [options] - { now } clock in ms, { forceMap } skips 3D
     */
    constructor(container, { now = () => performance.now(), forceMap = false } = {}) {
        this.container = container;
        this.now = now;
        this.forceMap = forceMap || new URLSearchParams(globalThis.location?.search ?? '').has('map');
        this.model = new WatchModel();
        this.view = null;
        this.mounting = null;
        this.paused = false;
        this.destroyed = false;
    }

    /**
     * Raw socket data; anything that is not a watch message is ignored
     */
    handleRaw(raw) {
        const message = decode(raw);
        if (message) this.handle(message.type, message.payload);
    }

    handle(type, payload) {
        const changed = this.model.handle(type, payload, this.now());
        if (changed) this.view?.changed(changed);
    }

    /**
     * Builds the view once; safe to call on every render
     * @returns {Promise<Object>} The view (WatchView or WatchMap)
     */
    mount() {
        this.mounting ??= this.createView().then((view) => {
            if (this.destroyed) {
                view.destroy();
                return null;
            }
            this.view = view;
            if (this.paused) view.pause();
            return view;
        });
        return this.mounting;
    }

    async createView() {
        this.container.classList.add('watch-root');
        if (!this.forceMap) {
            try {
                const { WatchView } = await import('./WatchView.js');
                return new WatchView({ container: this.container, model: this.model });
            } catch (error) {
                console.warn('3D watch view unavailable, showing the map instead', error);
                this.container.querySelector('canvas')?.remove();
            }
        }
        const { WatchMap } = await import('./WatchMap.js');
        return new WatchMap({ container: this.container, model: this.model });
    }

    /** The fly button on this device; the 2D map has no such view */
    look(held) {
        this.view?.setLook?.(held);
    }

    pause() {
        this.paused = true;
        this.view?.pause();
    }

    resume() {
        this.paused = false;
        this.view?.resume();
    }

    destroy() {
        this.destroyed = true;
        this.view?.destroy();
        this.view = null;
    }
}
