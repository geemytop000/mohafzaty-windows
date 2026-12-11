const ORIGIN = 'https://mohafzatypro.com';
const CHANNEL = 'wallet:reception-arrived';
const RECORDED_CHANNEL = 'wallet:reception-recorded';
function isOfficialLedger(url) {
  try {
    const u = new URL(url);
    return u.origin === ORIGIN && ['/app/', '/app', '/app/index.html'].includes(u.pathname);
  } catch { return false; }
}
function allowsReceptionNotice({ sender, frame, expectedContents, payloadCount, windowVisible, minimized }) {
  return Boolean(sender && expectedContents && sender === expectedContents && frame &&
    frame === sender.mainFrame && isOfficialLedger(frame.url) && payloadCount === 0 &&
    (!windowVisible || minimized));
}
function shouldHideOnClose(tray, quitting) { return Boolean(tray && !quitting); }
module.exports = { ORIGIN, CHANNEL, RECORDED_CHANNEL, isOfficialLedger, allowsReceptionNotice, shouldHideOnClose };
