"""Words that show which part of the syllabus a headline belongs to. Matched on case-folded text."""

import re

THEMES = tuple(
    (name, re.compile(rf"\b(?:{pattern})\b"))
    for name, pattern in (
        (
            "Polity and governance",
            r"constitution\w*|supreme court|high courts?|parliament\w*|lok sabha|rajya sabha|bill|ordinance"
            r"|amendment|act,? (?:19|20)\d\d|election commission|governors?|federal\w*|judiciary|tribunals?"
            r"|panchayat\w*|lokpal|cag|niti aayog|delimitation|reservation|law commission|e-governance",
        ),
        (
            "Economy",
            r"inflation|gdp|rbi|reserve bank|repo rate|monetary policy|fiscal|budget|gst|exports?"
            r"|imports?|labour codes?|trade agreement|fdi|msmes?|banking|sebi|economic survey|disinvestment"
            r"|minimum support price|msp"
            r"|agricultur\w*|farmers?|infrastructure|semiconductor\w*",
        ),
        (
            "Environment",
            r"climate|environment\w*|biodiversity|wildlife|tigers?|elephants?|wetlands?|ramsar|forests?"
            r"|pollution|emissions?|renewable|groundwater|green hydrogen|solar|conservation"
            r"|national park|sanctuary|species|cop\d\d",
        ),
        (
            "Disaster management",
            r"cyclones?|earthquakes?|floods?|landslides?|droughts?|heatwaves?|disaster\w*",
        ),
        (
            "Science and technology",
            r"isro|satellites?|space|artificial intelligence|quantum|genom\w*|vaccines?|biotech\w*|nuclear"
            r"|drdo|supercomput\w*|cyber\w*|deepfakes?|gene",
        ),
        (
            "International relations",
            r"bilateral|summit|treaty|united nations|brics|g20|quad|asean|saarc|sco|wto|imf|world bank"
            r"|indo-pacific|foreign minister|foreign secretary|strategic partnership"
            r"|memorandum of understanding",
        ),
        (
            "Internal security",
            r"terror\w*|insurgen\w*|naxal\w*|border|coast guard|defence|missiles?|military|joint exercise"
            r"|narcotics|money laundering",
        ),
        (
            "Social justice",
            r"scheduled (?:castes?|tribes?)|tribal|women|gender|child(?:ren)?|malnutrition|poverty"
            r"|public health|education policy|disabilit\w*|census|skill development|welfare|yojana",
        ),
        (
            "Culture and history",
            r"unesco|heritage|archaeolog\w*|excavation|geographical indication|gi tag|classical language"
            r"|temples?|monuments?|inscriptions?",
        ),
    )
)
