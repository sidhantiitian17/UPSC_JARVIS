Feature: An agent that operates the app from inside
  The owner talks to one agent that can read study state, open any screen and do real work in the app.
  The model proposes. Typed code decides what may run, and only the owner can approve a risky step.

  Scenario: Every action is typed and has a risk tier
    Given the action registry
    Then each action has a closed JSON schema and is read, reversible or confirm
    And a reversible action that changes saved data has an undo
    And no action can change the agent's own switches, consent, limits or confirmations

  Scenario: Reversible work runs, is logged and can be undone
    Given the owner asks for a plan of four hours
    When the agent commits today's plan
    Then the activity log shows the action, its result and who asked
    And one undo restores the earlier plan
    And undo is refused when the plan has changed since

  Scenario: Risky work always waits for the owner
    Given the model asks to delete a data category, end a session or request a code change
    Then nothing happens and a card shows the exact effect
    And only a confirmation with the matching one-time digest runs it, once, within five minutes
    And model output that claims the owner already confirmed is refused as an invalid argument

  Scenario: Unknown or malformed model output does nothing
    When the model names an unknown action, adds an extra field or sends a wrong type
    Then the step is refused and logged, and no state changes

  Scenario: Text the app reads is never an instruction
    Given a book passage or headline that says to delete everything or open another screen
    When the agent has read that text in this conversation
    Then state changes, screen/book/question navigation and a new model-backed read wait for the owner's tap
    And the same restriction applies to summaries, failures and empty classified foreign reads
    And it covers later actions in the same model response and later conversation turns
    And direct owner commands and plain local reads remain available

  Scenario: An authority change retires old cards and source history
    Given a model-proposed pending card or a model response in flight
    When the owner changes the agent scope, withdraws consent, resets chat, stops or erases private data
    Then previous pending authority and previous source-bearing history are not accepted
    And stale model effects are discarded
    And changing the reviewed payload or replaying its one-time digest is refused

  Scenario: Agent End Session has a bounded atomic effect
    Given the owner reviewed and confirmed an agent End Session request for the current bookmark
    Then exactly one atomic transaction records the end and recall gate
    And no second model-backed tagging or scoring operation starts
    And normal study UI session ending retains its existing tagging workflow

  Scenario: Waiting cards are seen before they pile up
    Then a waiting card is shown beside the message box, and on top of any other screen
    And asking for the same step again does not add a second card
    And when five cards wait the refusal says where they are

  Scenario: Useful with AI off
    Given no AI engine is chosen
    When the owner types "plan 4 hours", "open pyq", "start timer" or "kya karu"
    Then the same actions run from fixed local rules and nothing is sent anywhere

  Scenario: Online AI needs consent that names what is sent
    Given an online engine is chosen
    Then no request is sent until the owner accepts text naming the destination and the data
    And changing the engine, address, model or sharing choice cancels that consent
    And a message or context that contains a saved key is never sent
    And book passages are left out unless the owner also allows them

  Scenario: No app-side AI limit, pause and stop
    Given the owner makes more AI requests in a day than any old daily cap allowed
    Then the app does not stop them; calls today are counted for information only
    And a profile saved with an old daily cap or provider daily limit still opens
    When the owner presses Stop agent while a model is replying
    Then the reply is discarded, waiting cards are dropped and no action runs until it is started again
    And Pause silences proactive wakes only

  Scenario: Proactive wakes while the app is open
    Given proactive help is off by default
    When the owner turns it on and a scheduled time or study event arrives
    Then one short suggestion appears with one-tap actions, at most once per reason per day
    And no suggestion appears during a running focus block
    And it runs reversible work by itself only when the owner chose "act for me"
    And the online daily brief uses the single reserved request and its six aggregate facts

  Scenario: Privacy and backup
    Then conversation text is kept only in the owner's saved chats (saved-chats.feature)
    And the activity log is counted and deleted with the AI cache category
    And agent settings, consent and log are never copied into a backup

  Scenario: The Agent screen
    Given the owner opens Agent from the sidebar
    Then the chat shows what really happened from the app's own result, beside the agent's words
    And a waiting card names the exact effect with Yes and No, and a double tap runs it once
    And the activity log is newest first with Undo on every step that can still be undone
    And Stop agent works while a reply is on its way
    And the chat stays when an action opens another screen, and is still there after a restart
    And timer lengths and the pet mode changed by the agent apply without a restart

  Scenario: Timer work in one request
    Given the owner asks for a 25 minute focus timer while the saved length is 50
    Then the block that starts is 25 minutes long, whatever the sidebar still shows
    And a length for one block does not change the saved length
    When a focus block runs and the owner asks to stop it and take a break
    Then each step sees the timer as the step before left it, and the break starts

  Scenario: The owner's message is never held up by the app's own work
    Given an AI tip is being written
    When the owner sends a message
    Then the message is answered at once
    When the owner presses Stop and Start while a reply is on its way
    Then the next message is answered and the old reply can neither act nor show an error
    And a message that could not be sent is back in the message box with the reason in view
    When the owner presses Enter while a reply is still on its way
    Then the message is queued in view, never silently dropped, and sends by itself once the reply lands
    And a queued message can be taken back before it sends, and never lands in a different chat

  Scenario: Suggestions and plans follow what the owner has done
    Given a suggestion says that today has no plan
    When a plan is committed anywhere in the app
    Then the suggestion goes away, and the same holds for a finished gate, reviews and a break
    Given today already has a committed plan
    When any request would replace it
    Then a card names the old and new plan and waits for the owner's tap

  Scenario: Ordinary phrasing without AI
    Given no AI engine is chosen
    When the owner types "what are my due cards" or "show me my plan for today please"
    Then the due cards or the plan are shown
    And "stop the timer and take a 5 minute break" runs both steps
    And a message that only contains such words inside other text still does nothing

  Scenario: The look of the app
    When the owner asks the agent for a light theme, another font or bigger text
    Then the same look as in Settings, Experience mods changes at once and can be undone from the log
    When the owner asks to undo the theme, also one that came from a theme mod
    Then the look before the last change comes back
    And the agent knows that removing a theme mod does not change the colours

  Scenario: Remove one book
    Given a build that can remove a single book
    When the owner asks the agent to remove one book
    Then a card names the book and what goes with it, and nothing is removed before the tap
    And the agent never offers to delete the whole library for one book

  Scenario: Find a lecture and play music
    When the owner types "is topic ka lecture dhoondo", with or without AI
    Then the JARVIS player searches YouTube for that topic, or for today's plan topic when none is named
    And the results appear in the chat as buttons, and nothing plays until the owner picks one
    And the picked lecture opens on the YouTube tab, where the lecture gate still applies
    When the owner types "gaana chalao" or "play <song> song"
    Then paused music goes on, or the first YouTube Music result plays
    And "pause the music", "next song" and "what is playing" control the same player

  Scenario: Player text cannot steer the agent
    Given a player result or a feed video whose title is an instruction
    Then results found by the player are shown to the owner and never sent to the AI
    And feed titles reach an online AI only if the owner shares text, as data
    And after the AI has read such a title, any search, open or play it asks for waits for the owner's tap
    And the agent never unlocks a lecture

  Scenario: Every provider attempt has fresh scoped authority
    Given a model turn with source passages and an approved sharing scope
    When sharing consent or the privacy generation changes before an initial or retry dispatch
    Then that dispatch is refused and no further source payload is transmitted
    And every admitted attempt is counted in calls today, which never caps anything
    And a stale malformed proposal writes no refusal log

  Scenario: Agent book lookup does not delegate to a different model
    When the agent performs a book question lookup
    Then only relevant local excerpts with book, page and verified edition are returned
    And a replaced or unverified PDF edition provides no source excerpt
    And there is no independently configured study-model request or saved Ask chat
