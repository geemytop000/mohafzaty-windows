"""Assert that a merged Play manifest limits SMS capture to new messages and has no APK updater."""
import sys
import xml.etree.ElementTree as ET

ANDROID = "{http://schemas.android.com/apk/res/android}"
APP_ID = "com.mohafzatypro.app.play"
FORBIDDEN = {
    "READ_SMS", "SEND_SMS", "WRITE_SMS", "RECEIVE_MMS", "RECEIVE_WAP_PUSH",
    "READ_PHONE_NUMBERS", "READ_PHONE_STATE", "READ_CALL_LOG", "WRITE_CALL_LOG",
    "REQUEST_INSTALL_PACKAGES", "INSTALL_PACKAGES", "BIND_NOTIFICATION_LISTENER_SERVICE",
    "QUERY_ALL_PACKAGES",
}


def check(path):
    root = ET.parse(path).getroot()
    assert root.get("package") in {APP_ID, APP_ID + ".sms.test"}
    sdk = root.find("uses-sdk")
    assert sdk is not None and sdk.get(ANDROID + "targetSdkVersion") == "36"
    for element in root.iter():
        for name in ("name", "permission"):
            value = element.get(ANDROID + name, "")
            assert not (value.startswith("android.permission.") and value.rsplit(".", 1)[-1] in FORBIDDEN), value
            assert not any(token in value for token in (
                "WalletNotificationListener", ".SmsCaptureReceiver", "InstallApkReceiver",
                "NotificationAccessActivity", "ShareReceiverActivity",
                "android.service.notification.NotificationListenerService", "mohafzatypro-capture",
            )), value
    permissions = {p.get(ANDROID + "name") for p in root.findall("uses-permission")}
    assert "android.permission.RECEIVE_SMS" in permissions
    for receiver in root.findall("./application/receiver"):
        name = receiver.get(ANDROID + "name")
        if name == "com.mohafzatypro.app.PlaySmsCaptureReceiver":
            assert receiver.get(ANDROID + "permission") == "android.permission.BROADCAST_SMS"
            assert receiver.find("./intent-filter/action[@"+ANDROID+"name='android.provider.Telephony.SMS_RECEIVED']") is not None
        else:
            assert receiver.get(ANDROID + "exported") == "false", name
    assert root.find("./application/receiver[@"+ANDROID+"name='com.mohafzatypro.app.PlaySmsCaptureReceiver']") is not None
    assert root.find("./application/activity[@"+ANDROID+"name='com.google.androidbrowserhelper.trusted.LauncherActivity']") is not None
    print("Play package and target confirmed; only new-message SMS capture; no other-app notification access or APK installer.")


if __name__ == "__main__":
    check(sys.argv[1])
