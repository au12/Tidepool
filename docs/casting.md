# Play on speakers, Chromecasts and AirPlay

Tidepool can send the music to another device from the web player and from the iPhone, Android and Mac apps. Open the player and tap **Play on** (the speaker icon) to pick where it plays. The queue, the controls, the lock screen and Up next all keep working; they just steer the other device.

There's nothing to set up: no IP addresses to type and no server settings. Speakers show up by themselves.

<img src="screenshots/phone-play-on.png" width="300" alt="The Play on sheet with a Denon receiver">

| | Web | iPhone | Mac | Android |
|---|---|---|---|---|
| Speakers (UPnP/DLNA: Denon, Marantz, Yamaha, many TVs and streamers) | ✓ | ✓ | ✓ | ✓ |
| Google Cast (Chromecast, Nest, TVs and receivers with Chromecast built in) | Chrome and Edge | ✓ | | ✓ |
| AirPlay | Safari | ✓ | ✓ | ✓ (AirPlay 1 receivers, see below) |

## Speakers (UPnP / DLNA)

**Finding them.** When you open Play on, the app searches the Wi-Fi it's on, the way apps like Tempus do. The server searches too (every ten minutes and whenever a Play on list opens). Every speaker the apps find on the home network is added for the whole household, so it also shows up on the web, where browsers aren't allowed to search the network themselves.

**Who plays the music.** Tidepool decides on its own:

- **The server plays it** when the server can reach the speaker, which is normally the case at home. The music keeps going when your phone is locked, asleep or leaves the house. If someone else starts playing to the same speaker, you'll see their name next to it.
- **Your phone (or Mac) plays it** when the server can't reach the speaker: at a friend's house, in a hotel, or a speaker the server can't see. These show "from this phone" in the list. Tidepool still serves the music with a signed link on the address your phone uses, so it works from anywhere, but your phone has to stay on that Wi-Fi.

You don't mark your home Wi-Fi anywhere; Tidepool checks whether the server can reach the speaker.

**The address speakers fetch music from.** A speaker downloads each song from Tidepool itself, so it needs an address it can open. Tidepool works this out by itself: an address on the speaker's network, or the address your apps use at home (it learns it from them, or uses the home address from Admin if you set one). **Address speakers use to reach Tidepool** in Admin → Speakers is still there as an override, but you shouldn't need it.

**Formats.** By default a speaker gets the original file when it says it can play that format, and MP3 320 for anything else. If a speaker struggles with FLAC or high-res files, set its format to **Always MP3 320** in Admin → Speakers. Tidepool names each format the way the speaker itself does (for example `audio/x-flac`), which some receivers are picky about.

### Denon and Marantz (HEOS) receivers

- On the receiver, set **Network Control** (Setup → Network) to **Always On**. Otherwise the receiver can't be woken up over the network.
- When the receiver is in standby, the first song takes 10 to 20 seconds to start while it wakes up and switches input. Tidepool waits and retries; you don't need to do anything.
- Tidepool can switch the receiver to standby when you stop (Admin → Speakers, **When casting stops**).

## Google Cast

Google Cast devices show up under **Play on** by themselves when they're on the same Wi-Fi. They play through Google's standard media receiver and fetch the music from Tidepool with a signed link.

On the web, Google Cast works in Chrome and Edge. The iPhone asks for permission to find devices on your local network the first time.

## AirPlay

- **Safari** (Mac, iPhone, iPad): pick an AirPlay device under **Play on**. While AirPlay is on, gapless playback is paused in the browser, because Safari only sends one audio stream to AirPlay.
- **iPhone app**: **Play on → AirPlay and Bluetooth** opens the system picker. **Mac app**: the AirPlay button.
- **Android app**: AirPlay receivers show up under **Play on** like any other speaker. Tidepool plays the song on the phone (muted) and sends the sound to the receiver over AirPlay 1, using the open-source sender from [Lampan](https://github.com/obegron/lampan) (MIT). This works with receivers that still accept the original AirPlay: most AV receivers and TVs, Sonos, IKEA Symfonisk and AirPort Express. HomePods and other speakers that only accept AirPlay 2 need a time-sync method (PTP on privileged ports) that ordinary Android apps can't use, so they're listed but can't be picked. A receiver that also speaks DLNA (a Denon, say) is listed once, as a speaker. Like on an iPhone, the receiver plays about two seconds behind the phone, and the phone has to stay on the Wi-Fi.

## Limits

- Discover previews can't be cast; only songs in your library are sent.
- Shuffle and repeat aren't available while playing on a speaker or Chromecast. A shuffled queue keeps its shuffled order.
- Volume on a speaker is the speaker's own volume.
- When your phone plays to a speaker itself (away from home), the iPhone doesn't count those plays in Navidrome yet; Android does.
- Tested against a simulated Denon renderer, not yet a real receiver, a real Chromecast, Safari's AirPlay or Android AirPlay with real speakers.
