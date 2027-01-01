# Marble

Dense textures with a pitch, sculpted out of white noise.

White noise holds every frequency at once. Take away everything but thin strips around the harmonics of a note, and the note is what you hear: it was in the block all along. How thin the strips are decides how much is note and how much is still noise. Since every strip comes from its own part of the noise, no two move alike, and a few hundred of them make a sound that is dense but not frozen.

## Running it

It needs a local server: the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/marble/>. No build step, no dependencies.

## Using it

Press **Play** (or *Space*), pick something to **start from**, then change what you like while it plays. The whole texture is made again at every change, so the sound follows with a short delay, longer for longer textures.

The picture is the spectrum: low frequencies on the left, high on the right. The shadow is the uncut block, the bright part what is left of it. The small triangles are the notes of the chord. **Drag** on it to carve by hand: down to carve, up to put back, right to brighten, left to darken.

## The controls

**Root** and **Chord** choose the notes. Intervals are pure, so that harmonics shared by several notes fuse. **Stretch** pulls all the harmonics apart or pushes them together, and the notes with them: a little is a bell, a lot is scrap metal.

**Carve** goes from the raw block to hairline strips: wind, then breath, then voices and strings, then glass. **Grain** is how much coarser the strips get towards the highs. **Dust** leaves some noise between them. **Stillness** holds each harmonic steady; at zero they ebb and flow like the noise they were cut from, slowly if they are thin. Wide strips are not affected.

**Color** goes from dark to bright. **Voice** adds the resonances of a mouth, and **Vowel** shapes it. **Heat** saturates the result: harmonics mix and make new ones, so this is the one control that adds instead of taking away. **Width** is how different left and right are. Everything below 120 Hz stays in the middle, and it opens up gradually to 400 Hz.

**Another Block** keeps the settings and starts from different noise. Its number is next to the button: type it back in to get the same block. Another **Length** is another block too, and longer ones allow thinner strips.

## Keeping a texture

*Export WAV* writes what you hear: stereo, 48 kHz, 24-bit, and a loop without a seam.

All settings are in the address of the page. Bookmark it, or send it to someone, to get back the same texture.

## How it works

The noise is made as a spectrum: a random number for every frequency that fits the loop a whole number of times. Carving scales those numbers, and one inverse Fourier transform turns them into sound, which therefore loops by construction. That is also why the lengths are what they are: powers of two, in samples. *Stillness* evens out each strip on its own before that, and *Heat* saturates the finished sound; both treat the loop as a circle, so it still has no seam.

Every texture is brought to the same loudness (-18 LUFS, or less if its peaks would pass -1 dB), so that settings can be compared.
