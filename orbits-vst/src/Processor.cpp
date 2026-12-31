#include "Processor.h"
#include "Editor.h"

using namespace orbits;

namespace
{
constexpr double jumpSeconds = 0.002; // less than this is only rounding
constexpr juce::uint32 gestureMs = 400;

// Only what the bends depend on.
Patch shapeOf (Patch patch)
{
    const Patch plain;
    for (const auto& knob : OrbitsProcessor::knobs)
        if (knob.value != &Patch::friction)
            patch.*knob.value = plain.*knob.value;
    return patch;
}
} // namespace

OrbitsProcessor::OrbitsProcessor()
    : AudioProcessor (BusesProperties().withOutput ("Output", juce::AudioChannelSet::stereo(), true))
{
    current.patch = defaultPatch();
    for (size_t i = 0; i < knobs.size(); ++i)
    {
        const auto& knob = knobs[i];
        parameters[i] = new juce::AudioParameterFloat (
            juce::ParameterID { knob.id, 1 }, knob.name, juce::NormalisableRange<float> (0.0f, 1.0f),
            (float) (current.patch.*knob.value),
            juce::AudioParameterFloatAttributes()
                .withLabel ("%")
                .withStringFromValueFunction ([] (float v, int) { return juce::String (juce::roundToInt (100 * v)); })
                .withValueFromStringFunction ([] (const juce::String& s) { return s.getFloatValue() / 100; }));
        addParameter (parameters[i]);
    }
    share (current.patch);
    shareBends (current.patch);
    startTimer (200);
}

OrbitsProcessor::~OrbitsProcessor() { stopTimer(); }

/* ---------- the project ---------- */

Project OrbitsProcessor::project() const
{
    const juce::ScopedLock lock (projectLock);
    auto copy = current;
    for (size_t i = 0; i < knobs.size(); ++i)
        copy.patch.*knobs[i].value = juce::roundToInt (1e4 * parameters[i]->get()) / 1e4;
    return copy;
}

void OrbitsProcessor::edit (const Project& next, const juce::StringArray& touched)
{
    {
        const juce::ScopedLock lock (projectLock);
        current = next;
    }
    share (next.patch);
    for (size_t i = 0; i < knobs.size(); ++i)
    {
        if (! touched.contains (knobs[i].id))
            continue;
        if (! std::exchange (inGesture[i], true))
            parameters[i]->beginChangeGesture();
        *parameters[i] = (float) (next.patch.*knobs[i].value);
    }
    lastEdit = juce::Time::getMillisecondCounter();
    updateHostDisplay (ChangeDetails().withNonParameterStateChanged (true));
}

void OrbitsProcessor::setHolding (bool on)
{
    holding = on;
    if (! on)
        endGestures();
}

void OrbitsProcessor::endGestures()
{
    for (size_t i = 0; i < knobs.size(); ++i)
        if (std::exchange (inGesture[i], false))
            parameters[i]->endChangeGesture();
}

void OrbitsProcessor::getStateInformation (juce::MemoryBlock& data)
{
    const auto text = toJson (project());
    data.replaceAll (text.toRawUTF8(), text.getNumBytesAsUTF8());
}

void OrbitsProcessor::setStateInformation (const void* data, int size)
{
    const auto restored = fromJson (juce::String::fromUTF8 (static_cast<const char*> (data), size));
    if (! restored)
        return;
    {
        const juce::ScopedLock lock (projectLock);
        current = *restored;
    }
    for (size_t i = 0; i < knobs.size(); ++i)
        *parameters[i] = (float) (restored->patch.*knobs[i].value);
    share (restored->patch);
    shareBends (restored->patch);
    ++numRestores;
}

void OrbitsProcessor::share (const Patch& patch)
{
    const juce::SpinLock::ScopedLockType lock (sharedLock);
    sharedPatch = patch;
    sharedIsNew = true;
}

void OrbitsProcessor::shareBends (const Patch& patch)
{
    const auto bends = bendsOf (patch);
    const juce::SpinLock::ScopedLockType lock (sharedLock);
    sharedBends = bends;
    sharedIsNew = true;
}

// Once the changes pause, see to it that the loop closes.
void OrbitsProcessor::timerCallback()
{
    if (! holding && juce::Time::getMillisecondCounter() - lastEdit > gestureMs)
        endGestures();
    const auto shape = shapeOf (project().patch);
    if (shape == lastSeen && ! (shape == bendsAreFor))
    {
        shareBends (shape);
        bendsAreFor = shape;
    }
    lastSeen = shape;
}

/* ---------- the window ---------- */

OrbitsProcessor::Status OrbitsProcessor::status() const
{
    return { shownTime, shownMoving, shownFollowing, droning, shownNote };
}

void OrbitsProcessor::seek (double seconds)
{
    if (shownFollowing)
        return;
    seekTo = seconds;
    shownTime = seconds;
}

juce::AudioProcessorEditor* OrbitsProcessor::createEditor() { return new OrbitsEditor (*this); }

/* ---------- sound ---------- */

bool OrbitsProcessor::isBusesLayoutSupported (const BusesLayout& layout) const
{
    return layout.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
}

