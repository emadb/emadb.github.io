# Mosaic

Rebuild one sound out of fragments of another.

You give it two recordings. The **target** supplies the shape: rhythm, dynamics, contour. The **corpus** supplies the matter: breaking glass, rain, a whole song. Mosaic cuts both into fragments of around a tenth of a second, and for each moment of the target finds the piece of corpus that resembles it most. Say "aaah-ta-ta" over a corpus of glass and the glass says it back.

The technique is *concatenative synthesis*. Unlike a vocoder it filters and generates nothing: every sample you hear was read from the corpus recording.

## Running it

It needs a local server — the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/mosaic/>. No build step, no dependencies.

## Using it

**Open a corpus and a target**, with the buttons or by dropping a file on the map (corpus, up to 5 minutes) or on the timeline (target, up to 2 minutes). WAV files are used at their own sample rate; anything else the browser can decode works too. Stereo is mixed to mono.

**The map** shows every fragment of the corpus as a dot: dark to bright from left to right, pitched to noisy from bottom to top, larger when louder. Hover to hear them. A fragment's color is its place on the map, and the timeline above paints each tile in the color of the fragment that fills it, so you can read where a sound came from. Point at a tile to see its fragment; click the timeline to play from there.

**Draw a path** by dragging across the map, and the gesture becomes the sound, no target needed. Your timing is kept: linger somewhere and the sound lingers there. *Duration* stretches or squeezes the path afterwards. *Follow target* and *Follow path* switch between the two without losing either.

**Space** plays and stops. Settings can be changed while the mosaic plays, and you hear the difference at the same spot; turn on *Loop* to keep going.

## The controls

**Cut** is where fragments begin: on an *even grid*, or *at attacks*, which restarts the grid at every onset so a hit is never split in two. **Fragment size** trades detail for identity — small fragments follow the target closely, large ones stay recognizable as what they were.

**What counts as similar** weighs five measurements: *loudness*, *brightness* (spectral centroid), *noisiness* (spectral flatness and lack of periodicity), *pitch*, and *timbre* (the broad shape of the spectrum, as 12 cepstral coefficients). Turn all but one down to hear what it contributes.

**Compare** decides what the measurements are held against. *Relative* measures each recording against its own average and spread, so the target's brightest moment meets the corpus's brightest fragment even if one is a cello and the other is cutlery. *Absolute* compares actual values, which suits two recordings of the same kind of thing.

**Mirror** answers with the opposite: where the target is dark the mosaic is bright, where it is pitched the mosaic is noisy. Loudness is left alone, so the gesture survives.

**Continuity** charges for jumping around the corpus. At zero every tile is chosen on its own; higher up, longer stretches of the original recording come through intact. **Avoid repeats** charges for fragments used in the last second or so.

**Follow level** and **Follow pitch** say how far each fragment is bent toward the target: scaled in volume (by at most +18 dB) and resampled in pitch (by at most two octaves, and only when both sides have a clear pitch). At zero, fragments sound exactly as they were recorded. **Crossfade** is the overlap between neighboring tiles.

## Files

*Export WAV* writes 16-bit stereo at the corpus's sample rate, normalized to −1 dBFS: the same audio playback uses.

*Save Project* stores settings, the drawn path, and which recordings were used, as plain JSON. It does not contain the audio: on loading, you are asked for the recordings again, and warned if they are not the same ones. Nothing in the process is random, so the same recordings and settings always rebuild the same mosaic.

## Things to know

- **The corpus matters most.** A few seconds of uniform material leave little to choose from; half a minute or more of varied sound is a good start.
- **Speech does not stay intelligible.** Gesture and intonation come through, words rarely do.
- **Silence stays silent.** Where the target is more than 60 dB below its loudest fragment, no tile is placed.
- There is no undo. Clearing or redrawing a path replaces the old one.
