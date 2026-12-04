package com.mohafzatypro.app;

/** Alert criteria for a confirmed create, not the effective queue-success code after a deduplication read. */
final class CaptureArrival {
    private CaptureArrival() {}

    static boolean qualifies(int commitStatus, String itemStatus, boolean stub, String kind, String direction) {
        if (commitStatus != 200 || stub
                || !("Pending Review".equals(itemStatus) || "Reviewed".equals(itemStatus))) return false;
        return ("receive".equals(kind) && "in".equals(direction))
                || ("send".equals(kind) && "out".equals(direction));
    }
}
