package com.mohafzatypro.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import android.telephony.SubscriptionManager;
import android.telephony.TelephonyManager;

/** Optional, masked hint for the specific SIM that received a system SMS. */
final class SmsLineHint {
    private SmsLineHint() {}

    static boolean supported() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.N;
    }

    static String permission() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? Manifest.permission.READ_PHONE_NUMBERS : Manifest.permission.READ_PHONE_STATE;
    }

    static boolean allowed(Context context) {
        return supported() && context.checkSelfPermission(permission()) == PackageManager.PERMISSION_GRANTED;
    }

    static String lastFour(Context context, Intent sms) {
        if (!allowed(context)) return null;
        int modern = sms.getIntExtra(SubscriptionManager.EXTRA_SUBSCRIPTION_INDEX,
                SubscriptionManager.INVALID_SUBSCRIPTION_ID);
        int legacy = sms.getIntExtra("subscription", SubscriptionManager.INVALID_SUBSCRIPTION_ID);
        if (modern >= 0 && legacy >= 0 && modern != legacy) return null;
        int subscription = modern >= 0 ? modern : legacy;
        if (subscription < 0) return null;
        try {
            String number;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                SubscriptionManager service = context.getSystemService(SubscriptionManager.class);
                number = service == null ? null : service.getPhoneNumber(subscription);
            } else {
                TelephonyManager service = context.getSystemService(TelephonyManager.class);
                number = service == null ? null : service.createForSubscriptionId(subscription).getLine1Number();
            }
            if (number == null) return null;
            String digits = number.replaceAll("[+() .-]", "");
            if (digits.startsWith("0020")) digits = "0" + digits.substring(4);
            else if (digits.startsWith("20")) digits = "0" + digits.substring(2);
            return digits.matches("01[0125][0-9]{8}") ? digits.substring(7) : null;
        } catch (RuntimeException ignored) {
            return null; // Permission changes or an unavailable carrier number require manual selection.
        }
    }
}
