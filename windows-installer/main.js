// نسخة Windows: بتفتح برنامج محفظتي برو المنشور على الإنترنت في نافذة مستقلة.
// غيّر APP_URL لرابط موقعك بعد النشر (مثال: https://mohafzaty.netlify.app/app/)
const APP_URL = 'https://mohafzatypro.com/app/';
const { app, BrowserWindow, Menu, shell, dialog, net } = require('electron');
const path = require('node:path');
const { checkForWindowsUpdate } = require('./update-check');
if (process.platform === 'win32') app.setAppUserModelId('pro.mohafzaty.app');

function createWindow() {
  const win = new BrowserWindow({ width: 1200, height: 820, minWidth: 380, minHeight: 600, autoHideMenuBar: true, icon: path.join(__dirname, 'assets', 'mohafzaty.ico'), title: 'محفظتي برو', webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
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
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit(); else { app.whenReady().then(createWindow); app.on('window-all-closed', () => app.quit()); }
