// The sound of the system: a port of orbits/js/engine.js, plus what a plugin
// needs and the page does not - notes that start and stop it, and a song
// position that may jump. Except for prepare(), all of it is for the audio
// thread, and none of it allocates.

#pragma once

#include "Space.h"
#include "System.h"

#include <cstdint>

namespace orbits
{

class Engine
{
public:
    void prepare (double sampleRate);

    // Both are heard from the next control block on.
    void setPatch (const Patch&);
    void setBends (const PerPlanet&); // see bendsOf()

    // The pitch of the sun, as a MIDI note.
    void setRoot (double note) { root = note; }

    // Go somewhere else in time. If anything can still be heard, it glides there.
    void moveTo (double seconds);

    // Fade in or out, in the time the patch says.
    void setGate (bool open);

    // No sound left, not even in the room.
    bool silent() const { return ! gate && opening <= 0 && ringing <= 0; }
    bool gateOpen() const { return gate; }
    void silence() { gate = false; opening = 0; ringing = 0; } // at once
    double time() const { return (double) position / rate; }

    void process (float* left, float* right, int length); // replaces

private:
    static constexpr int numPartials = 14;
    static constexpr int numModes = 3;
    static constexpr size_t numVoices = maxPlanets + 1; // the sun is the last
    static constexpr size_t sun = maxPlanets;

    using Partials = std::array<double, numPartials>;

    // Everything about a voice that glides.
    struct Aim
    {
        double step = 0; // cycles per sample
        Partials left {}, right {};
        double breathLeft = 0, breathRight = 0;
    };

    struct Filter
    {
        double g = 0, a1 = 0, a2 = 0, a3 = 0, gain = 0, s[4] = {};
        double from = 0; // the g to glide from in this block, if not 0

        void tune (double newG);
    };

    struct Voice
    {
        double phase = 0;
        Aim now, to, leaving; // `leaving` is where a jump in time started from
        int active = 0;       // partials worth computing
        std::array<Filter, numModes> filters;
    };

    struct Sound { double hz, level; Matter matter; double nearness, turns, pan; };

    void takePatch (const Patch&);
    void reset();
    void aim();
    void aimVoice (size_t index, const Sound&);
    void arrive();
    void beginBlock();
    void fill (float* left, float* right, int count);
    void addVoice (size_t index, float* left, float* right, int count);

    double rate = 48000;
    int block = 960;            // samples from one control step to the next
    int inBlock = 0;            // samples since the last one
    std::int64_t position = 0;  // samples since time 0
    int jumpLeft = 0;           // blocks

    Patch patch, nextPatch;
    bool patchWaiting = false;
    PerPlanet bends {}, paces {};
    double sunPace = 0;
    double root = 38;
    double aimedHz = 0, leavingHz = 0; // of the root: the last one aimed at, and at the last jump

    bool gate = false;
    double opening = 0;       // of the gate, 0..1
    std::int64_t ringing = 0; // samples until the room is quiet

    double mix = 1, mixTo = 1, volume = 0, volumeTo = 0, drive = 1, driveTo = 1;
    std::array<Voice, numVoices> voices;
    std::vector<double> phases;
    Space space;
    Space::Delays leavingDelays {};
};

} // namespace orbits
