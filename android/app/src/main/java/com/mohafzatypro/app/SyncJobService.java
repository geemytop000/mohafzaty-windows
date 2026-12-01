package com.mohafzatypro.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/**
 * Background sync, so records still go up when the app is closed. One periodic job every 30 minutes, only with a
 * network, and Android picks the moment (it batches with other apps, so the battery cost is small). It survives a
 * reboot. Phones with aggressive battery savers may still delay it; the capture-time sync does not depend on it.
 */
public class SyncJobService extends JobService {
    static final int JOB_ID = 4701;

    static void schedule(Context c) {
        try {
            JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
            if (js == null || js.getPendingJob(JOB_ID) != null) return;
            js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(c, SyncJobService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(30L * 60 * 1000)
                    .setPersisted(true)
                    .build());
        } catch (Throwable ignored) { }
    }

    @Override public boolean onStartJob(final JobParameters params) {
        new Thread(() -> {
            boolean left = false;
            try { if (CaptureState.configured(this)) left = ConnectClient.syncBlocking(this); } catch (Throwable t) { left = true; }
            jobFinished(params, left);
        }, "connect-job").start();
        return true;
    }

    @Override public boolean onStopJob(JobParameters params) { return true; }
}