double OrbitsProcessor::getTailLengthSeconds() const
{
    const auto patch = project().patch;
    return patch.fade + 1.5 * tailSeconds (patch.space);
}

void OrbitsProcessor::prepareToPlay (double sampleRate, int)
{
    const auto time = engine.time();
    engine.prepare (sampleRate);
    engine.moveTo (time);
    releaseAll();
    const juce::SpinLock::ScopedLockType lock (sharedLock);
    sharedIsNew = true;
}

// The host stops asking for sound, and may not send the ends of the notes.
void OrbitsProcessor::reset()
{
    releaseAll();
    engine.silence();
}

void OrbitsProcessor::takeShared()
{
    auto changed = false;
    if (const juce::SpinLock::ScopedTryLockType lock (sharedLock); lock.isLocked() && sharedIsNew)
    {
        playing = sharedPatch;
        engine.setBends (sharedBends);
        sharedIsNew = false;
        changed = true;
    }
    for (size_t i = 0; i < knobs.size(); ++i)
    {
        const auto value = (double) parameters[i]->get();
        changed = changed || playing.*knobs[i].value != value;
        playing.*knobs[i].value = value;
    }
    if (changed)
        engine.setPatch (playing);
}

// While the song plays, the planets are where the song says.
void OrbitsProcessor::followHost()
{
    const auto wanted = seekTo.exchange (nowhere);
    auto* head = getPlayHead();
    const auto place = head != nullptr ? head->getPosition() : juce::Optional<juce::AudioPlayHead::PositionInfo>();
    const auto seconds = place && place->getIsPlaying() ? place->getTimeInSeconds() : juce::Optional<double>();
    shownFollowing = seconds.hasValue();
    if (seconds)
    {
        if (std::abs (*seconds - engine.time()) > jumpSeconds)
            engine.moveTo (*seconds);
    }
    else if (wanted != nowhere)
    {
        engine.moveTo (wanted);
    }
}

void OrbitsProcessor::release (int note)
{
    const auto end = std::remove (held.begin(), held.begin() + (std::ptrdiff_t) numHeld, note);
    numHeld = (size_t) (end - held.begin());
}

void OrbitsProcessor::releaseAll()
{
    numHeld = 0;
    sustained.fill (false);
    pedal = false;
}

void OrbitsProcessor::handle (const juce::MidiMessage& message)
{
    if (message.isNoteOn())
    {
        const auto note = message.getNoteNumber();
        release (note);
        sustained[(size_t) note] = false;
        if (numHeld == held.size())
            release (held[0]);
        held[numHeld++] = note;
    }
    else if (message.isNoteOff())
    {
        const auto note = message.getNoteNumber();
        if (pedal)
            sustained[(size_t) note] = true;
        else
            release (note);
    }
    else if (message.isSustainPedalOn())
    {
        pedal = true;
    }
    else if (message.isSustainPedalOff() || message.isResetAllControllers())
    {
        pedal = false;
        for (int note = 0; note < 128; ++note)
            if (std::exchange (sustained[(size_t) note], false))
                release (note);
    }
    else if (message.isAllNotesOff() || message.isAllSoundOff())
    {
        numHeld = 0;
        sustained.fill (false);
    }
}

// The latest note is the root. Without any, it is the one set in the window,
// except that a sound that is dying away keeps the one it had.
void OrbitsProcessor::applyNotes()
{
    const auto open = droning || numHeld > 0;
    if (numHeld > 0)
        engine.setRoot (held[numHeld - 1]);
    else if (droning)
        engine.setRoot (playing.root);
    if (open != engine.gateOpen())
        engine.setGate (open);
}

void OrbitsProcessor::processBlock (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    const juce::ScopedNoDenormals noDenormals;
    takeShared();
    followHost();

    auto* left = buffer.getWritePointer (0);
    auto* right = buffer.getWritePointer (1);
    const auto length = buffer.getNumSamples();
    int done = 0;
    const auto playUntil = [&] (int end)
    {
        if (end <= done)
            return;
        applyNotes();
        // A stopped song and no sound: the planets wait.
        if (shownFollowing || ! engine.silent())
        {
            engine.process (left + done, right + done, end - done);
        }
        else
        {
            juce::FloatVectorOperations::clear (left + done, end - done);
            juce::FloatVectorOperations::clear (right + done, end - done);
        }
        done = end;
    };
    for (const auto event : midi)
    {
        playUntil (juce::jlimit (0, length, event.samplePosition));
        handle (event.getMessage());
    }
    playUntil (length);
    midi.clear();

    shownMoving = shownFollowing || ! engine.silent();
    shownNote = numHeld > 0 ? held[numHeld - 1] : -1;
    if (seekTo == nowhere)
        shownTime = engine.time();
}

// Silent, but still keeping count of the notes.
void OrbitsProcessor::processBlockBypassed (juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midi)
{
    for (const auto event : midi)
        handle (event.getMessage());
    midi.clear();
    buffer.clear();
    engine.silence();
    shownMoving = false;
    shownNote = numHeld > 0 ? held[numHeld - 1] : -1;
}

juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter() { return new OrbitsProcessor(); }
