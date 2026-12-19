import { bindRendererListeners } from './core/platform/RendererListeners'

// Install before the app's module-level listeners. Browser-only builds have no preload.
if (window.navIpc && !window.ipcRenderer) {
  Object.defineProperty(window, 'ipcRenderer', {
    value: Object.freeze(bindRendererListeners(window.navIpc)),
  })
}
