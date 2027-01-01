# Changelog

All notable changes to Audetic Tapes are listed here, newest first.

**For fans:** Tapes keeps your shelf on your device (and, if you open a Locker, encrypted on your other devices). Updates never touch it.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Save a tape for offline. Tap **⤓ Save offline** on any tape or mix and it plays without a connection, even when the artist's site is down. Nothing downloads unless you ask, and the shelf's **On this device** panel shows what's saved and how much room it takes. Songs from a saved tape also play offline from your Library and your mixes.
- Evolution tapes. When an artist shares how a song grew (Audetic Takes v0.5), collect its Evolution tape: every take from TK 01 to the released one, with the artist's notes. Your Inbox tells you when a new take appears.
- In the Android app, Tapes keeps playing with the screen off and shows its controls on the lock screen, in the notification and on Bluetooth headphones and car stereos: play, pause, seek, next and previous.
- Explore shows each artist's tagline, which artists list each other back, and which ones it couldn't reach.

### Changed

- Explore reads only each artist's front page (their Open Doors manifest) to walk the webring, so it opens faster and asks less of every artist's site. Artists on older Audetic Takes versions still show up, read from their catalog.
- Explore and artist pages call the artists an artist lists **Friends** (Audetic Takes v0.5). Friends on a private network are skipped, so a list can't point your phone at devices on your own network.

### Fixed

- After one visit in a browser, Tapes opens with no connection. It used to need a second visit.
- Pausing or skipping a song while it's still loading no longer says it couldn't be played, and ⏮ no longer freezes the seek bar.
- Shelf changes and saved songs keep working when a phone drops the app's storage in the background, instead of failing until you restart it.
- Mix, collect and Locker links open in the app when it's installed, including the link that launched it.
- Tapes stays smooth while a song plays: the page behind the player is no longer redrawn several times a second.
- A saved song starts on the first tap in Safari, and the song before it stops right away instead of playing on while the saved one loads.
- A new version of Tapes that only half arrives on a bad connection no longer leaves you with a blank page offline; the version you had keeps opening. Old versions' files are cleared out to leave room for saved songs.
- Explore keeps reading when you follow an artist from it, still finds an artist's friends when their catalog can't be read, and never reads more than 40 sites, however long a friends list is.
- An artist's site still opens when part of its band page (bio, links or photo) can't be read.
- Saving a tape no longer keeps a web page an artist's site sent in place of a song.
- Screen readers hear when a tape has been saved, when a song can't be played, which song is playing and what the shelf's ⤓ mark means. The Save offline button keeps keyboard focus as it changes, small status text is darker, and the small offline buttons are easier to tap.
- In the Android app: a link that opened the app is opened once, not twice; the next song starts with the screen off even when the phone is about to sleep; and a song can't be left playing with no player showing after Android rebuilds the screen.
- Cancelling a save, or removing a tape while it's still saving, stops the song that was downloading instead of letting it finish.
- Songs left behind by a save that was cut short (the app closed or crashed partway) are cleared out the next time Tapes opens, so they stop taking up room.
- When an artist adds songs to a tape you saved, the tape says how many aren't saved yet and offers **⤓ Save N new**, which downloads only those. It used to say Offline while the new songs needed a connection. Songs the artist took off the tape are let go.
- The player says **buffering** when a stream stalls on a bad connection, instead of looking like it's playing.
- On the seek bar, the arrow keys move 5 seconds and Page Up and Page Down 30. One press used to move a fraction of a second.
- Artist, song and mix names written right to left (Hebrew, Arabic) no longer pull the numbers and dates beside them out of order.
- An artist's page counts "1 album" and "1 single" instead of "1 albums", and screen readers no longer hear "by Mixed by" on a mix's spine.

## [0.2.1] - 2026-12-26

### Fixed

- Small fixes and improvements behind the scenes.

## [0.2.0] - 2026-12-26

### Added

- Audetic Tapes, one app for every Audetic Takes artist. Follow an artist by pasting their site's address, or tap **+ Tapes** on their page. Their music still streams from their own site; Tapes never hosts or copies it.
- Your Shelf: the artists you follow, the songs you've saved with ♥, the albums and singles you've collected as cassette tapes with their own J-cards, and the mixes you've made. It opens without a connection.
- Mixtapes across artists. Build one from your saved songs and share it as a link or a QR code. Whoever opens it can play it, collect it, or make their own copy, which remembers who passed it on.
- An Inbox of what's new from the artists you follow, and Explore, which shows you the artists your artists recommend, and theirs.
- The Locker: your shelf on all your devices, end-to-end encrypted. Unlock it with Face ID, Touch ID or your phone's passkey, pair a new device by scanning a code, and print a Locker card to recover it. Nobody else can read your shelf, including us.
- Install Tapes from your browser to your home screen, and open mix and collect links straight in the app.
