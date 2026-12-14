"""Screenshots of Tidepool against the dev mock.

    python3 dev/scripts/screens.py [out_dir]

Needs the mock (dev/mock/server.mjs) and the server (dev/mock.env) running on :9400 / :8433.
"""
import os
import sys
import time
from playwright.sync_api import sync_playwright

BASE = os.environ.get("TIDEPOOL_URL", "http://localhost:8433")
OUT = sys.argv[1] if len(sys.argv) > 1 else "/tmp/tp-shots"
os.makedirs(OUT, exist_ok=True)
CHROME = "/usr/bin/google-chrome"
errors = []


def login(page, user="sarah"):
    page.goto(BASE + "/")
    page.wait_for_selector("text=Sign in")
    page.fill("input[autocomplete=username]", user)
    page.fill("input[type=password]", "tidepool")
    page.click("button[type=submit]")
    page.locator("nav[aria-label=Main]:visible").first.wait_for(timeout=15000)


def settle(page, ms=900):
    page.wait_for_load_state("networkidle")
    page.wait_for_timeout(ms)


def shoot(page, name, full=False):
    page.screenshot(path=f"{OUT}/{name}.png", full_page=full)
    print("shot", name)


def watch(page, tag):
    page.on("console", lambda m: m.type in ("error", "warning") and errors.append(f"[{tag}] {m.type}: {m.text}"))
    page.on("pageerror", lambda e: errors.append(f"[{tag}] pageerror: {e}"))


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, args=["--autoplay-policy=no-user-gesture-required"])

    # ---------- phone
    phone = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=3,
        is_mobile=True,
        has_touch=True,
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
        color_scheme="dark",
    )
    page = phone.new_page()
    watch(page, "phone")
    page.goto(BASE + "/")
    page.wait_for_selector("text=Sign in")
    settle(page, 400)
    shoot(page, "phone-login")
    login(page)
    # wait for finds
    for _ in range(30):
        if page.locator("text=washed up for you").count():
            break
        time.sleep(1)
        page.reload()
    settle(page, 1800)
    shoot(page, "phone-home")
    page.goto(BASE + "/today")
    settle(page, 1800)
    shoot(page, "phone-today")
    shoot(page, "phone-today-full", full=True)

    page.goto(BASE + "/discover")
    settle(page, 1500)
    shoot(page, "phone-discover")
    page.click("button[aria-label='Start listening']")
    page.wait_for_timeout(1500)
    shoot(page, "phone-discover-playing")
    page.keyboard.press("Escape")

    page.goto(BASE + "/library/albums")
    settle(page, 1200)
    page.locator("a[href^='/library/album/']").first.click()
    settle(page, 1500)
    page.get_by_role("button", name="Play", exact=True).first.click()
    page.wait_for_timeout(1500)
    shoot(page, "phone-album")
    page.locator("button[aria-label='Open the player']:visible").first.click()
    page.wait_for_timeout(1200)
    shoot(page, "phone-player")
    page.get_by_role("button", name="Play on", exact=True).last.click()
    page.wait_for_timeout(1000)
    shoot(page, "phone-play-on")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.keyboard.press("Escape")
    page.wait_for_timeout(600)

    page.goto(BASE + "/album/48000002")
    settle(page, 1500)
    shoot(page, "phone-tidal-album")

    page.goto(BASE + "/artist/3500001")
    settle(page, 1500)
    shoot(page, "phone-artist")

    page.goto(BASE + "/search?q=tides")
    settle(page, 1500)
    shoot(page, "phone-search")

    page.goto(BASE + "/library")
    settle(page, 1000)
    shoot(page, "phone-library")

    page.goto(BASE + "/downloads")
    settle(page, 1000)
    shoot(page, "phone-downloads")

    page.goto(BASE + "/settings")
    settle(page, 1000)
    shoot(page, "phone-settings")

    phone.close()

    # ---------- desktop
    desk = browser.new_context(viewport={"width": 1440, "height": 900}, device_scale_factor=2, color_scheme="dark")
    page = desk.new_page()
    watch(page, "desktop")
    login(page)
    settle(page, 2000)
    page.get_by_role("button", name="Play", exact=True).first.click()
    page.wait_for_timeout(2000)
    shoot(page, "desktop-home")
    page.goto(BASE + "/library/albums")
    settle(page, 1200)
    page.locator("a[href^='/library/album/']").nth(1).click()
    settle(page, 1500)
    shoot(page, "desktop-album")
    page.locator("a[href^='/library/artist/']").first.click()
    settle(page, 1500)
    shoot(page, "desktop-artist")
    page.goto(BASE + "/today")
    settle(page, 1500)
    shoot(page, "desktop-today")
    page.goto(BASE + "/discover")
    settle(page, 1500)
    shoot(page, "desktop-discover")
    page.goto(BASE + "/search?q=marigold")
    settle(page, 1500)
    shoot(page, "desktop-search")
    page.goto(BASE + "/library/smart/new")
    settle(page, 800)
    if page.get_by_role("button", name="Hide panel").count():
        page.get_by_role("button", name="Hide panel").click()
    page.get_by_text("Most played lately").click()
    settle(page, 2500)
    shoot(page, "desktop-smart")
    page.goto(BASE + "/family")
    settle(page, 1500)
    shoot(page, "desktop-family")
    page.goto(BASE + "/radio")
    settle(page, 1500)
    shoot(page, "desktop-radio")
    desk.close()

    # ---------- light theme phone
    light = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True, color_scheme="light")
    page = light.new_page()
    watch(page, "light")
    login(page)
    settle(page, 1800)
    shoot(page, "phone-home-light")
    light.close()
    browser.close()

print("\n".join(errors) if errors else "no console errors")
