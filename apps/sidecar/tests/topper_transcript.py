"""A made-up strategy talk in the shape of YouTube's copied transcript: a time line, then a caption line."""

_LINES = """\
0:00|namaste dosto welcome back to the channel
0:04|aaj hum baat karenge mains answer writing ki
0:09|mera naam yahan zaroori nahi hai
0:13|main bas apna tareeka bata raha hoon jo
0:17|maine teen saal pehle shuru kiya tha
0:22|bahut log poochte hain sir 7 minute mein
0:26|answer kaise complete karein
0:30|to chaliye shuru karte hain
0:34|sabse pehle question ko do baar padho aur
0:39|directive word ke neeche line lagao
0:43|discuss hai ya critically examine hai
0:47|dono alag cheezein maangte hain
0:52|main khud pehle attempt mein yahi galti karta tha
0:58|directive dekhta hi nahi tha
1:03|uske baad rough mein 30 second ka chhota sa
1:08|outline banao teen heading likh lo bas
1:14|isse aap beech mein atkoge nahi
1:19|phir introduction likho do line mein
1:24|ek definition ya ek data point de do
1:29|lambi kahani mat likho intro mein
1:35|examiner ke paas time nahi hota
1:40|step 3 body ko headings mein todo
1:45|har heading question ka ek hissa answer kare
1:51|yeh sabse important cheez hai
1:56|agar question mein do part hain to do heading
2:02|dono part ko barabar jagah do
2:08|main ek example deta hoon
2:12|federalism wala question lo
2:16|usme centre state dono side aani chahiye
2:22|phir har point ke saath ek example do
2:27|koi committee report ya article ka number
2:33|bina example ke point khokhla lagta hai
2:39|uske baad ek chhota diagram ya flowchart banao
2:45|sirf wahan jahan jagah bachti ho
2:50|geography mein map to zaroor banao
2:56|thoda paani peete hain
3:00|haan to kahan the hum
3:04|step 5 counter view zaroor likho
3:09|critically wale question mein dono taraf ka
3:14|paksh dikhana padta hai
3:19|ek line mein limitation bhi chalegi
3:25|then keywords ko underline karo
3:30|poora sentence nahi sirf do teen shabd
3:36|pen badalne ki zaroorat nahi
3:42|last mein conclusion likho jo aage ka raasta dikhaye
3:48|way forward likho ya constitutional value se jodo
3:55|nayi baat conclusion mein mat laao
4:01|bahut log yahan naya data daal dete hain
4:07|word limit ka dhyan rakho
4:11|150 words matlab 150 ke aas paas
4:17|main roz do answer likhta tha
4:22|phone doosre kamre mein rakh ke
4:28|bas itna hi tareeka hai mera
4:33|yeh mera tareeka hai koi official rule nahi
4:39|aap apne hisaab se badal lena
4:44|agar video pasand aaye to like kar dena
4:49|aur neeche comment mein apna answer
4:54|daal sakte ho main dekhunga
4:59|milte hain agle video mein
5:03|jai hind"""
TALK = [tuple(line.split("|")) for line in _LINES.splitlines()]
TRANSCRIPT = "\n".join(f"{at}\n{words}" for at, words in TALK)
SPOKEN = " ".join(words for _, words in TALK)
