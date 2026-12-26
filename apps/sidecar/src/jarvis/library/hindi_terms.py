"""Hindi words in a form that can be compared, and the English name of common syllabus terms.

A Hindi and an English book share few words. The table lets both name a topic the same way. It holds
plain, one-to-one terms only: "वित्त विधेयक" is "finance bill" and never "money bill".
"""

from __future__ import annotations

import re

from jarvis.ask.search import _STOP

_COMMON = _STOP | frozenset(
    """अपना अपनी अपने आदि इन इनके इस उन उनके उस एक एवं कर करता करती करते करना करने करें किए किया किसी कुछ कोई गई
    गए गया जब जा जाता जाती जाते जाना जिस जिसके जिसमें जो तक तब तो दिया दी द्वारा नहीं नाम ने पहले फिर बहुत बाद बीच भी
    भारत भारतीय मुख्य यदि ये रहा रही रहे रूप लगभग लिए लेकिन वाला वाली वाले वे संबंधित सकता सकती सकते सभी साथ सिर्फ
    हम ही हुआ हुई हुए होता होती होते होना होने अन्य अधिक अनेक अथवा कारण प्रकार प्राप्त विभिन्न स्थित वर्ष समय""".split()
)
_DEVANAGARI = re.compile(r"[\u0900-\u097f]")
_DIGITS = str.maketrans("०१२३४५६७८९", "0123456789")
# Case and plural endings, longest first. What is left must still be a word.
_ENDINGS = (
    "ियों", "ियाँ", "ियां", "ाओं", "ुओं", "ेओं", "ाएँ", "ाएं", "यों", "ओं", "ों", "ें", "ीय", "ो", "े", "ी", "ा", "ि",
)  # fmt: skip
_TERMS = """
संविधान सभा=constituent assembly|संविधान=constitution|संवैधानिक=constitutional|प्रस्तावना=preamble
मौलिक अधिकार=fundamental right|मूल अधिकार=fundamental right|मौलिक कर्तव्य=fundamental duty
मूल कर्तव्य=fundamental duty|नीति निदेशक तत्व=directive principle|नीति निर्देशक तत्व=directive principle
राष्ट्रपति=president|उपराष्ट्रपति=vice president|प्रधानमंत्री=prime minister
मंत्रिपरिषद=council minister
मंत्रिमंडल=cabinet|राज्यपाल=governor|मुख्यमंत्री=chief minister|संसद=parliament|लोकसभा=lok sabha
लोक सभा=lok sabha|राज्यसभा=rajya sabha|राज्य सभा=rajya sabha|विधानसभा=legislative assembly
विधान सभा=legislative assembly|विधान परिषद=legislative council|अध्यक्ष=speaker|धन विधेयक=money bill
वित्त विधेयक=finance bill|विधेयक=bill|अध्यादेश=ordinance|संशोधन=amendment|अनुच्छेद=article
अनुसूची=schedule
सर्वोच्च न्यायालय=supreme court|उच्चतम न्यायालय=supreme court|उच्च न्यायालय=high court
न्यायालय=court|न्यायपालिका=judiciary|न्यायाधीश=judge|न्यायिक पुनरावलोकन=judicial review
न्यायिक समीक्षा=judicial review|न्यायिक सक्रियता=judicial activism
जनहित याचिका=public interest litigation
रिट=writ|बंदी प्रत्यक्षीकरण=habeas corpus|परमादेश=mandamus|संघवाद=federalism|संघीय=federal
कार्यपालिका=executive
विधायिका=legislature|नागरिकता=citizenship|आपातकाल=emergency|राष्ट्रपति शासन=president rule
निर्वाचन आयोग=election commission|चुनाव आयोग=election commission|चुनाव=election|निर्वाचन=election
मतदान=voting|राजनीतिक दल=political party|दलबदल=defection|वित्त आयोग=finance commission
लोक सेवा आयोग=public service commission|नियंत्रक एवं महालेखा परीक्षक=comptroller auditor general
महान्यायवादी=attorney general|पंचायती राज=panchayati raj|ग्राम सभा=gram sabha|नगरपालिका=municipality
सूचना का अधिकार=right information|लोकपाल=lokpal|धर्मनिरपेक्षता=secularism|पंथनिरपेक्ष=secular
लोकतंत्र=democracy
गणराज्य=republic|संप्रभुता=sovereignty|समाजवाद=socialism|समानता=equality|स्वतंत्रता=freedom
न्याय=justice|आरक्षण=reservation
अनुसूचित जाति=scheduled caste|अनुसूचित जनजाति=scheduled tribe|पिछड़ा वर्ग=backward class
अल्पसंख्यक=minority
अर्थव्यवस्था=economy|मुद्रास्फीति=inflation|महंगाई=inflation|बेरोजगारी=unemployment
गरीबी=poverty|निर्धनता=poverty
राजकोषीय घाटा=fiscal deficit|राजस्व घाटा=revenue deficit|राजकोषीय नीति=fiscal policy
मौद्रिक नीति=monetary policy
सकल घरेलू उत्पाद=gross domestic product|राष्ट्रीय आय=national income|रिजर्व बैंक=reserve bank|बैंक=bank
भुगतान संतुलन=balance payment|विदेशी मुद्रा=foreign exchange|व्यापार=trade|निर्यात=export
आयात=import|बजट=budget|कर=tax
वस्तु एवं सेवा कर=good service tax|कृषि=agriculture|न्यूनतम समर्थन मूल्य=minimum support price
भूमि सुधार=land reform
हरित क्रांति=green revolution|उद्योग=industry|उदारीकरण=liberalisation|निजीकरण=privatisation
वैश्वीकरण=globalisation
योजना आयोग=planning commission|नीति आयोग=niti aayog|पंचवर्षीय योजना=five year plan
मानव विकास सूचकांक=human development index
सिंधु घाटी सभ्यता=indus valley civilisation|हड़प्पा=harappa|वैदिक=vedic|बौद्ध धर्म=buddhism
जैन धर्म=jainism|मौर्य=maurya
अशोक=ashoka|गुप्त साम्राज्य=gupta empire|मुगल=mughal|अकबर=akbar|औरंगजेब=aurangzeb|मराठा=maratha
शिवाजी=shivaji
दिल्ली सल्तनत=delhi sultanate|विजयनगर=vijayanagara|भक्ति आंदोलन=bhakti movement|सूफी=sufi
ईस्ट इंडिया कंपनी=east india company|प्लासी का युद्ध=battle plassey|स्थायी बंदोबस्त=permanent settlement
सहायक संधि=subsidiary alliance|व्यपगत का सिद्धांत=doctrine lapse|ब्रह्म समाज=brahmo samaj
आर्य समाज=arya samaj
भारतीय राष्ट्रीय कांग्रेस=indian national congress|मुस्लिम लीग=muslim league
बंगाल विभाजन=partition bengal
स्वदेशी=swadeshi|असहयोग आंदोलन=non cooperation movement|सविनय अवज्ञा=civil disobedience
नमक सत्याग्रह=salt satyagraha
सत्याग्रह=satyagraha|भारत छोड़ो आंदोलन=quit india movement|गोलमेज सम्मेलन=round table conference
गांधी=gandhi|नेहरू=nehru
अंबेडकर=ambedkar|आंबेडकर=ambedkar|विभाजन=partition|क्रांति=revolution|आंदोलन=movement|विद्रोह=revolt
मानसून=monsoon|जलवायु परिवर्तन=climate change|जलवायु=climate|वायुमंडल=atmosphere|चक्रवात=cyclone
भूकंप=earthquake
ज्वालामुखी=volcano|प्लेट विवर्तनिकी=plate tectonic|हिमालय=himalaya|पठार=plateau|मृदा=soil
मिट्टी=soil|नदी=river|महासागर=ocean
हिमनद=glacier|वन=forest|जैव विविधता=biodiversity|पारिस्थितिकी तंत्र=ecosystem
पारितंत्र=ecosystem|पर्यावरण=environment|प्रदूषण=pollution
ग्रीनहाउस प्रभाव=greenhouse effect|ओजोन परत=ozone layer|राष्ट्रीय उद्यान=national park
जनसंख्या=population|नगरीकरण=urbanisation
जाति=caste|जनजाति=tribe|वर्ग=class|धर्म=religion|परिवार=family|विवाह=marriage|नातेदारी=kinship
संस्कृतिकरण=sanskritisation
सामाजिक स्तरीकरण=social stratification|पितृसत्ता=patriarchy|समाजशास्त्र=sociology
संयुक्त राष्ट्र=united nation
"""
_SPELLING = {
    "civilization": "civilisation",
    "privatization": "privatisation",
    "liberalization": "liberalisation",
}
_SPELLING |= {
    "globalization": "globalisation",
    "urbanization": "urbanisation",
    "sanskritization": "sanskritisation",
}


