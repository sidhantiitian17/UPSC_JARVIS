// Original worked solutions indexed by original booklet, never by OCR row position.
export const solutions: Record<string, [string, string]> = {
  'cs24-7': [
    'For a fixed job, workers × days stays constant. If n workers take 6k days, 5k days require 6n/5 workers. The extra n/5 is 20% of the original workforce. The 1/6 decrease in days uses a different denominator.',
    'काम तय है, इसलिए श्रमिकों की संख्या और दिनों का गुणनफल स्थिर है। यदि n श्रमिक 6k दिन लेते हैं, तो 5k दिनों में 6n/5 श्रमिक चाहिए। अतिरिक्त n/5 श्रमिक मूल संख्या के 20% हैं। दिनों में कमी का प्रतिशत अलग आधार पर निकलता है।'
  ],
  'cs24-8': [
    'Measure the job in 24 units. X completes 4 units per hour, Y and Z each complete 3. X cannot work consecutive hours, so at most three of the first six hours can be X’s. Alternating X and Y yields 21 units. X finishes the last 3 in 45 minutes, for 6 hours 45 minutes total.',
    'कुल काम 24 इकाई मानें। X प्रति घंटे 4 और Y व Z तीन-तीन इकाई करते हैं। लगातार दो घंटे काम नहीं कर सकते, इसलिए पहले छह घंटों में X अधिकतम तीन बार काम करेगा। X और Y को बारी-बारी लगाने पर 21 इकाई पूरी होंगी। बची 3 इकाई X 45 मिनट में करेगा। कुल समय 6 घंटे 45 मिनट है।'
  ],
  'cs24-9': [
    'A trailing zero needs a pair of 2 and 5. In the product of n raised to 2n, the multiples of 5 contribute 10 + 20 + 30 + 40 + 50 factors of 5. The base 25 contributes another 50 because it contains two factors of 5. Even bases supply more than 200 twos, giving 200 zeros.',
    'हर अंतिम शून्य के लिए 2 और 5 की एक जोड़ी चाहिए। n की घात 2n वाले गुणनफल में 5 के गुणजों से 10 + 20 + 30 + 40 + 50 बार 5 आता है। 25 में दो बार 5 है, इसलिए 50 और जोड़ें। सम संख्याओं से 200 से अधिक बार 2 मिलता है। अतः अंत में 200 शून्य हैं।'
  ],
  'cs24-10': [
    'The first n odd numbers sum to n². For n² also to be a cube, each prime exponent of n must be a multiple of three. Thus n is a cube. The first eligible day after day one is 8, when savings reach 64 = 8² = 4³.',
    'पहली n विषम संख्याओं का योग n² होता है। n² के घन भी होने के लिए n के हर अभाज्य गुणनखंड की घात 3 की गुणज होनी चाहिए। इसलिए n स्वयं घन है। पहले दिन के बाद ऐसा पहला दिन 8 जनवरी है, जब बचत 64 = 8² = 4³ होती है।'
  ],
  'cs24-15': [
    '222 = 6 × 37 and 333 = 9 × 37. Both powered terms are multiples of 3 and 37. The first is even and the second odd, so the sum is odd and cannot be divisible by 2.',
    '222 = 6 × 37 और 333 = 9 × 37 हैं। दोनों पद घात लगाने पर भी 3 और 37 से विभाज्य हैं। पहला पद सम और दूसरा विषम है, इसलिए योग विषम है और 2 से विभाज्य नहीं है।'
  ],
  'cs24-16': [
    'Start with 100 litres of honey costing ₹1 per litre. A 20% gain requires revenue of ₹120. At the same selling price per litre, 120 litres of mixture are needed. The extra 20 litres of water equal 20% of the initial honey volume.',
    '100 लीटर शहद का क्रय मूल्य ₹1 प्रति लीटर मानें। 20% लाभ के लिए ₹120 मिलने चाहिए। उसी दर पर 120 लीटर मिश्रण बेचना होगा। इसलिए 20 लीटर पानी मिलाएँ, जो मूल शहद का 20% है।'
  ],
  'cs24-17': [
    'Write 30³⁰ as 3³⁰ × 10³⁰. Removing the final zeros leaves 3³⁰. Powers of 3 end in 3, 9, 7, 1 cyclically. Since 30 leaves remainder 2 on division by 4, the required digit is 9.',
    '30³⁰ = 3³⁰ × 10³⁰ है। अंतिम शून्य हटाने पर 3³⁰ बचेगा। 3 की घातों के इकाई अंक क्रम से 3, 9, 7, 1 होते हैं। 30 को 4 से भाग देने पर शेष 2 आता है, इसलिए अंक 9 है।'
  ],
  'cs24-18': [
    'Subtract the common remainder 1. The divisor must divide both 420 and 426, so it divides their greatest common divisor, 6. The remainder must be smaller than the divisor, excluding 1. The possibilities are 2, 3 and 6.',
    'समान शेष 1 घटाने पर भाजक को 420 और 426 दोनों को पूरा बाँटना होगा। इनका महत्तम समापवर्तक 6 है। शेष भाजक से छोटा होना चाहिए, इसलिए 1 नहीं चलेगा। संभावित भाजक 2, 3 और 6 हैं।'
  ],
  'cs24-19': [
    'Each bottle size must divide both 399 and 532. Their difference is 133, and they equal 3 × 133 and 4 × 133. The common sizes are the divisors of 133 = 7 × 19, namely 1, 7, 19 and 133 litres.',
    'बोतल की क्षमता 399 और 532 दोनों को विभाजित करे। इनका अंतर 133 है और ये क्रमशः 3 × 133 और 4 × 133 हैं। 133 = 7 × 19 के भाजक 1, 7, 19 और 133 हैं। अतः चार क्षमताएँ संभव हैं।'
  ],
  'cs24-20': [
    'The primes below 10 are 2, 3, 5 and 7. Omitting one prime at a time gives three-prime sums of 15, 14, 12 and 10. The units digit can be 5 or 0, but never 9.',
    '10 से छोटे अभाज्य 2, 3, 5 और 7 हैं। एक-एक संख्या छोड़कर तीन अलग अभाज्यों का योग 15, 14, 12 या 10 मिलता है। इकाई अंक 5 या 0 हो सकता है, 9 नहीं।'
  ],
  'cs25-25': [
    'Every composite up to 100 has a prime factor at most 10. Removing multiples of 2, 3, 5 and 7 therefore leaves 1 and the primes greater than 7. Multiples of 9 are already excluded. Of the 25 primes up to 100, remove four and add 1, giving 22.',
    '100 तक हर भाज्य संख्या का कम से कम एक अभाज्य गुणनखंड 10 या उससे छोटा होता है। 2, 3, 5 और 7 के गुणज हटाने पर 1 तथा 7 से बड़े अभाज्य बचते हैं। 9 के गुणज पहले ही हट गए। कुल 25 अभाज्यों में से 4 हटाकर 1 जोड़ें तो 22 मिलते हैं।'
  ],
  'cs25-26': [
    'Maximise the numerator and minimise the denominator independently. The largest sum is 8 + 7 = 15. The smallest difference is 4 − 7 = −3. Their ratio is −5, which is absent from the numerical options.',
    'अधिकतम योग और न्यूनतम अंतर अलग-अलग निकालें। सबसे बड़ा योग 8 + 7 = 15 और सबसे छोटा अंतर 4 − 7 = −3 है। अनुपात −5 है, जो संख्यात्मक विकल्पों में नहीं है।'
  ],
  'cs25-27': [
    'If both primes are odd, the sum is even and greater than 2. For p = 2, testing primes k below 26 gives k = 3, 7, 13, 19. For k = 2, p = 3 gives 11, so 2 is also valid. There are five distinct k values.',
    'दोनों अभाज्य विषम होने पर योग 2 से बड़ा सम होगा। p = 2 रखने पर 26 से छोटे अभाज्यों में k = 3, 7, 13, 19 काम करते हैं। k = 2 और p = 3 से 11 मिलता है, इसलिए 2 भी संभव है। कुल पाँच अलग मान हैं।'
  ],
  'cs25-28': [
    'Factor 1001 as 7 × 11 × 13. Six sets are {1, d, 1001} with d any proper divisor other than 1. Three more are {1, 7, 143}, {1, 11, 91} and {1, 13, 77}. These nine distinct examples all have HCF 1 and LCM 1001. That already establishes more than eight.',
    '1001 = 7 × 11 × 13 है। 1 और 1001 के अलावा इसके छह भाजक हैं। हर ऐसे भाजक d से {1, d, 1001} बनता है। तीन और समूह {1, 7, 143}, {1, 11, 91} और {1, 13, 77} हैं। इन नौ अलग समूहों में हर बार म.स. 1 और ल.स. 1001 है। इसलिए संख्या आठ से अधिक है।'
  ],
  'cs25-29': [
    'Expand the subtraction to get 30 + R − S = 20P + T. The left side cannot exceed 38, so P = 1. Now S = 10 + R − T and T < 6. Requiring distinct nonzero digits other than 1 and 3 leaves (R,S,T) = (2,7,5), (2,8,4) or (4,9,5). Thus there are three pairs.',
    'स्थानमान के अनुसार घटाने पर 30 + R − S = 20P + T है। बायाँ पक्ष अधिकतम 38 हो सकता है, इसलिए P = 1 है। अब S = 10 + R − T और T < 6 है। 1 और 3 से अलग, शून्येतर तथा परस्पर भिन्न अंक रखने पर (R,S,T) के मान (2,7,5), (2,8,4) और (4,9,5) मिलते हैं। अतः तीन युग्म हैं।'
  ],
  'cs25-30': [
    'Group the eighteen positions into blocks of six. Each block can be made identical with one A, two Bs and three Cs in order. Reading the missing positions in ABBCCC repeated three times gives B, C, B, A, C.',
    'अठारह स्थानों को छह-छह के तीन खंडों में बाँटें। हर खंड में क्रम से एक A, दो B और तीन C रखें। ABBCCC को तीन बार लिखने पर रिक्त स्थानों में B, C, B, A, C आते हैं।'
  ],
  'cs25-31': [
    'The passage contrasts exam preparation with questioning, testing evidence and independent thinking. The conclusion calls for redesigning teaching. Neither inadequate funding nor the abolition of classrooms follows from those premises.',
    'गद्यांश परीक्षा की तैयारी की तुलना प्रश्न पूछने, प्रमाण जाँचने और स्वतंत्र चिंतन से करता है। निष्कर्ष शिक्षण पद्धति को नए ढंग से बनाने का है। धन की कमी या कक्षाओं को समाप्त करना इन तर्कों से सिद्ध नहीं होता।'
  ],
  'cs24-31': [
    'The writer challenges the habit of blaming science as an independent actor. Neither human survival without science nor a predetermined future is established. Both proposed claims go beyond the argument.',
    'लेखक विज्ञान को स्वतंत्र कर्ता मानकर दोष देने की प्रवृत्ति पर सवाल उठाता है। विज्ञान के बिना मानव अस्तित्व असंभव होना या भविष्य का पूरी तरह विज्ञान द्वारा तय होना सिद्ध नहीं किया गया है। दोनों दावे गद्यांश से आगे जाते हैं।'
  ],
  'cs24-32': [
    'The final question challenges the idea that scientific progress inevitably causes conflict. The underlying premise is that people shape science and its uses. Only the second assumption is supported.',
    'अंतिम प्रश्न इस धारणा को चुनौती देता है कि वैज्ञानिक प्रगति से संघर्ष अनिवार्य है। आधार यह है कि मनुष्य विज्ञान और उसके उपयोगों को आकार देता है। इसलिए केवल दूसरी धारणा समर्थित है।'
  ],
  'cs24-33': [
    'The merchant discovers which goods travel across cultures and which appeal locally. The analogy applies to values. Travel helps distinguish a shared value from its local expression.',
    'व्यापारी को यात्रा से पता चलता है कि कौन-सी वस्तु हर जगह उपयोगी है और किसकी माँग स्थानीय है। यही उपमा मूल्यों पर लागू होती है। यात्रा साझा मूल्य और उसकी स्थानीय अभिव्यक्ति में भेद सिखाती है।'
  ],
  'cs24-34': [
    'Learning how others express common values supports understanding people and recognising shared principles. Resolving disputes is a stronger practical ability that the passage never promises. Statements 1 and 2 follow.',
    'दूसरे लोग साझा मूल्यों को कैसे व्यक्त करते हैं, यह जानने से मनुष्यों की समझ और समान सिद्धांतों की पहचान बढ़ती है। मतभेद सुलझाने की योग्यता इससे स्वतः सिद्ध नहीं होती। कथन 1 और 2 समर्थित हैं।'
  ],
  'cs24-35': [
    'Let the digits be a and b. Adding 10a + b and 10b + a gives 11(a + b) = 99. Hence a + b = 9. Both digits must be nonzero because the reverse is also two-digit. The first digit can be any integer from 1 to 8.',
    'अंक a और b मानें। संख्या और उसके उलट का योग 11(a + b) = 99 है। अतः a + b = 9 है। उलटी संख्या भी दो अंकों की है, इसलिए कोई अंक शून्य नहीं हो सकता। पहला अंक 1 से 8 तक होने पर आठ संभावनाएँ हैं।'
  ],
  'cs24-36': [
    'Four women average 63 kg, so their combined weight is 252 kg. The six boys together weigh the same. Dividing by six gives a mean of 42 kg. The other two groups are unnecessary.',
    'चार महिलाओं का औसत 63 किलोग्राम है, इसलिए कुल भार 252 किलोग्राम है। छह लड़कों का कुल भार भी इतना ही है। छह से भाग देने पर औसत 42 किलोग्राम आता है। बाकी समूहों के आँकड़े आवश्यक नहीं हैं।'
  ],
  'cs24-37': [
    'The minute hand gains 5.5 degrees per minute. Successive coincidences are 360/5.5 minutes apart. Starting at noon and stepping once each way gives about 10:54:33 and 1:05:27. The next pair lies outside the interval, so there are three meetings including noon.',
    'मिनट की सुई प्रति मिनट 5.5 अंश आगे निकलती है। दो मिलनों के बीच 360/5.5 मिनट लगते हैं। दोपहर 12 बजे से एक अंतर पीछे और आगे जाएँ तो लगभग 10:54:33 और 1:05:27 मिलते हैं। अगला मिलन सीमा के बाहर है। कुल तीन मिलन होते हैं।'
  ],
  'cs24-38': [
    'A matching calendar needs the same starting weekday and the same leap-year status. From January 2025 to January 2031 there are six yearly shifts plus one extra day for 2028. Seven days restore the weekday, and both years are ordinary years.',
    'समान कैलेंडर के लिए आरंभ का वार और वर्ष का प्रकार समान होना चाहिए। जनवरी 2025 से जनवरी 2031 तक छह वर्षों के छह दिन तथा 2028 का एक अतिरिक्त दिन जुड़ते हैं। सात दिन से वार फिर वही होता है और दोनों साधारण वर्ष हैं।'
  ],
  'cs24-39': [
    'In the first product, qs is even. In the second, s is an even factor. In the third, q + r and p + s are both odd because each adds an odd and an even number. Squaring preserves oddness. All three statements hold.',
    'पहले गुणनफल में qs सम है। दूसरे में s सम गुणनखंड है। तीसरे में q + r और p + s दोनों विषम हैं क्योंकि हर योग में एक सम और एक विषम पद है। वर्ग करने से विषमता बनी रहती है। तीनों कथन सही हैं।'
  ],
  'cs24-40': [
    'At 4:25 the minute hand is 25 × 6 = 150 degrees from twelve. The hour hand moves half a degree each minute, reaching 4 × 30 + 25 × 0.5 = 132.5 degrees. The smaller angle is 17.5 degrees.',
    '4:25 पर मिनट की सुई 12 से 25 × 6 = 150 अंश पर है। घंटे की सुई हर मिनट आधा अंश चलती है, इसलिए वह 4 × 30 + 25 × 0.5 = 132.5 अंश पर है। छोटा कोण 17.5 अंश है।'
  ],
  'gs24-1': [
    'The surface absorbs sunlight and emits thermal infrared radiation. Greenhouse gases absorb a large share of that outgoing radiation. Direct absorption of incoming sunlight by the atmosphere supplies less heat than absorption of terrestrial radiation. Thus the first claim is false and the second true. Source: NASA, Climate and Earth’s Energy Budget.',
    'पृथ्वी की सतह सूर्य का प्रकाश ग्रहण कर ऊष्मीय अवरक्त विकिरण छोड़ती है। ग्रीनहाउस गैसें इसके बड़े भाग को सोखती हैं। वायुमंडल सीधे आने वाले सौर विकिरण की तुलना में पार्थिव विकिरण से अधिक ऊष्मा ग्रहण करता है। पहला कथन गलत और दूसरा सही है। स्रोत — नासा, पृथ्वी का ऊर्जा बजट।'
  ],
  'gs24-5': [
    'The relevant comparison is cocoa bean production. Côte d’Ivoire and Ghana are West African producers with large humid tropical growing regions. The North African and southern African pairs do not match the leading producer pair for this exam period. Source: ICCO, March 2024 market report.',
    'प्रश्न कोको बीज के उत्पादन का है। कोत दिवार और घाना पश्चिम अफ्रीका के बड़े उत्पादक हैं, जहाँ आर्द्र उष्णकटिबंधीय खेती के क्षेत्र हैं। उत्तरी और दक्षिणी अफ्रीकी युग्म उस परीक्षा काल के दो अग्रणी उत्पादकों से मेल नहीं खाते। स्रोत — आईसीसीओ, मार्च 2024 की बाज़ार रिपोर्ट।'
  ],
  'gs24-2': [
    'Strong surface heating near the equator drives rising air and deep convection. This vertical transport of heat helps the troposphere extend to greater heights there than near the poles. The second statement gives the mechanism behind the first.',
    'भूमध्य रेखा के पास सतह अधिक गर्म होने से वायु ऊपर उठती है और संवहन ऊँचाई तक होता है। इस ऊर्ध्वाधर ऊष्मा परिवहन से क्षोभमंडल ध्रुवों की तुलना में अधिक ऊँचा होता है। दूसरा कथन पहले का कारण बताता है।'
  ],
  'gs24-4': [
    'In January the Northern Hemisphere continents cool more rapidly than the oceans. A given temperature therefore occurs farther north over the relatively warm sea and farther south over land. The Gulf Stream and North Atlantic Drift carry warm water, so the description of them as cold currents is incorrect.',
    'जनवरी में उत्तरी गोलार्ध की भूमि समुद्र से जल्दी ठंडी होती है। इसलिए समान तापमान अपेक्षाकृत गर्म समुद्र पर अधिक उत्तर और भूमि पर अधिक दक्षिण में मिलता है। गल्फ स्ट्रीम और उत्तरी अटलांटिक प्रवाह गर्म धाराएँ हैं, इसलिए उन्हें ठंडी धाराएँ बताना गलत है।'
  ],
  'gs24-6': [
    'Follow the Ganga east from Prayagraj. The Gomati meets it near Kaithi, the Ghaghara near Chhapra, the Gandak near the Patna–Sonpur area and the Kosi near Kursela. Order confluences along the main river, not tributary sources in the mountains.',
    'प्रयागराज से गंगा के साथ पूर्व की ओर बढ़ें। गोमती कैथी के पास, घाघरा छपरा के पास, गंडक पटना–सोनपुर क्षेत्र में और कोसी कुरसेला के पास मिलती है। क्रम संगम स्थलों से तय करें, पर्वतीय उद्गमों से नहीं।'
  ],
  'gs24-7': [
    'Rainwater absorbs carbon dioxide, forming weak carbonic acid that dissolves carbonate minerals. Dissolved oxygen also oxidises iron-bearing minerals. Carbonation and oxidation are separate chemical processes, and both explain how rain weathers rock.',
    'वर्षा के जल में कार्बन डाइऑक्साइड घुलकर दुर्बल कार्बोनिक अम्ल बनाती है, जो कार्बोनेट खनिजों को घोलता है। घुली ऑक्सीजन लौहयुक्त खनिजों का ऑक्सीकरण करती है। कार्बोनेशन और ऑक्सीकरण दोनों चट्टानों के रासायनिक अपक्षय को समझाते हैं।'
  ],
  'gs24-8': [
    'Germany reaches the North Sea on its northwestern coast, and Norway borders it to the southwest. Finland is on the Baltic system, while Russia has Baltic and Arctic coasts but no North Sea coast. Two countries qualify.',
    'जर्मनी का उत्तर-पश्चिमी और नॉर्वे का दक्षिण-पश्चिमी तट उत्तरी सागर से लगता है। फिनलैंड बाल्टिक सागर से जुड़ा है। रूस के बाल्टिक और आर्कटिक तट हैं, पर उत्तरी सागर का तट नहीं है। इसलिए दो देश सही हैं।'
  ],
  'gs24-9': [
    'Hundru Falls is on the Subarnarekha in the Chota Nagpur Plateau. Dhuandhar is on the Narmada near Jabalpur, outside Malwa. Gersoppa, also called Jog Falls, is on the Sharavathi. A correct river alone does not make the entire row correct.',
    'हुंडरू जलप्रपात छोटानागपुर पठार में स्वर्णरेखा नदी पर है। धुआँधार नर्मदा पर जबलपुर के पास है, मालवा में नहीं। गेरसोप्पा या जोग जलप्रपात शरावती पर है। केवल नदी सही होने से पूरी पंक्ति सही नहीं होती।'
  ],
  'gs24-10': [
    'The Vosges are block mountains in Europe. The Alps are fold mountains, so the first two rows each fail at least one test. The Appalachians in North America and Andes in South America are fold ranges. Two rows match completely.',
    'वॉज यूरोप में स्थित खंड पर्वत हैं। आल्प्स वलित पर्वत हैं। इसलिए पहली दो पंक्तियों में कम से कम एक तथ्य गलत है। उत्तरी अमेरिका के अप्लेशियन और दक्षिणी अमेरिका के एंडीज वलित पर्वत हैं। दो पंक्तियाँ पूरी तरह सही हैं।'
  ],
  'cs25-32': [
    'The argument asks education to adapt to new social and workplace demands. That reasoning assumes higher education must evolve. The author gives no premise connecting the problem to the amount of government funding, so the second assumption is unwarranted.',
    'तर्क है कि शिक्षा को समाज और कार्यक्षेत्र की नई आवश्यकताओं के अनुकूल बनना चाहिए। इसका आधार उच्च शिक्षा का निरंतर बदलना है। समस्या को सरकारी धन की मात्रा से जोड़ने वाला आधार गद्यांश में नहीं है, इसलिए दूसरी धारणा उचित नहीं है।'
  ],
  'cs25-33': [
    'The numerical evidence compares calories in feed with calories recovered from animal products. The author uses it to show inefficient conversion relative to eating plant foods directly. A prescription to replace all animal protein goes beyond that comparison.',
    'आँकड़े पशुओं को खिलाई गई कैलोरी की तुलना पशु उत्पादों से वापस मिलने वाली कैलोरी से करते हैं। इससे सीधे वनस्पति आहार लेने की तुलना में ऊर्जा रूपांतरण की कम दक्षता दिखती है। सभी पशु प्रोटीन हटाने की सलाह इस तुलना से आगे जाती है।'
  ],
  'cs25-34': [
    'Wealthier societies divert more grain to animal feed, and only a fraction of its calories returns as food for people. The second statement follows from combining those two observations. The argument sets no universal policy for the processing industry.',
    'समृद्ध समाज अधिक अनाज पशु आहार में लगाते हैं और उसकी कैलोरी का छोटा भाग ही मनुष्यों के भोजन में वापस आता है। इन दोनों बातों से दूसरी धारणा निकलती है। गद्यांश प्रसंस्करण उद्योग के लिए कोई सार्वभौमिक नीति निर्धारित नहीं करता।'
  ]
}
