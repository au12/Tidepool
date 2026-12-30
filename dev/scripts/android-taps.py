#!/usr/bin/env python3
"""Real taps through the Android app's Playlists sheet, on the emulator that android-shots.sh set up.
android-taps.py <token> <out dir>. Fails when something that should be on screen isn't."""
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

token, out = sys.argv[1:3]
PKG = "app.tidepool.android"


def adb(*args, binary=False):
    r = subprocess.run(["adb", *args], capture_output=True, timeout=60)
    return r.stdout if binary else r.stdout.decode(errors="replace")


def nodes():
    """(text, description, box) of everything on screen."""
    for _ in range(6):
        adb("shell", "rm", "-f", "/sdcard/w.xml")
        adb("shell", "uiautomator", "dump", "/sdcard/w.xml")
        raw = adb("exec-out", "cat", "/sdcard/w.xml")
        if "<hierarchy" in raw:
            break
        time.sleep(1)
    else:
        return []
    found = []
    for n in ET.fromstring(raw[raw.index("<hierarchy"):]).iter("node"):
        box = [int(x) for x in re.findall(r"-?\d+", n.get("bounds", ""))]
        if len(box) == 4 and box[2] > box[0] and box[3] > box[1]:
            found.append((n.get("text") or "", n.get("content-desc") or "", box))
    return found


def find(what, wait=10, nth=0):
    """The nth thing whose text or description starts with `what`."""
    end = time.time() + wait
    seen = []
    while time.time() < end:
        seen = nodes()
        hits = [n for n in seen if n[0].startswith(what) or n[1].startswith(what)]
        if len(hits) > nth:
            return hits[nth]
        time.sleep(0.4)
    shot("failed")
    sys.exit(f"'{what}' isn't on screen. There is: {[n[0] or n[1] for n in seen if n[0] or n[1]]}")


def tap(node):
    x1, y1, x2, y2 = node[2]
    adb("shell", "input", "tap", str((x1 + x2) // 2), str((y1 + y2) // 2))
    time.sleep(0.8)


def shot(name):
    with open(f"{out}/android-taps-{name}.png", "wb") as f:
        f.write(adb("exec-out", "screencap", "-p", binary=True))
    print("shot", name, flush=True)


def launch(route, wait=8):
    adb("shell", "am", "force-stop", PKG)
    adb("shell", "am", "start", "-W", "-n", f"{PKG}/.MainActivity", "--es", "tp_server", "http://10.0.2.2:8433", "--es", "tp_token", token, "--es", "tp_route", route)
    time.sleep(wait)


# From a list: menu, sheet, check, uncheck, check, open.
launch("songs")
tap(find("More", nth=2))
find("Show in playlist")
shot("1-menu")
tap(find("Show in playlist"))
find("Playlists")
find("Done")
find("Afterglow of Lanterns")
shot("2-sheet")
row = find("Add to ", nth=1)
tap(row)
label = (row[0] or row[1])
name = label[len("Add to "):] if not label.startswith("Add to a") else None
if name is None:
    sys.exit(f"No playlist to add to: {label}")
find(f"Remove from {name}")
tap(find(f"Remove from {name}"))
tap(find(f"Add to {name}"))
find(f"Remove from {name}")
shot("3-added")
tap(find(name))
time.sleep(1)
shot("4-opened")
# The page is scrolled to the song (the third one in Songs), past the playlist's title.
find("Afterglow of Lanterns")

# A new playlist.
launch("songs")
tap(find("More", nth=2))
tap(find("Add to a playlist"))
tap(find("New playlist"))
time.sleep(1)
adb("shell", "input", "text", "Beach%sday")
time.sleep(1)
shot("5-new")
tap(find("Make"))
find("Remove from Beach day")
shot("6-made")

# Inside a playlist: straight out, with Undo.
launch("playlist:ndp-seed-1")
tap(find("More", nth=1))
tap(find("Remove from this playlist"))
find("Undo", wait=6)
shot("7-removed")
tap(find("Undo", wait=3))
time.sleep(2)
shot("8-undone")

# From Now Playing: the sheet and the messages show above it.
launch("player", wait=12)
tap(find("More"))
tap(find("Show in playlist"))
find("Done")
shot("9-player-sheet")
print("All taps worked.")
