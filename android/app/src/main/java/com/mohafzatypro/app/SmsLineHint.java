package com.mohafzatypro.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.telephony.SubscriptionManager;

/** Optional, masked hint for the specific SIM that received a system SMS. */
final class SmsLineHint {
    private SmsLineHint() {}

    static boolean allowed(Context context) {
        return Build.VERSION.SDK_INT >= 33 && context.checkSelfPermission(
                Manifest.permission.READ_PHONE_NUMBERS) == PackageManager.PERMISSION_GRANTED;
    }

    static String lastFour(Context context, Intent sms) {
        if (!allowed(context)) return null;
        int modern = sms.getIntExtra(SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX,
                SubscriptionManager.INVALID_SUBSCRIPTION_ID);
        int legacy = sms.getIntExtra("subscription", SubscriptionManager.INVALID_SUBSCRIPTION_ID);
        if (SubscriptionManager.isValidSubscriptionId(modern) &&
                SubscriptionManager.isValidSubscriptionId(legacy) && modern != legacy) return null;
        int subscription = SubscriptionManager.isValidSubscriptionId(modern) ? modern : legacy;
        if (!SubscriptionManager.isValidSubscriptionId(subscription)) return null;
        try {
            SubscriptionManager service = context.getSystemService(SubscriptionManager.class);
            if (service == null) return null;
            String digits = service.getPhoneNumber(subscription).replaceAll("[+() .-]", "");
            if (digits.startsWith("0020")) digits = "0" + digits.substring(4);
            else if (digits.startsWith("20")) digits = "0" + digits.substring(2);
            return digits.matches("01[0125][0-9]{8}") ? digits.substring(7) : null;
        } catch (RuntimeException ignored) {
            return null; // Permission changes or an unavailable carrier number require manual selection.
        }
    }
}
