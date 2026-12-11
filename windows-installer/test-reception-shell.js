const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');
const { create } = require('../site/app/windows-reception-notices');
const shellPolicy = require('./reception-shell');

test('only newly arrived unread IDs signal; first load and branch changes seed silently', () => {
  let signals = 0;
  const notices = create((...payload) => { assert.deepEqual(payload, []); signals++; });
  const a = {id:'old'}, b = {id:'new'}, c = {id:'another'};
  notices.observe('account/a', [a]);
  notices.observe('account/a', [a,b,b]);
  notices.observe('account/a', [b]);
  notices.observe('account/a', [a,b]);
  assert.equal(signals, 1);
  notices.observe('account/b', [c]);
  notices.reset();
  notices.observe('account/b', [a,b,c]);
  assert.equal(signals, 1);
});

test('desktop verifies the official main frame, rejects payloads and only signals in the background', () => {
  const frame = {url:'https://mohafzatypro.com/app/#inbox'};
  const sender = {mainFrame:frame};
  const input = {sender,frame,expectedContents:sender,payloadCount:0,windowVisible:true,minimized:true};
  assert.equal(shellPolicy.allowsReceptionNotice(input), true);
  assert.equal(shellPolicy.allowsReceptionNotice({...input, minimized:false}), false);
  assert.equal(shellPolicy.allowsReceptionNotice({...input, payloadCount:1}), false);
  assert.equal(shellPolicy.allowsReceptionNotice({...input, frame:{...frame}}), false);
  frame.url = 'https://wrong.test/app/';
  assert.equal(shellPolicy.allowsReceptionNotice(input), false);
  assert.equal(shellPolicy.isOfficialLedger('https://mohafzatypro.com/articles/'), false);
});

test('close hides to tray, minimized/hidden reception produces native notice and click opens inbox', async () => {
  let win, tray, toast, stopped = false;
  const timers = [];
  const ipcMain = new EventEmitter();
  const app = Object.assign(new EventEmitter(), {
    setAppUserModelId(id) { assert.equal(id,'pro.mohafzaty.app'); },
    requestSingleInstanceLock:()=>true, whenReady:()=>Promise.resolve(),
    quit() { stopped=true; this.emit('before-quit'); }
  });
  class Window extends EventEmitter {
    constructor(config) {
      super(); win=this; this.visible=true; this.minimized=false;
      assert.equal(config.webPreferences.sandbox,true);
      assert.equal(config.webPreferences.nodeIntegration,false);
      this.webContents=new EventEmitter();
      this.webContents.mainFrame={url:'https://mohafzatypro.com/app/'};
      this.webContents.getURL=()=>this.webContents.mainFrame.url;
      this.webContents.setWindowOpenHandler=()=>{};
    }
    loadURL(url) { this.webContents.mainFrame.url=url; return Promise.resolve(); }
    isDestroyed(){return false} isMinimized(){return this.minimized} isVisible(){return this.visible}
    hide(){this.visible=false} show(){this.visible=true} restore(){this.minimized=false} focus(){}
  }
  class Tray extends EventEmitter {
    constructor(){super();tray=this}
    setToolTip(){} setContextMenu(menu){this.menu=menu} isDestroyed(){return false} destroy(){}
  }
  class Notification extends EventEmitter {
    static isSupported(){return true}
    constructor(data){super();this.data=data}
    show(){toast=this} close(){this.emit('close')}
  }
  const electron={app,BrowserWindow:Window,Menu:{buildFromTemplate:x=>x,setApplicationMenu(){}},ipcMain,Tray,Notification};
  const source=fs.readFileSync(require.resolve('./main.js'),'utf8');
  vm.runInNewContext(source,{
    require:id=>id==='electron'?electron:require(id), URL, __dirname, process:{platform:'win32'},
    setTimeout:fn=>{timers.push(fn); return timers.length},clearTimeout(){}
  });
  await Promise.resolve();
  const send=()=>ipcMain.emit(shellPolicy.CHANNEL,{sender:win.webContents,senderFrame:win.webContents.mainFrame});
  send(); assert.equal(timers.length,0);
  win.minimized=true; send(); timers.shift()();
  assert.ok(toast.data.body.includes('صندوق الوارد'));
  toast.emit('click'); assert.equal(win.webContents.getURL(),'https://mohafzatypro.com/app/#inbox');
  assert.equal(win.minimized,false);
  let prevented=false;
  win.emit('close',{preventDefault(){prevented=true}});
  assert.equal(prevented,true); assert.equal(win.visible,false);
  send(); timers.shift()(); assert.ok(toast);
  const event={sender:win.webContents,senderFrame:win.webContents.mainFrame};
  ipcMain.emit(shellPolicy.RECORDED_CHANNEL,event,'not allowed');
  assert.equal(timers.length,0);
  send();
  ipcMain.emit(shellPolicy.RECORDED_CHANNEL,event);
  assert.equal(timers.length,1,'recorded signal upgrades the pending toast without another timer');
  timers.shift()();
  assert.equal(toast.data.body,'اتسجّلت عملية تلقائيًا في الدفتر. افتح محفظتي برو للتفاصيل.');
  toast.emit('click');
  assert.equal(win.visible,true);
  tray.menu.at(-1).click(); assert.equal(stopped,true);
  prevented=false; win.emit('close',{preventDefault(){prevented=true}});
  assert.equal(prevented,false);
});