def hindi_stem(word: str) -> str:
    """Without nukta, and with one spelling for a nasal before a consonant and for the last vowel sign."""
    word = word.replace("\u093c", "").replace("ँ", "ं")
    word = re.sub("[ङञणनम]्(?=[क-भ])", "ं", word)
    for ending in _ENDINGS:
        if word.endswith(ending) and len(word) - len(ending) >= 2:
            return word[: -len(ending)]
    return word


def _table() -> dict[tuple[str, ...], tuple[str, ...]]:
    table = {}
    for pair in _TERMS.replace("\n", "|").split("|"):
        if pair:
            hindi, english = pair.split("=")
            table[tuple(hindi_stem(w) for w in hindi.split())] = tuple(english.split())
    return table


_TABLE = _table()
_LONGEST = max(map(len, _TABLE))
_ENGLISH = frozenset(word for term in _TABLE.values() for word in term)


def is_hindi(term: str) -> bool:
    return bool(_DEVANAGARI.search(term))


def crosses(term: str) -> bool:
    """Whether a Hindi and an English book can both name it: a word of the table, or a number."""
    return all(word in _ENGLISH or word[0].isdigit() for word in term.split())


def to_shared_terms(found: list[str]) -> list[str]:
    """Hindi words stemmed and, where the table knows the term, given its English name."""
    out: list[str] = []
    at = 0
    found = [w.translate(_DIGITS) for w in found]
    stems = [hindi_stem(w) if _DEVANAGARI.search(w) else "" for w in found]
    while at < len(found):
        if not stems[at]:
            out.append(_SPELLING.get(found[at], found[at]))
            at += 1
            continue
        for size in range(min(_LONGEST, len(found) - at), 0, -1):
            english = _TABLE.get(tuple(stems[at : at + size]))
            if english:
                out.extend(english)
                at += size
                break
        else:
            if found[at] not in _COMMON:
                out.append(stems[at])
            at += 1
    return out
