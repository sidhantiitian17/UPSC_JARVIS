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

  Scenario Outline: Off and offline stop every model and speech call
    Given the study AI is set to <state>
    When tagging, a study request, the coach, speech, an interview turn, Mains hints, a source question or a test ping is started
    Then nothing is sent and the feature says why
    And features with a result that needs no AI still give it

    Examples:
      | state   |
      | off     |
      | offline |

  Scenario: Switching off while a request is being tried
    Given the first provider fails after the owner turned the offline switch on
    Then no further provider is tried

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

  Scenario: Daily call limit
    Given the owner set a daily limit of 2 calls for Gemini
    When two calls were made today
    Then the gateway skips Gemini until tomorrow and uses the next provider

  Scenario: Every kind of call is in the usage ledger
    When the coach, an interview turn or speech is used
    Then the ledger gets the provider, model, task, tokens when reported and status, and never the text

  Scenario: Names for later credentials
    Then the Telegram API ID, API hash and bot token can be stored encrypted
    And a value with the wrong shape is refused
