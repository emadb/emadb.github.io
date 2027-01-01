# Offspring

Load a drum loop and breed it. It has eight children; listen, pick the one you like, and it has eight of its own.

The loop is cut into its hits, and the hits are played back in another order, on the loop's own grid and with its own swing. Every sound comes from the loop. What changes from one generation to the next is small, what changes over ten of them is not, and you get there by ear.

## Running it

It needs a local server — the app is ES modules, which browsers refuse to load over `file://`.

```sh
python3 -m http.server 8741
```

Run it from the repository root, then open <http://127.0.0.1:8741/offspring/>. No build step, no dependencies.

## Using it

**Open a loop** with the button, or drop one anywhere on the page: up to 30 seconds, cut to a whole number of beats. Offspring guesses the number of beats from its length; correct that if the tempo shown is wrong, because everything happens on that grid.

**Check the hits.** Under the waveform, each one is marked as a hat, a snare or a kick. When nothing plays, click a hit to hear it. Lower *Sensitivity* if the loop is cut too finely, raise it if hits are missed: quiet ones, or ones over a sound that is still ringing, and if a hit was taken for the wrong drum, click the right row under it. Once a child has been bred, all this is settled; to change it, choose the loop among the ancestors and breed it again.

**Listen to the children** by clicking them, or with the keys 1 to 8. While one plays, another takes over on the spot, without losing the beat; 0 goes back to the parent. They are ordered by how much of the parent they change. In the pictures, what is new is bright, what was inherited is dim, and a colored outline is left where a hit went away. A grey frame is silence.

**Breed** the one you chose with the button, a double click or Enter. It joins the ancestors and has eight children. Choose an ancestor and breed it to start again from there: the generations after it are dropped.

**Space** plays and stops. Changing a setting changes the eight children at once, also while one plays. With the same parent, the same settings and the same number, the children are always the same; *Other Children* changes the number.

**Export WAV** writes what is chosen: as long as the original, and looping without a click. **Export Line** writes all the ancestors one after the other, from the loop to the last parent, each played as many times as you say — a rhythm that evolves, up to 5 minutes long. Files are 24-bit. A WAV keeps its sample rate; other formats are converted to 44.1 kHz when opened.

## The controls

**Loyalty** is how many mutations separate a child from its parent. At 100% there are one or two. It also protects what holds a rhythm together, the more the higher it is: first of all the kick on the first beat of a bar, then snares on the beat.

**Keep as they are** locks kicks, snares or hats: no mutation moves, tunes, reverses, adds, removes or covers one. A new hit right after a long one can still cut its end short, because only one sounds at a time.

**Mutations** are chosen in proportion to their sliders. At 0% one is never used.

| Mutation | What it does |
|---|---|
| Moves | copies a hit elsewhere, shifts it by up to three sixteenths, or copies a run of up to a beat; copies come from the parent or from the loop, so lost hits can return |
| Ghosts | adds a quiet hit, usually a snare, off the beat; where there is no room it takes the place of another |
| Rolls | repeats a hit fast, over a sixteenth or two, getting louder or softer and, with *Pitch* up, sometimes climbing or falling |
| Gaps | takes a hit away: the one before rings on, or there is silence |
| Reverses | plays a hit backwards, or the next one, as a run-up to it |
| Pitch | tunes a hit by up to an octave |

A pattern only takes so many rolls, ghosts, silences, reverses and tuned hits. Past that, one goes before another comes, so it does not fill up with them over the generations.

## Things to know

- A kick and a hat played together are one hit. They are not separated, and count as the kick.
- New hits follow the swing of the loop, triplet shuffles included, as far as its own hits show it.
- Only one hit sounds at a time. Dry loops work best: where there is a lot of reverb, you hear it being cut.
- A hit that has to last longer than it did rings on by running back and forth over its end.
- Nothing is saved between visits.
