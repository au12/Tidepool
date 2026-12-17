# Diagnostics

When something goes wrong on a real phone, Mac or speaker, Tidepool can collect what's needed to fix it in one file you can send on.

## Send from an app

Anyone can do this, in **Settings → Send diagnostics** on the web, iPhone, Android or Mac app. Add a line about what happened ("Get Lucky stopped halfway in the car") and send. The packet goes to your own Tidepool server, nowhere else. It holds:

- recent errors the app noted: requests that failed, songs that wouldn't play, the app going offline, crashes (with Android's own exit reasons and ANR traces, and iOS/macOS crash and hang reports from MetricKit)
- whether the app closed cleanly last time
- what was playing, the queue length, casting target and network
- device model, system version, app version, memory, storage, battery and thermal state

Passwords, tokens, cookies and signed links are removed before it's stored (on the device and again on the server).

## Download the report (admins)

**Admin → Diagnostics** shows the server's health at a glance (version, uptime, memory, how busy it is, crashes), problems grouped by kind, and the packets people sent.

- **Download report** saves `tidepool-report-<date>.tar.gz` for the last day, 3 days, week or 30 days: a plain-text summary, server facts (Navidrome and tidarr health, library tools, jobs, speakers, recent library changes, settings with secrets shown only as set or empty), the recent log, warnings and errors, and every packet sent from the apps. Send that one file.
- **Copy summary** copies the short text version.
- **Mark a moment** adds a note to the log ("pressed play on the Denon now") so it's easy to find.
- **Debug mode** logs much more detail until you turn it off. Turn it on, reproduce the problem, then download the report.

## Crash recovery

If the server stops unexpectedly it notes it (shown under Crashes, with the last log lines) and restarts itself: up to 5 times in 10 minutes, waiting a little longer each time, so a crash loop doesn't spin forever.

## Where it's kept

Under `/config/diagnostics`: the last 200 packets and the crash notes. The report is built when you download it. Nothing is sent outside your server.
