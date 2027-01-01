# Orbits, the plugin

[Orbits](../orbits) as an instrument for Ableton Live and other hosts: VST3 on
macOS and Windows, and Audio Unit on macOS.

## Install

GitHub builds the plugins whenever they change. Signed in to GitHub, open the
latest run of *Orbits plugin* under the
[Actions](https://github.com/emadb/emadb.github.io/actions/workflows/orbits-vst.yml)
tab, and download the one for your system from *Artifacts*. Artifacts last 90
days; *Run workflow* makes new ones.

**macOS** 11 or later. Unzip it, and the zip inside it, then copy the plugins to:

- `Orbits.vst3`: `~/Library/Audio/Plug-Ins/VST3`
- `Orbits.component`: `~/Library/Audio/Plug-Ins/Components`

They are not signed by a registered developer, so macOS blocks them until you
say that you trust them:

```sh
xattr -dr com.apple.quarantine ~/Library/Audio/Plug-Ins/VST3/Orbits.vst3 ~/Library/Audio/Plug-Ins/Components/Orbits.component
```

**Windows.** Unzip it and copy the `Orbits.vst3` folder to
`C:\Program Files\Common Files\VST3`. The window needs the WebView2 Runtime,
which Windows 11 already has.

In Live, turn on *Use VST3 Plug-In System Folders* under Settings > Plug-Ins,
and rescan. One of the two formats is enough.

## Play

Put Orbits on a MIDI track.

- **Notes start and stop it.** The latest note held is the root, and all the
  planets are tuned to it. *Fade in and out* is how long it takes to come and
  go; after that the reverb rings out. Velocity does nothing.
- **Play** in the window makes it sound without a note, for as long as you like.
- **While the song plays, the planets follow it**: at the same point of the song
  they are always in the same place. When it is stopped they go at their own
  pace, and a click on the timeline moves them.
- **Ending** is either *None*, and the orbits never repeat as a whole, or
  *Seamless loop*, and everything comes round after the time set in *Timeline*.
- Sun, friction, depth, brightness, drive, space and volume can be automated.
- Everything is saved with the Live set except *Play*, so that a set never starts
  to sound as it opens. *Save Project* and *Load Project*
  exchange files with the web page. A piece that fades in and out there never
  ends here, and the other way around.

To get a loop as an audio file, set *Fade in and out* shorter than the loop,
record at least two rounds and keep the second, which already has the reverb of
the first in it.

## Build

With CMake 3.22 or later and a C++20 compiler:

```sh
cmake -S orbits-vst -B orbits-vst/build -DCMAKE_BUILD_TYPE=Release
cmake --build orbits-vst/build --config Release --parallel
```

CMake downloads [JUCE](https://juce.com). Windows also needs the
`Microsoft.Web.WebView2` NuGet package, and Linux the development files of
WebKitGTK 4.1, GTK 3, ALSA, FreeType and X11; the
[workflow](../.github/workflows/orbits-vst.yml) shows how it goes.

## How it works

- `src/Engine`, `src/Space` and `src/System` are the sound: a C++ port of the
  files of the same names in `orbits/js`. A change to one has to be made to the
  other, and `node tests/parity.mjs <path to OrbitsRender>` tells whether the
  two still sound the same.
- `src/Processor` connects it to the host, and `src/Project` reads and writes
  project files.
- The window is the page of the web version, with its own `index.html` and with
  `ui/player.js` in place of `orbits/js/player.js`. `src/Editor` shows it and
  passes messages between the two.

## License of JUCE

JUCE can be used under the AGPLv3 or under a
[JUCE licence](https://juce.com/legal/juce-9-licence/), which may have to be
paid for. Choose one before giving the plugin to others.
