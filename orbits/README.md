# Orbits

A drone is a sound that is held instead of played: no melody, no beat, only a tone that keeps slowly changing from inside. Holding a note is easy. Keeping it alive for ten minutes is the hard part.

Here the drone is a small solar system. Every planet is a held note going around the root, louder as it passes near you and softer as it leaves. Each has a year of its own, so they keep meeting in new combinations. Nothing is recorded or loaded; open the page and press *Play*.

## Running it

It needs a local server: the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/orbits/>. No build step, no dependencies.

## Using it

**The system** is seen from above, and you are at the bottom of it. Drag a planet to another orbit to change its interval, or around its orbit to change when it comes near. Double-click an empty place to add a planet, up to eight. With the keyboard, the arrows move the selected planet and *Delete* removes it.

**The timeline** shows the whole piece in advance: a lane per planet, as thick as the planet is loud. A rose line under a lane marks where that planet beats with another: they are close, and have a tone in common. Click to go there.

**New System** invents another set of planets and leaves the rest as it is. *Undo* brings back the previous one.

**Start Here** makes the present moment the beginning of the piece, for when it has drifted somewhere good.

**Space** plays and pauses. Everything can be changed while it plays.

## The controls

**Planet.** *Matter* is what it is made of: a *pure tone*; *harmonics*, a string of overtones that come and go one by one; or *breath*, noise narrowed down to a pitch. *Size* is loudness. *Year* is how long it takes to go around; *Backwards* sends it the other way.

**Tuning.** *Harmony* decides which interval each orbit stands for. *Pure* intervals are exact ratios, so the notes fuse and hold still. *Tempered* ones are those of a piano, slightly off, and never stop beating. The *Sun* is the root, always there at the same loudness.

**Motion.** *Slowness* multiplies every year. *Depth* is how much planets fade as they move away: at zero they stay equally loud. *Friction* is how far neighbors push each other out of tune, up to 25 cents each. Two planets on the same orbit beat slowly as they approach and faster as they touch. Breath has no tone to beat with, and pure tones only beat on the same orbit.

**Tone.** *Brightness* brings up the overtones, most of all in planets that are near. *Drive* saturates the whole. *Space* is a long reverb, from 1.5 to 14 seconds. Its walls drift slightly, so held notes shimmer in it rather than ring; the more space, the more they do.

## Exporting

The file is a 48 kHz, 24-bit stereo WAV, from 10 seconds to 15 minutes long. It is made faster than real time.

**Seamless loop** ends exactly where it begins, with no crossfade. Every orbit is adjusted to go around a whole number of times (a different number for planets that would otherwise circle in step, where that is a small change), every note is retuned by less than a tenth of a hertz so that it completes its last cycle, and the reverb at the start is the one left ringing by the end. The line under *Year* shows the adjusted value. In a short loop a slow planet still goes around once, so slow movement needs a long duration.

**Fade in and out** leaves the years alone.

## Things to know

- Fuller systems are turned down so that they do not clip, and loud peaks are rounded off rather than cut.
- The file is what you hear. After an edit while playing, the notes take about a second and a half to line up the way they will in the file.
- Planets keep their place when you change a year or the slowness while playing, so what changes is where they started.
- Settings are not kept between visits. *Save Project* writes them to a file.
