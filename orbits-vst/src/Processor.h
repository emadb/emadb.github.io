// The plugin: connects the engine to the host's notes, transport, automation
// and saved state, and to the window.

#pragma once

#include "Engine.h"
#include "Project.h"

#include <juce_audio_processors/juce_audio_processors.h>

#include <limits>

class OrbitsProcessor final : public juce::AudioProcessor, private juce::Timer
{
public:
    // The settings the host can automate. The others change where the planets
    // are, or how many there are, which is not something to do by degrees.
    struct Knob { const char* id; const char* name; double orbits::Patch::* value; };
    static constexpr std::array<Knob, 7> knobs { {
        { "sun", "Sun", &orbits::Patch::sun },
        { "friction", "Friction", &orbits::Patch::friction },
        { "depth", "Depth", &orbits::Patch::depth },
        { "brightness", "Brightness", &orbits::Patch::brightness },
        { "drive", "Drive", &orbits::Patch::drive },
        { "space", "Space", &orbits::Patch::space },
        { "volume", "Volume", &orbits::Patch::volume },
    } };

    OrbitsProcessor();
    ~OrbitsProcessor() override;

    /* ---------- for the window, on the message thread ---------- */

    // What there is to show. `note` is the one that sets the root, or -1.
    struct Status { double time; bool moving, following, droning; int note; };
    Status status() const;

    orbits::Project project() const; // knobs included
    int restores() const { return numRestores; } // how often the host has replaced the project
    // Of the knobs, only those in `touched` are taken: the window may not know
    // yet what the host has done to the others.
    void edit (const orbits::Project&, const juce::StringArray& touched);
    void setHolding (bool); // a slider, which goes on until it is let go
    void setDroning (bool on) { droning = on; }  // sound without any note
    void seek (double seconds);                  // unless the host says where we are

    juce::Point<int> windowSize { 1120, 740 };

    /* ---------- for the host ---------- */

    void prepareToPlay (double sampleRate, int maximumBlock) override;
    void releaseResources() override {}
    void reset() override;
    bool isBusesLayoutSupported (const BusesLayout&) const override;
    using AudioProcessor::processBlock;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using AudioProcessor::processBlockBypassed;
    void processBlockBypassed (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override { return true; }
    const juce::String getName() const override { return JucePlugin_Name; }
    bool acceptsMidi() const override { return true; }
    bool producesMidi() const override { return false; }
    double getTailLengthSeconds() const override;
    int getNumPrograms() override { return 1; }
    int getCurrentProgram() override { return 0; }
    void setCurrentProgram (int) override {}
    const juce::String getProgramName (int) override { return {}; }
    void changeProgramName (int, const juce::String&) override {}
    void getStateInformation (juce::MemoryBlock&) override;
    void setStateInformation (const void*, int) override;

private:
    static constexpr double nowhere = std::numeric_limits<double>::lowest();

    void timerCallback() override;
    void share (const orbits::Patch&);
    void shareBends (const orbits::Patch&);
    void endGestures();

    // Audio thread only.
    void takeShared();
    void followHost();
    void handle (const juce::MidiMessage&);
    void release (int note);
    void releaseAll();
    void applyNotes();

    std::array<juce::AudioParameterFloat*, knobs.size()> parameters {};

    juce::CriticalSection projectLock;
    orbits::Project current; // its knobs may be out of date: see project()
    std::atomic<int> numRestores { 0 };

    // From the other threads to the audio thread, which only ever tries the lock.
    juce::SpinLock sharedLock;
    orbits::Patch sharedPatch;
    orbits::PerPlanet sharedBends {};
    bool sharedIsNew = false;

    std::atomic<bool> droning { false };
    std::atomic<double> seekTo { nowhere };
    std::atomic<double> shownTime { 0 };
    std::atomic<bool> shownMoving { false }, shownFollowing { false };
    std::atomic<int> shownNote { -1 };

    // Message thread.
    std::array<bool, knobs.size()> inGesture {};
    bool holding = false;
    juce::uint32 lastEdit = 0;
    orbits::Patch lastSeen, bendsAreFor;

    // Audio thread.
    orbits::Engine engine;
    orbits::Patch playing;
    std::array<int, 16> held {}; // notes, the latest last
    size_t numHeld = 0;
    std::array<bool, 128> sustained {};
    bool pedal = false;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (OrbitsProcessor)
};
