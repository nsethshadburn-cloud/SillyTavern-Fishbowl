# Fishbowl

A phone-first interface for SillyTavern, laid out like the chat apps people already know: a list of your chats, one clean conversation, and a single menu for everything else. Light blue accents, soft dark greys, smooth motion.

SillyTavern's own chat, message box and settings stay in the page underneath, so your other add-ons keep working. Fishbowl puts a new frame around them. Turn it off and stock SillyTavern is back.

## What changes

- **The row of icons across the top is gone.** In its place is a slim header: back, who you are talking to, who you are speaking as, a mute switch, and one menu button.
- **A home screen with your chats.** Each character you have talked to, newest first, with the last line and the time. *All characters* lists everyone. The clock button on a row shows earlier chats with that character and starts a new one.
- **One menu for the rest.** Characters, Personas, Model settings, Connection, Prompt format, Lorebooks, Backgrounds, App settings and Add-ons each open as a full page with a back button and a plain name.
- **Speak as.** The mask button lists your personas. Tap one to switch.
- **Mute.** The speaker button silences the voice at once. See below.
- **Messages as bubbles.** Theirs on the left with a picture, yours on the right. Spoken lines in light blue. Swipe buttons sit under the newest reply, large and out of the way of the text.
- **Your background stays.** The picture you chose in SillyTavern is still behind the chat, softened so the text is easy to read. The home screen and menus are plain dark grey.

## Its own icon and loading screen

- **Icon.** The browser tab and the home-screen icon become a light blue chip-and-spark mark. If SillyTavern is already on your home screen, remove it and add it again to get the new icon.
- **Loading screen.** The red logo and spinning gear are replaced by the same mark, with light running along its circuit lines, and a slim progress bar.
- **How early it shows.** An add-on only starts near the end of loading, so Fishbowl also keeps one line at the top of SillyTavern's Custom CSS (User Settings). SillyTavern applies that the moment your settings load, which covers almost the whole loading screen. For the very first frame as well, add this line to `public/css/user.css` on the server: `@import url("/scripts/extensions/third-party/SillyTavern-Fishbowl/splash.css");`
- **Off switch.** Untick *Use the Fishbowl icon and loading screen* in the Fishbowl section of the Extensions panel. The Custom CSS line is removed with it.

## Built for a phone

- Every button you tap often is at least 40 pixels across, with space around it.
- Message tools are small and dim; the things you use every turn (send, swipe, stop) are big.
- Dialogs have one filled button, the safe one. Delete and other risky choices are never the filled button.
- Text boxes use 16 pixel type, so phones do not zoom in when you tap them.
- On a wide screen the chat list becomes a sidebar and the chat sits in a centred column.

## The mute switch

Tap the speaker in the header and the voice stops now. Whatever was queued is thrown away, so nothing starts talking when you unmute. The voice comes back with the next reply after you unmute. The switch is remembered on that device.

It works with:

- **SillyTavern's built-in TTS**: playback is stopped, its queue is cleared, and it is kept off while muted.
- **Goldfish Therapy's voice** (0.5.2 or newer): the request that was with the voice server is cancelled too.
- **Any other add-on that listens.** While muted, `localStorage.stVoiceMuted` is `'1'`, and a `st-voice-mute` event fires on `window` with `detail.muted` whenever it changes.

## Install

In SillyTavern: Extensions, then Install extension, then paste

```
https://github.com/nsethshadburn-cloud/SillyTavern-Fishbowl
```

To update later, press the update button next to it in the Extensions list and refresh the page. Fishbowl always loads its newest files after an update, even behind a caching proxy.

If you use another theme add-on (Moonlit Echoes, for example), turn that one off. Two themes restyle the same things and fight each other.

## Turning it off and on

- **Off:** Menu, then *Classic SillyTavern look*.
- **On again:** Extensions panel, the *Fishbowl* section, tick *Use the Fishbowl interface*.

The same section has *Soften the background behind the chat*.

## When a reply gets stuck

SillyTavern ends every reply with a couple of calls to the server and waits for them with no time limit, and its Stop button cannot cancel them. On a phone the connection can go quiet without reporting an error, and then the chat stays locked: the reply is all there, but you cannot send or swipe. Fishbowl watches for this:

- If you press Stop and the chat is still locked a few seconds later, it is unlocked for you.
- If a reply started arriving and then nothing came for 45 seconds, it is stopped and unlocked.
- Menu, then *Unstick the chat*, does the same by hand at any time.

What had arrived of the reply is kept, and you get a short notice saying it happened.

Fishbowl also switches off SillyTavern's *token count per message* while it is on. SillyTavern holds every finished reply until that count comes back from the server, just to print a small number that Fishbowl hides anyway. With it off, replies unlock the moment they finish. Going back to the classic look switches it on again if it was on before.

## What it does not do

- It does not redesign what is inside SillyTavern's settings pages. They get the new colours, rounder controls and a back bar, but their contents are SillyTavern's.
- Group chats open from the list, but their earlier chats are picked from SillyTavern's own chat list (the menu by the message box).
- It does not change how replies are generated. It is only the frame.
