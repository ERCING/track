/**
 * Electron 主进程。
 *
 * 应用本身是纯静态的 Vite 产物（dist），这里只负责三件事：
 *   1. 用自定义协议 app:// 提供 dist 目录，而不是 file://。file:// 下 fetch 会被
 *      浏览器安全策略拦掉，且图片会污染 canvas（导出 PNG 时会抛 SecurityError）；
 *      app:// 注册成 standard + secure + corsEnabled 后与 https 行为一致。
 *   2. 把页面里的 <a download> 下载（PNG / CSV / BST / JSON）变成「另存为」对话框。
 *   3. 单实例运行，避免两个窗口同时写同一份 localStorage 存档。
 */

const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { app, BrowserWindow, Menu, dialog, net, protocol, session } = require('electron')

const SCHEME = 'app'
const HOST = 'local'
const DIST = path.join(__dirname, '..', 'dist')
const ENTRY = `${SCHEME}://${HOST}/index.html`

protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
])

/** 把请求路径映射到 dist 内的文件，越界（../）一律拒绝 */
function resolveAsset(pathname) {
  const target = path.join(DIST, decodeURIComponent(pathname))
  const relative = path.relative(DIST, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) return null
  return target
}

function registerProtocol() {
  protocol.handle(SCHEME, async (request) => {
    const filePath = resolveAsset(new URL(request.url).pathname)
    if (!filePath) return new Response('Forbidden', { status: 403 })
    try {
      return await net.fetch(pathToFileURL(filePath).toString())
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  })
}

/** 导出文件统一走「另存为」对话框，默认落在系统下载目录 */
function registerDownloads() {
  session.defaultSession.on('will-download', (_event, item) => {
    item.setSaveDialogOptions({
      title: '保存文件',
      defaultPath: path.join(app.getPath('downloads'), item.getFilename()),
    })
  })
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    backgroundColor: '#eef1f5',
    title: '气旋工作室 Cyclone Studio',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  })
  win.loadURL(ENTRY)
  return win
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null)
    registerProtocol()
    registerDownloads()
    createWindow()

    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
