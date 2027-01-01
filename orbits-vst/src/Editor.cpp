#include "Editor.h"

#include <BinaryData.h>

using juce::var;
using Web = juce::WebBrowserComponent;

namespace
{
constexpr int framesPerSecond = 30;

std::optional<Web::Resource> resourceFor (const juce::String& url)
{
    const auto name = url == "/" ? juce::String ("index.html") : url.fromLastOccurrenceOf ("/", false, false);
    for (int i = 0; i < BinaryData::namedResourceListSize; ++i)
    {
        const auto* id = BinaryData::namedResourceList[i];
        if (name != BinaryData::getNamedResourceOriginalFilename (id))
            continue;
        int size = 0;
        const auto* data = reinterpret_cast<const std::byte*> (BinaryData::getNamedResource (id, size));
        const auto* type = name.endsWith (".js") ? "text/javascript" : name.endsWith (".css") ? "text/css" : "text/html";
        return Web::Resource { { data, data + size }, type };
    }
    return {};
}
} // namespace

OrbitsEditor::OrbitsEditor (OrbitsProcessor& p)
    : AudioProcessorEditor (p), processor (p), browser (options())
{
    addAndMakeVisible (browser);
    const auto size = processor.windowSize; // which resized() is about to overwrite
    setResizable (true, true);
    setResizeLimits (800, 540, 2400, 1600);
    setSize (size.x, size.y);
    browser.goToURL (Web::getResourceProviderRoot());
    startTimerHz (framesPerSecond);
}

OrbitsEditor::~OrbitsEditor() { processor.setHolding (false); }

Web::Options OrbitsEditor::options()
{
    return Web::Options()
        .withBackend (Web::Options::Backend::webview2)
        .withWinWebView2Options (Web::Options::WinWebView2()
                                     .withUserDataFolder (juce::File::getSpecialLocation (juce::File::tempDirectory)
                                                              .getChildFile ("OrbitsPlugin"))
                                     .withBackgroundColour (juce::Colour (0xff10141c)))
        .withKeepPageLoadedWhenBrowserIsHidden()
        .withNativeIntegrationEnabled()
        .withInitialisationData ("orbits", orbits::toJson (processor.project()))
        .withEventListener ("orbits", [this] (const var& message) { receive (message); })
        .withResourceProvider (resourceFor);
}

void OrbitsEditor::receive (const var& message)
{
    lastReceived = message["number"];
    const auto type = message["type"].toString();
    if (type == "ask")
    {
        auto* o = new juce::DynamicObject();
        const var answer (o);
        o->setProperty ("restore", processor.restores());
        o->setProperty ("text", orbits::toJson (processor.project()));
        browser.emitEventIfBrowserIsVisible ("project", answer);
    }
    else if (type == "edit")
    {
        // Not if the host has meanwhile replaced what was edited.
        const auto project = orbits::fromJson (message["project"].toString());
        if (project && (int) message["restore"] == processor.restores())
            processor.edit (*project, juce::StringArray::fromTokens (message["touched"].toString(), " ", ""));
    }
    else if (type == "hold")
        processor.setHolding (message["on"]);
    else if (type == "drone")
        processor.setDroning (message["on"]);
    else if (type == "seek")
        processor.seek (message["time"]);
    else if (type == "save")
        save (message["filename"].toString(), message["text"].toString());
}

void OrbitsEditor::save (const juce::String& filename, const juce::String& text)
{
    using Flags = juce::FileBrowserComponent;
    chooser = std::make_unique<juce::FileChooser> (
        "Save project",
        juce::File::getSpecialLocation (juce::File::userDocumentsDirectory)
            .getChildFile (juce::File::createLegalFileName (filename)),
        "*.json");
    chooser->launchAsync (Flags::saveMode | Flags::canSelectFiles | Flags::warnAboutOverwriting,
                          [this, text] (const juce::FileChooser& c)
                          {
                              const auto file = c.getResult();
                              if (file == juce::File())
                                  return;
                              const auto saved = file.replaceWithText (text, false, false, "\n");
                              browser.emitEventIfBrowserIsVisible ("saved", saved ? file.getFileName() : juce::String());
                          });
}

void OrbitsEditor::timerCallback()
{
    const auto status = processor.status();
    const auto patch = processor.project().patch;
    auto* knobs = new juce::DynamicObject();
    var knobsVar (knobs);
    for (const auto& knob : OrbitsProcessor::knobs)
        knobs->setProperty (knob.id, patch.*knob.value);

    auto* o = new juce::DynamicObject();
    const var message (o);
    o->setProperty ("received", lastReceived);
    o->setProperty ("restore", processor.restores());
    o->setProperty ("time", status.time);
    o->setProperty ("moving", status.moving);
    o->setProperty ("following", status.following);
    o->setProperty ("droning", status.droning);
    o->setProperty ("note", status.note);
    o->setProperty ("knobs", knobsVar);
    browser.emitEventIfBrowserIsVisible ("status", message);
}

void OrbitsEditor::paint (juce::Graphics& g) { g.fillAll (juce::Colour (0xff10141c)); }

void OrbitsEditor::resized()
{
    browser.setBounds (getLocalBounds());
    processor.windowSize = { getWidth(), getHeight() };
}
