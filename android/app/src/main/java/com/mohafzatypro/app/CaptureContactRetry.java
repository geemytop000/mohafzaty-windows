package com.mohafzatypro.app;

/** Bounded retry delays for the small contact signal. No data or I/O. */
final class CaptureContactRetry {
    private CaptureContactRetry() {}

    static long delay(String reason, int retries) {
        if (retries < 0 || retries >= 2) return 0;
        // A second phone may have already updated the ledger in the last five minutes.
        if ("denied".equals(reason)) return retries == 0 ? 315000L : 0;
        if ("network".equals(reason) || "server".equals(reason)
                || "busy".equals(reason) || "signin".equals(reason)) {
            return retries == 0 ? 25000L : 90000L;
        }
        return 0;
    }
}
