package com.mohafzatypro.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * The tap on "التحديث جاهز": hands the already verified file to Android's installer. The file is checked
 * against the manifest hash again at that moment, so nothing else can be installed through this path.
 */
public class InstallApkReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        try { UpdateInstaller.launch(context.getApplicationContext()); } catch (Exception ignored) { }
    }
}
