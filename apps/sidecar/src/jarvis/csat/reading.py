"""Small authored set of fictional, passage-grounded decision questions."""

from dataclasses import dataclass
from random import Random


@dataclass(frozen=True)
class Reading:
    title: str
    context: str
    evidence: str
    question: str
    correct: str
    distractors: tuple[str, str, str]
    explanation: str


_PASSAGES = (
    Reading(
        "Lantern Library",
        "The fictional library has a repair desk and a lending shelf. Returned books wait at "
        "the repair desk if damaged.",
        "Repaired books may return to the lending shelf; unrepaired books must stay at the desk.",
        "Which book may return from the repair desk to the lending shelf?",
        "A repaired book",
        ("Any damaged book", "A book awaiting inspection", "A book that still needs repair"),
        "The restriction concerns completion of repair, not merely arrival at the desk.",
    ),
    Reading(
        "Map Club",
        "An invented walking club has four maps: a road map, a trail map, a sketch map and an "
        "old route plan.",
        "Only the sketch map marks the temporary crossing.",
        "Which map should a member consult to locate that crossing?",
        "The sketch map",
        ("The road map", "The trail map", "The old route plan"),
        "The other maps do not mark this temporary feature.",
    ),
    Reading(
        "Ceramic Studio",
        "In a fictional studio, bowls are decorated after firing. A learner notices a crack "
        "during preparation.",
        "A crack must be reported before the bowl is fired.",
        "What must the learner do before firing the cracked bowl?",
        "Report the crack",
        ("Decorate the bowl", "Ignore the crack", "Fire the bowl first"),
        "The stated sequence makes reporting a prerequisite.",
    ),
    Reading(
        "Rain Garden",
        "In an invented garden, visitors use stepping stones to cross a shallow channel. "
        "Today the stones are underwater.",
        "The caretaker closes the gate whenever the stepping stones are submerged.",
        "What does the caretaker do today?",
        "Close the gate",
        ("Open a second gate", "Keep the gate open", "Remove every stepping stone"),
        "Being underwater meets the condition in the rule.",
    ),
    Reading(
        "Story Circle",
        "The fictional group usually takes turns speaking at weekly meetings. A member cannot "
        "attend this week's meeting.",
        "Members who miss a session may send a written note instead of speaking.",
        "Which alternative does the passage explicitly permit the absent member?",
        "A written note",
        ("A recorded video", "An extra meeting", "A substitute speaker"),
        "The passage allows a written note; other alternatives are not stated.",
    ),
    Reading(
        "Clock Workshop",
        "An invented teaching clock has two dials. A student wishes to measure how long the "
        "exercise has taken.",
        "The smaller dial measures elapsed practice time; the larger one shows the room time.",
        "Which dial should the student read?",
        "The smaller dial",
        ("The larger dial", "Neither dial", "Both dials must be added"),
        "Elapsed practice time is the smaller dial's function.",
    ),
    Reading(
        "Seed Swap",
        "A fictional exchange uses envelopes to hold samples. One envelope has a name and "
        "collection date; the others have incomplete labels.",
        "Only an envelope carrying both a name and a collection date can enter the exchange.",
        "Which envelope meets the exchange's labelling rule?",
        "The labelled envelope",
        ("The name-only envelope", "The date-only envelope", "The unmarked envelope"),
        "Both required pieces of information must be present.",
    ),
    Reading(
        "Bridge Rehearsal",
        "An invented stage team uses coloured markers during a scene. The blue marker has just fallen.",
        "If the blue marker falls, the team pauses the rehearsal before moving any props.",
        "What must the team do first?",
        "Pause the rehearsal",
        ("Move every prop", "Restart without pausing", "Replace the green marker"),
        "The triggering condition has occurred, so pausing comes before moving props.",
    ),
    Reading(
        "Archive Room",
        "A fictional archive displays a handwritten original beside a duplicate for visitors.",
        "Visitors may handle the duplicate but never the handwritten original.",
        "Which document may a visitor handle?",
        "The duplicate",
        ("The handwritten original", "Both documents", "Neither document"),
        "Permission is granted only for the duplicate.",
    ),
    Reading(
        "Courtyard Fair",
        "An invented fair normally takes place outside. The courtyard is closed today for maintenance.",
        "When the courtyard is closed, the fair moves to the indoor hall.",
        "Where does today's fair take place?",
        "The indoor hall",
        ("The courtyard", "The garden", "The workshop"),
        "The closure makes the indoor hall rule applicable.",
    ),
)


def sample_reading(rng: Random, size: int) -> list[Reading]:
    return rng.sample(_PASSAGES, size)
