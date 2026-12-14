# Play on speakers, Chromecasts and AirPlay

Tidepool can send the music to another device from the web player and from the iPhone and Android apps. Open the player and tap **Play on** (the speaker icon) to pick where it plays. The queue, the controls, the lock screen and Up next all keep working; they just steer the other device.

<img src="screenshots/phone-play-on.png" width="300" alt="The Play on sheet with a Denon receiver">

| | Web | iPhone | Android |
|---|---|---|---|
| Speakers (UPnP/DLNA: Denon, Marantz, Yamaha, many TVs and streamers) | ✓ | ✓ | ✓ |
| Google Cast (Chromecast, Nest, TVs and receivers with Chromecast built in) | Chrome and Edge | ✓ | ✓ |
| AirPlay (HomePod, Apple TV, AirPlay receivers) | Safari | ✓ | ✗ (see below) |

## Speakers (UPnP / DLNA)

Speakers are shared by the household and set up once by an admin.

1. In Tidepool on the web, open **Admin → Speakers**.
2. Type the speaker's IP address and press **Add**, or press **Find** to look for speakers on the network.
3. Give it a friendly name if you like ("Living Room").

Then anyone can pick it under **Play on**.

**How it works.** Tidepool's server plays to the speaker, not your phone: it sends each song with a signed link (valid for a day), lines up the next one so songs flow without a gap, and counts plays in Navidrome. The music keeps going when your phone is locked, asleep or leaves the house. If someone else starts playing to the same speaker, you'll see their name next to it.

**Formats.** By default a speaker gets the original file when it says it can play that format, and MP3 320 for anything else. If a speaker struggles with FLAC or high-res files, set its format to **Always MP3 320** in Admin → Speakers.

### Denon and Marantz (HEOS) receivers

- On the receiver, set **Network Control** (Setup → Network) to **Always On**. Otherwise the receiver can't be woken up over the network.
- Add it by IP address. Tidepool finds the receiver's player on port 60006 (HEOS models) or 8080 (older models) by itself.
- When the receiver is in standby, the first song takes 10 to 20 seconds to start while it wakes up and switches input. Tidepool waits and retries; you don't need to do anything.
- Find the IP address in the HEOS app (Settings → My Devices → the receiver → Advanced) or in your router.

### When Find doesn't find anything

Finding speakers uses multicast, which doesn't cross Docker's default bridge network. Either add speakers by IP address (that always works), or run the container with host networking.

### When the speaker can't reach Tidepool

The speaker fetches the music from Tidepool itself, so it needs an address for Tidepool that works on your home network. Tidepool picks one automatically (the server's address on the speaker's network). If that's wrong, for example because Tidepool runs in Docker, set **Address speakers use to reach Tidepool** in Admin → Speakers, like `http://192.168.1.10:8433`.

## Google Cast

Google Cast devices show up under **Play on** by themselves when they're on the same Wi-Fi. They play through Google's standard media receiver and fetch the music from Tidepool with a signed link, so they also need to reach Tidepool's home network address (see above).

On the web, Google Cast works in Chrome and Edge. The iPhone asks for permission to find devices on your local network the first time.

## AirPlay

- **Safari** (Mac, iPhone, iPad): pick an AirPlay device under **Play on**. While AirPlay is on, gapless playback is paused in the browser, because Safari only sends one audio stream to AirPlay.
- **iPhone app**: **Play on → AirPlay and Bluetooth** opens the system picker.
- **Android: not supported.** Android has no AirPlay sending built in, Apple doesn't publish AirPlay 2 for other systems, and the apps that do it rely on reverse-engineered AirPlay 1 that breaks with many current speakers. Most AirPlay receivers, Denon included, also speak UPnP/DLNA, so add them under Speakers and Android can play to them through Tidepool.

## Limits

- Discover previews can't be cast; only songs in your library are sent.
- Shuffle and repeat aren't available while playing on a speaker or Chromecast. A shuffled queue keeps its shuffled order.
- Volume on a speaker is the speaker's own volume.
- Tested so far against a simulated Denon renderer, not yet a real receiver, a real Chromecast, or Safari's AirPlay.
