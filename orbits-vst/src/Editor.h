// The window: the Orbits web page, with ui/player.js in place of its own.

#pragma once

#include "Processor.h"

#include <juce_gui_extra/juce_gui_extra.h>

class OrbitsEditor final : public juce::AudioProcessorEditor, private juce::Timer
{
public:
    explicit OrbitsEditor (OrbitsProcessor&);
    ~OrbitsEditor() override;

    void paint (juce::Graphics&) override;
    void resized() override;

private:
    // Stays on its one page.
    struct Browser : juce::WebBrowserComponent
    {
        using WebBrowserComponent::WebBrowserComponent;
        bool pageAboutToLoad (const juce::String& url) override { return url.startsWith (getResourceProviderRoot()); }
    };

    juce::WebBrowserComponent::Options options();
    void timerCallback() override;
    void receive (const juce::var&);
    void save (const juce::String& filename, const juce::String& text);

    OrbitsProcessor& processor;
    int lastReceived = 0; // number of the latest message from the page
    std::unique_ptr<juce::FileChooser> chooser;
    Browser browser;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (OrbitsEditor)
};
