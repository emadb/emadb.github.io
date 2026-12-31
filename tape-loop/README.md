# Tape Loop

Run a loop through a tape machine and get it back warmer, fuller and a little dirty.

Tape does two things to a sound. It *warms* it: peaks are rounded off, the bass swells, the highs soften. And it *dirties* it: the pitch wavers, the level dips, there is hiss underneath. The two are set apart here, so that a loop can have one without the other.

## Running it

It needs a local server: the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/tape-loop/>. No build step, no dependencies.

## Using it

**Open a loop** with the button, or drop one anywhere on the page, up to 60 seconds. Pick a **machine** to start from, then change what you like.

**Tape** and **Original** switch between the two without stopping. They play at the same loudness, because the louder of two sounds always seems the better one. The *O* key does the same.

**Above** is the loop, orange after the tape and grey before it. **Below** is what the tape does along the way: the line is its pitch, and what hangs from the top is level lost. Click either to play from there. **Space** plays and stops.

Everything can be changed while it plays. The whole loop is made again at every change, so with long loops it takes a moment to hear it.

## The controls

**Drive** is how hot the tape is recorded. The more, the denser the sound and the softer its hits; the highs give way first, as on real tape. It adapts to the level of the file. **Body** is the bass bump of a playback head, around 80 Hz. **Highs** is how far up the tape reaches: slower and older tape loses more. The speed of the loop itself never changes.

**Wow** is slow drifting of the pitch, **Flutter** a fast trembling. Chords show them more than drums. **Hiss** is the noise of the tape. **Wear** brings out damaged spots, where the level drops and the highs go first, and makes the level uneven.

**Another tape** keeps the settings and moves the accidents: where the pitch drifts and where the damage is. Its number is next to the button: type it back in, with the same settings, and you get the same tape.

**Mix** blends the original back in. With *Wow* or *Flutter* up, that also gives a slow, chorus-like movement.

## Exporting

*Export WAV* writes exactly what you hear with *Tape* selected: same length, sample rate and channels as the file you opened, 24-bit. It still loops without a click, as long as the original did: drifts and hiss come round with the loop, and it starts as if the tape had already gone past once. Formats other than WAV are converted to 44.1 kHz when opened.

## Things to know

- If the result would clip, it is turned down, and so is the original while you compare. The amount is shown under *Mix*.
- Since it comes round with the loop, the hiss of a very short loop can be heard repeating.
- Settings are not saved between visits.
