const { contextBridge, ipcRenderer, webUtils } = require('electron')

if (process.isMainFrame && location.protocol === 'http:' && location.hostname === '127.0.0.1' && location.pathname === '/') {
  contextBridge.exposeInMainWorld('allyDroppedPath', file => webUtils.getPathForFile(file))
}

// Окно узнаёт у программы, доступно ли обновление: у установленной AllY — да,
// в режиме разработки обработчика нет, и кнопка остаётся скрытой.
// Установку принимает только главная рамка окна — это проверяется в main.js.
contextBridge.exposeInMainWorld('allyUpdate', {
  available: () => ipcRenderer.invoke('ally-update:available'),
  state: () => ipcRenderer.invoke('ally-update:state'),
  check: () => ipcRenderer.invoke('ally-update:check'),
  install: () => ipcRenderer.invoke('ally-update:install'),
  onState: callback => { ipcRenderer.on('ally-update:state', (_, state) => callback(state)) },
  onStatus: callback => { ipcRenderer.on('ally-update:status', (_, message) => callback(message)) },
})
