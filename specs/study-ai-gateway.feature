Feature: One switchable study AI gateway
  As the owner
  I want one place that decides whether, where and with what context a model is called
  So that free AI helps my study without sending anything I did not agree to

  Scenario: A new profile stays on this computer
    Given the owner has never changed the study AI mode
    Then the mode is "local"
    And a study request is offered only to an enabled model on this computer
    And with no such model the feature gets one "AI unavailable" answer and no provider is contacted

  Scenario: Online needs a consent that names what leaves the PC
    Given the settings show each online destination and what a study request may contain
    When the owner picks "online" without accepting exactly that notice
    Then the change is refused and the mode is unchanged
    When the owner accepts the notice
    Then study requests may use the free online providers after any local model
    And a new router address needs a fresh consent before it is used
    And a consent restored into another profile does not count

  Scenario: The owner's own free router comes first among the online providers
    Given the owner saved a FreeLLMAPI or other OpenAI-compatible router and its key
    And online study AI is on
    When a study feature asks the gateway
    Then the owner's router is tried before OmniRoute and the Gemini key
    And a router on this computer is still treated as online, because it forwards requests

  Scenario: Off stops every model and speech call
    Given the study AI mode is "off"
    When tagging, a study request, the coach, speech, an interview turn, Mains hints, a source question or a test ping is started
    Then nothing is sent and the feature says why
    And features with a result that needs no AI still give it

  Scenario: The offline switch degrades to this computer only (M16.6)
    Given the owner turned the offline switch on
    Then a model on this computer may still answer study requests, and no model is bundled
    And no online provider, forwarding router, coach or speech request is sent
    And with no local model ready the feature gives its no-AI result and says the offline switch is on
    And non-AI network work is stopped too: current-affairs checks, lecture search, booklet downloads, official PDF downloads and Telegram sign-in, channel checks, channel finding and file downloads, each saying the offline switch is on
    And a banner on every screen says the app is offline and only this computer is used
    And turning the switch off restores the mode the owner had picked

  Scenario: A failed offline-status check says unknown, never online (M16.6)
    Given the banner cannot read the offline switch, or the answer is malformed
    Then the banner says the connection status is unknown instead of disappearing
    And a later successful check replaces the unknown state with the real one

  Scenario: Switching offline while a request is being tried
    Given the first provider fails after the owner turned the offline switch on
    Then no further online provider is tried, and only a model on this computer may still answer

  Scenario: The student profile that goes with a request
    When a study request is built
    Then it carries the real exam date, or says that none is set, and today's committed plan
    And it stays inside its size limit
    And it contains no notes, answers, opinions, file names or intentions

  Scenario: Reading an image
    Given a study request with a page photo
    Then it is sent only to a provider marked as able to read images
    And an unsupported type, an oversized image or too many images are refused before any call

  Scenario: Failed requests are replayed
    Given an online study request failed and the feature asked for it to be queued
    When the owner presses retry, or a provider answers again
    Then the request is sent once more and its result is kept for the feature
    And after three failed tries it is marked failed and is not tried again
    And the owner can discard one queued request or all of them
    And nothing queued is sent while the mode is not online

  Scenario: No app-side daily call limit
    Given an older profile saved a daily limit of 2 calls for Gemini
    When more than two calls are made today
    Then the gateway keeps using Gemini; only the provider's own limit can stop a call
    And Settings offers no daily-limit setting, only calls today for information

  Scenario: Every kind of call is in the usage ledger
    When the coach, an interview turn or speech is used
    Then the ledger gets the provider, model, task, tokens when reported and status, and never the text

  Scenario: Names for later credentials
    Then the Telegram API ID, API hash and bot token can be stored encrypted
    And a value with the wrong shape is refused

  Scenario: A switch flipped while work is running stops the rest of it
    Given a long Mains feedback, a passage question, a Telegram download or an official download
    When the owner switches AI off, or offline, after it has started
    Then nothing more is sent, not even a retry or the next part
    And a Telegram file stays queued and no part of a download is left behind
