// نسخة Windows: بتفتح برنامج محفظتي برو المنشور على الإنترنت في نافذة مستقلة.
// غيّر APP_URL لرابط موقعك بعد النشر (مثال: https://mohafzaty.netlify.app/app/)
const APP_URL = 'https://mohafzatypro.com/app/';
const { app, BrowserWindow, Menu, shell, dialog, net, Tray, Notification, ipcMain } = require('electron');
const path = require('node:path');
const { checkForWindowsUpdate } = require('./update-check');
const { CHANNEL, RECORDED_CHANNEL, isOfficialLedger, allowsReceptionNotice, shouldHideOnClose } = require('./reception-shell');
const iconPath = path.join(__dirname, 'assets', 'mohafzaty.ico');
let walletWindow, tray, currentNotice, pendingNotice;
let quitting = false, nextNoticeAt = 0, noticeKind;
if (process.platform === 'win32') app.setAppUserModelId('pro.mohafzaty.app');

function createWindow() {
  const win = new BrowserWindow({ width: 1200, height: 820, minWidth: 380, minHeight: 600, autoHideMenuBar: true, icon: iconPath, title: 'محفظتي برو', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js'), backgroundThrottling: false } });
  walletWindow = win;
  win.on('close', event => {
    if (!shouldHideOnClose(tray, quitting)) return;
    event.preventDefault();
    win.hide();
  });
  win.on('closed', () => { if (walletWindow === win) walletWindow = null; });
  Menu.setApplicationMenu(null);
  win.webContents.once('did-finish-load', () => {
    void checkForWindowsUpdate({
      installed: app.getVersion(),
      fetch: (url, options) => net.fetch(url, options),
      show: async ({ version, notes }) => {
        if (win.isDestroyed()) return false;
        const { response } = await dialog.showMessageBox(win, {
          type: 'info',
          title: 'تحديث محفظتي برو',
          message: 'في إصدار جديد لويندوز: ' + version,
          detail: (notes ? notes + '\n\n' : '') + 'افتح صفحة التحميل الرسمية لما تكون جاهز للتحديث.',
          buttons: ['افتح صفحة التحديث', 'لاحقًا'],
          defaultId: 0, cancelId: 1, noLink: true
        });
        return response === 0;
      },
      open: (url) => shell.openExternal(url)
    }).catch(() => {});
  });
  win.loadURL(APP_URL);
  win.webContents.on('did-fail-load', (e, code, desc, url, isMain) => {
    if (!isMain) return;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent('<html dir="rtl" style="font-family:Segoe UI,Tahoma;text-align:center;padding:60px;background:#EDE7D8;color:#202B22"><h2>مفيش اتصال بالإنترنت</h2><p>اتأكد من الاتصال وبعدين اضغط الزر.</p><button onclick="location.href=\'' + APP_URL + '\'" style="padding:12px 28px;font-size:16px;border:0;border-radius:12px;background:#2f4a39;color:#fff;cursor:pointer">إعادة المحاولة</button></html>'));
  });
  // الروابط الخارجية تفتح في المتصفح العادي
  win.webContents.setWindowOpenHandler(({ url }) => { if (!url.startsWith(APP_URL.split('/app/')[0])) shell.openExternal(url); return { action: 'deny' }; });
}
function showWallet(openInbox = false) {
  const win = walletWindow;
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  if (openInbox) {
    // The app already handles this specific deep link, including the login flow.
    const url = new URL(APP_URL);
    if (isOfficialLedger(win.webContents.getURL())) {
      const current = new URL(win.webContents.getURL());
      url.pathname = current.pathname;
      url.search = current.search;
    }
    url.hash = 'inbox';
    void win.loadURL(url.href).catch(() => {});
  }
}
function createTray() {
  try {
    tray = new Tray(iconPath);
    tray.setToolTip('محفظتي برو');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'افتح محفظتي برو', click: () => showWallet() },
      { label: 'صندوق الوارد', click: () => showWallet(true) },
      { type: 'separator' },
      { label: 'خروج', click: () => app.quit() }
    ]));
    tray.on('click', () => showWallet());
  } catch {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  }
}
function queueReceptionNotice(kind) {
  if (!Notification.isSupported()) return;
  if (pendingNotice) {
    if (kind === 'recorded') noticeKind = kind;
    return;
  }
  noticeKind = kind;
  pendingNotice = setTimeout(() => {
    pendingNotice = null;
    const recorded = noticeKind === 'recorded';
    const win = walletWindow;
    if (quitting || !win || win.isDestroyed() || (win.isVisible() && !win.isMinimized()) ||
        !isOfficialLedger(win.webContents.getURL())) return;
    // Fixed Arabic copy: no balances, phone numbers or transaction details on the lock screen.
    currentNotice?.close();
    const notice = new Notification({
      title: 'محفظتي برو',
      body: recorded ? 'اتسجّلت عملية تلقائيًا في الدفتر. افتح محفظتي برو للتفاصيل.'
        : 'وصل إشعار عملية جديدة. افتح صندوق الوارد للمراجعة.'
    });
    currentNotice = notice;
    nextNoticeAt = Date.now() + 5000;
    notice.on('click', () => showWallet(!recorded));
    notice.on('close', () => { if (currentNotice === notice) currentNotice = null; });
    notice.on('failed', () => { if (currentNotice === notice) currentNotice = null; });
    notice.show();
  }, Math.max(0, nextNoticeAt - Date.now()));
}
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  const bindNotice = (channel, kind) => ipcMain.on(channel, (event, ...payload) => {
    const win = walletWindow;
    if (quitting || process.platform !== 'win32' || !win || win.isDestroyed()) return;
    if (allowsReceptionNotice({
      sender: event.sender, frame: event.senderFrame, expectedContents: win.webContents,
      payloadCount: payload.length, windowVisible: win.isVisible(), minimized: win.isMinimized()
    })) queueReceptionNotice(kind);
  });
  bindNotice(CHANNEL, 'arrived');
  bindNotice(RECORDED_CHANNEL, 'recorded');
  app.on('second-instance', () => showWallet());
  app.on('before-quit', () => {
    quitting = true;
    clearTimeout(pendingNotice);
    currentNotice?.close();
    if (tray && !tray.isDestroyed()) tray.destroy();
  });
  app.whenReady().then(() => {
    createWindow();
    if (process.platform === 'win32') createTray();
  });
  app.on('window-all-closed', () => app.quit());
}
