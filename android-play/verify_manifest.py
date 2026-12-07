"""Assert that a merged Play manifest cannot read notifications, SMS, or install APKs."""
import sys
import xml.etree.ElementTree as ET

ANDROID = "{http://schemas.android.com/apk/res/android}"
APP_ID = "com.mohafzatypro.app.play"
FORBIDDEN = {
    "READ_SMS", "RECEIVE_SMS", "SEND_SMS", "WRITE_SMS", "RECEIVE_MMS", "RECEIVE_WAP_PUSH",
    "READ_PHONE_NUMBERS", "READ_PHONE_STATE", "READ_CALL_LOG", "WRITE_CALL_LOG",
    "REQUEST_INSTALL_PACKAGES", "INSTALL_PACKAGES", "BIND_NOTIFICATION_LISTENER_SERVICE",
    "RECEIVE_BOOT_COMPLETED", "QUERY_ALL_PACKAGES",
}


def check(path):
    root = ET.parse(path).getroot()
    assert root.get("package") in {APP_ID, APP_ID + ".test"}
    sdk = root.find("uses-sdk")
    assert sdk is not None and sdk.get(ANDROID + "targetSdkVersion") == "36"
    for element in root.iter():
        for name in ("name", "permission"):
            value = element.get(ANDROID + name, "")
            assert not (value.startswith("android.permission.") and value.rsplit(".", 1)[-1] in FORBIDDEN), value
            assert not any(token in value for token in (
                "WalletNotificationListener", "SmsCaptureReceiver", "InstallApkReceiver",
                "NotificationAccessActivity", "SyncJobService", "ShareReceiverActivity",
                "android.service.notification.NotificationListenerService", "mohafzatypro-capture",
            )), value
    for receiver in root.findall("./application/receiver"):
        assert receiver.get(ANDROID + "exported") == "false", receiver.get(ANDROID + "name")
    assert root.find("./application/activity[@"+ANDROID+"name='com.google.androidbrowserhelper.trusted.LauncherActivity']") is not None
    print("Play package and target confirmed; no capture or APK installer in merged manifest.")


if __name__ == "__main__":
    check(sys.argv[1])
