package com.mohafzatypro.app;

/** Identity of the verified APK on disk, independent of UI and networking. */
final class UpdateDownloadIdentity {
    private UpdateDownloadIdentity() {}

    static boolean matches(int cachedCode, String cachedSha, int offeredCode, String offeredSha) {
        return cachedCode > 0 && cachedCode == offeredCode && cachedSha != null && offeredSha != null
                && cachedSha.matches("[0-9a-fA-F]{64}") && cachedSha.equalsIgnoreCase(offeredSha);
    }
}
