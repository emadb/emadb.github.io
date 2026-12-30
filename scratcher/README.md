# Scratcher

Load a loop, get back a loop of someone scratching it.

A scratch is two hands. One moves the record, and so decides where in the sound the needle is and how fast it passes: forward, backward, stopped. The other works the crossfader, and decides when any of it is heard. Scratcher writes those two movements as a phrase of real DJ gestures, in time with the loop, and reads the recording along them. Nothing is synthesized.

## Running it

It needs a local server — the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/scratcher/>. No build step, no dependencies.

## Using it

**Open a loop** with the button, or drop one anywhere on the page: up to 30 seconds, cut to a whole number of beats. Scratcher guesses how many beats it *lasts* from its length; correct that if the tempo shown is wrong, because the phrase is written to that grid.

**Choose the sound.** The blue flag on the waveform is the point the hand always returns to, and the shaded stretch is how much of the sound it can reach. Scratcher starts from the hit with the most bite. Click or drag to move the flag — it snaps to nearby hits, marked by triangles — or step through the hits with *Previous* and *Next*. Voices, brass and snares scratch better than kicks.

**New phrase** writes another one. Its number is next to the button: type a number back in, with the same settings, and you get the same phrase.

**Below the loop** is what the hands are doing. The line is the record: rising is a push forward, falling is a pull back, flat is a stop. It is blue where the sound gets through and grey where the fader hides it; the strip at the bottom is the fader itself. Click anywhere to play from there. While it plays, the white line on the loop is the needle.

**Space** plays and stops. Everything can be changed while it plays.

**Scratch only** and **Over the beat** choose what you hear, and *Export WAV* writes exactly that: the scratch alone to drop into a DAW, or the scratch with the original loop running under it. Either way the file is as long as the original and loops without a click. A WAV keeps its sample rate; other formats are converted to 44.1 kHz when opened.

## The controls

**Speed** is how fast the record moves at the middle of a stroke, as a multiple of normal playback, so it is also how far the pitch jumps. **Reach** is the most sound a stroke covers. The two meet the clock: when a gesture has no time to cover its reach at the given speed, the hand turns around early, as a real one would. **Snap** is how quickly the hand gets up to speed and stops again: low is rubbery, with the pitch gliding; high is tight and dry. **Cuts** is how many times the fader interrupts each stroke, in the two gestures that use it, transformer and flare.

**Density** is the basic length of a gesture. Now and then two are joined into a longer one. **Space** is how often the hands rest. **Variation** is how freely the repeats of the opening motif depart from it: at zero the phrase repeats exactly.

**Style** sets the mix of gestures, which can then be adjusted one by one:

| Gesture | Record | Fader |
|---|---|---|
| Baby | forward and back | open |
| Stab | forward and back | shut on the way back |
| Chirp | forward and back | shut around the turn |
| Transformer | a slow drag, repeated if the reach is short | chopped into pulses |
| Flare | forward and back | quick clicks shut inside each stroke |
| Tear | forward in two or three pushes, then back | open |
| Scribble | a fast tremble on the spot | open |

Gestures that need time to be recognized, like the transformer, are chosen less often in short slots.

## Things to know

- As the record slows to a stop the sound fades, as it does with a real cartridge, which responds to movement.
- If the scratch and the beat together would clip, both are turned down by the same amount.
- Settings are not saved between visits.
