# UPSC JARVIS — User Guide (Hinglish)

> **Historical verification scope (27 December 2026):** Is guide ki mool code verification `1861981` snapshot ke liye thi. Neeche ke individual sections alag-alag commits par update hue ho sakte hain; isliye poore guide ko current default branch par end-to-end verified na samjhein. Install, AI permissions, privacy/consent, release status aur platform behaviour ko use karne se pehle exact current commit ke code aur tests se dobara check karein. Private data, real credentials aur owner ke PC par koi test is note se certify nahi hota.
>
> Ye guide source app ke setup aur features ka Hinglish reference hai; historical/open-PR notes ke status badal sakte hain.

---

## 1. Install aur App Chalana (Source App)

Abhi koi public installer published nahi hai (`docs/packaged-sidecar.md`). Windows build hold par hai, isliye source se chalana sabse reliable tareeka hai.

**Prerequisites:**
- **Node.js 22+** aur **pnpm**
- **Python 3.12+** aur **uv**
- **Git**

**Steps:**
```bash
git clone https://github.com/sidhantiitian17/UPSC_JARVIS.git
cd UPSC_JARVIS
pnpm install --frozen-lockfile
pnpm --filter desktop dev
```

App khulte hi Electron desktop window ke saath local Python sidecar (`http://127.0.0.1:<port>`) automatically start hota hai aur per-launch bearer token ke saath protected rehta hai.

---

## 2. Pehli Baar Setup (`Settings` Screen)

Sidebar se **Settings** khol kar ye basic values set karo:

1. **Folders (`library_path` aur `vault_path`):**
   - **Library folder:** Jahan aapki UPSC PDFs rakhi hain. Reader aur library hash-dedupe (SHA-256) yahi folder padhte hain.
   - **Obsidian Vault folder:** Jahan notes/flashcards/monthly compilations `.md` format mein likhe jaate hain.
2. **Exam Date & Study Windows:**
   - Default target **`Prelims 2028`** (`DEFAULT_EXAM_TARGET`). Apni asli exam date set karo — backward planner aur last-60-days mode isi date se chalte hain.
   - Default focus/break **`50` / `10` min** (`DEFAULT_FOCUS_MINUTES`, `DEFAULT_BREAK_MINUTES`).
3. **Sleep Guard & Bad-day Goal:**
   - `SleepCard` se late-night study warning set karo.
   - `GoalsCard` se normal aur bad-day minimum goal minutes set karo.
4. **OpenPets (Optional):**
   - `PetCard` se mode chuno: **Coach / Strict / Silent**. OpenPets na chal raha ho tab bhi JARVIS aaram se chalta hai.

5. **Look of the app (app ka roop):**
   - Settings mein sabse upar teen roop hain: **Graphite** (halka dark, app isi mein khulta hai), **Graphite, black** (poora kaala) aur **Kaanch** (light, peeche academy). Ek click mein badalta hai, font aur text size waisa hi rehta hai.
   - **UPSC logo aur photo:** ye sirf aapke PC par rehte hain, GitHub par nahi. Isi card mein **Add logo and photos** dabao aur `emblem.svg`, `kaanch.jpg` aur `graphite.jpg` ek saath chuno (`.png` aur `.webp` bhi chalte hain, har file 3 MB tak). App unhe apne data folder ke `look` folder mein copy karta hai aur turant dikhata hai. Photo na ho to bhi har screen par roop ke apne rang rehte hain.
   - Photo aur logo har screen ke upar dikhte hain aur page ke saath scroll ho jaate hain. Khuli kitaab, khule web page, ek PYQ sawaal aur Distraction-free mein nahi dikhte.
   - Pehle ke dono rang hat gaye hain. Purana saved roop Graphite mein khulta hai.
   - Window band, chhoti aur poori karne ke button ab upar baayen kone mein teen gol button hain.

---

## 3. AI Key aur Local Model Setup

Saari API keys **Electron `safeStorage`** (Windows DPAPI / OS keystore) ke through encrypted `secrets.json` mein save hoti hain (`apps/desktop/src/main/secret-store.ts`). **Koi plaintext fallback nahi hai** — agar OS encryption available nahi hai toh app key save karne se mana kar deta hai.

**Settings** mein:
- **Local Model (`LocalModelCard`):** Offline/local mode ke liye Ollama jaise local endpoint use kar sakte ho.
- **Study AI (`StudyAiCard`):** Configured AI provider ki key save karke **Test AI** button se verify karo (`POST /settings/test-ai`).
- **Privacy guarantee:** Keys renderer code ya ordinary study DB mein plain text mein save nahi hoti.

---

### Panel Room (interview ka kamra)

`Interview` screen ke sabse upar **Panel room** hai.

1. **See the panel** dabao. Paanch member full screen mein dikhte hain, sample sawaal poochte hain, aur jo poochta hai uske lips hilte hain. Iske liye internet nahi chahiye. `Esc` se bahar aao.
2. Phone par apne agent ke saath interview ke liye apne interview server ka address (ant mein `/mcp` ho to bhi chalega) aur code daalo, **Save these choices** dabao, notice padho aur **I agree** dabao. Phir **Prepare interview** aur **Open the room**.
3. Call ke baad **Get the result** dabao, galat suni gayi lines theek karo, phir **Save on this PC**.

- **Log asli nahi hain:** members AI se banaye hue kalpanik log hain. Jis PC mein 3D nahi chalta, wahan drawn panel dikhta hai.
- **Chhote actions:** beech beech mein koi member note likhta hai, page padhta hai ya haath hilata hai. PC ki setting mein reduced motion on ho to ye band rehte hain.
- **Dobara Prepare:** pichhle interview ka result save ya delete hone tak naya interview nahi banta, taaki result kho na jaye.
- **DAF:** **Fill in my DAF** dabao, naam, padhai, optional, hobbies, kaam, attempts wagairah bharo aur **Save profile** dabao. Sirf wahi bharo jo batana ho. Ye aapke PC par rehta hai. Board aapko isi naam se bulayega.
- **Tayari ka level:** Foundation, Developing, Advanced ya Board-ready. Ye cover kiye syllabus, revision aur pichhle interviews ke score se banta hai. Wahi chhota hissa gina jaata hai jiski reading ka recall check aapne pass kiya ho. Jab tak kuch gina nahi gaya, level "not known yet" dikhta hai, zero nahi. Poori heading par tag ki hui reading kisi ek hisse mein nahi ginti. Ye andaaza hai, UPSC ki bhavishyavani nahi.
- **Sawaal:** DAF, aapke topics aur cover kiye syllabus se. Interview ke baad agent batata hai ki jawab kis level ke the, kya kamzor tha aur kya achha.
- **Trial:** ye shuru se on hai. Tab server ko sirf aapka naam jaata hai, baaki DAF, padhai aur level banawati hote hain. Apna DAF aur level bhejna ho to **Trial** ka tick hatao aur notice phir se maano. Server par interview taiyaar ho to tick nahi badalta: pehle uska result save karo ya **Delete on the server** dabao.
- **Kya bahar jaata hai:** sirf jab aap haan karte ho, tab topics, choices aur DAF aur padhai ka record (jo aapne tick kiya ho) aapke server ko jaate hain. Room mic use nahi karta.
- **Abhi test nahi hua:** asli server, asli phone call aur Windows PC.

---

### Ek subject ki kai books saath padhna

1. **Study** mein **Books of a subject** par **Add a subject** dabao, naam likho aur us subject ki books chuno (zyada se zyada 12).
2. Koi bhi ek book padho. Upar **Other books** mein baaki books ka page aur pehle shabd dikhte hain. Ek click mein wahi topic us book mein khulta hai. Screen par hamesha ek hi book rehti hai.
3. Wapas aane par wahi lines dikhti hain jahan chhoda tha. Topic kai jagah ho to **Next place** agli jagah dikhata hai.
4. Page par line chuno: **Bookmark**, **Doubt** ya **Ask**. Doubt tab tak khula rehta hai jab tak aap **Understood** na dabao. Sab lines Study mein **Lines to come back to** mein milti hain.
5. **Ask what these books say** saari books ke points laata hai, book aur page ke saath.

- **AI kab chalta hai:** sirf jab aap poochte ho, aur sirf wahi AI jo aapne Settings mein chuna hai. Topic dhoondhne mein AI ya internet nahi lagta. AI band ho to books ki wahi jagahen dikhti hain.
- **Kab galat ho sakta hai:** khuli textbooks par 100 mein lagbhag 77 baar pehli koshish sahi rahi. App ko pakka na ho to "maybe" likhti hai, aur Hindi aur English book ke beech hamesha. Topic na mile to saaf likhti hai, aur sirf sabse paas ka page dikhane ko kehti hai. Phir bhi milte julte chapter par kabhi kabhi galat page pakka dikh sakta hai, isliye list mein us jagah ke pehle shabd dekho.
- **Scanned book:** pehle uska OCR karo. Uski line par bookmark ya doubt abhi nahi lagta.

---

## 4. YouTube Lecture Search Key

Focus Browser mein lecture search (`apps/sidecar/src/jarvis/lecture_search.py`) ke liye ek optional YouTube API key use hoti hai:

- **Secret name:** `youtube_lecture_search_key`
- **Storage:** Electron `safeStorage` (encrypted). Save karte waqt backend `valid_youtube_key()` se format check karta hai (`apps/sidecar/src/jarvis/routers/settings.py`).
- **Without key:** Embedded Focus Browser (`browser-screen.tsx`), ad/Shorts blocking (`focus-ads.ts`), aur lecture notes panel bina search key ke bhi kaam karte hain — sirf automated API search ke liye key chahiye.

---

## 5. Telegram Setup (Secrets Ready, Features In-Flight)

Default branch (`1861981`) par **Telegram ke teen secret slots** already `safeStorage` mein validated hain (`apps/sidecar/src/jarvis/routers/settings.py`):

| Secret Name | Format Check | Kis kaam ke liye |
|---|---|---|
| `telegram_api_id` | Digits (`1–12` chars) | Telegram library sync (in-flight, Claude lane) |
| `telegram_api_hash` | 32 hex chars | Telegram library sync (in-flight, Claude lane) |
| `telegram_bot_token` | `<digits>:<token>` | Phone nudges (`sendPlan` + quick MCQ polls) |

**Current status (`1861981`):**
- Default branch par sirf encrypted secret storage & validation hai.
- **Phone nudges (M13.8):** Open **PR #32** (`antigravity/telegram-nudges-m13-8`) — default OFF, token `safeStorage`-only, IST daily scheduler.
- **Telegram library (M10.3–M10.5):** Claude ki lane mein chal raha hai (protected-content bypass **nahi** hai).

---

## 6. Backup, Full Copy, aur Restore

JARVIS do tarah ke **private, unencrypted ZIP backups** support karta hai (`apps/desktop/src/main/study-backup.ts`, `full-copy-client.ts`, `study-restore.ts`):

1. **Study DB Backup (`Settings` → Privacy Panel):**
   - Sirf SQLite study database export hota hai (answers, excerpts, notes, paths). Original PDFs, vault files, aur credential files (`secrets.json`) copy **nahi** hote.
2. **Full Study Copy (`format_version: 2`):**
   - Database + PDFs + Obsidian vault notes + lecture list ko ek ZIP mein pack karta hai.
   - Start karne se pehle app aapko **total counts aur byte sizes** dikhata hai.
3. **Safe Restore (`study-restore.ts`):**
   - Restore hamesha ek **nayi `.db` file** mein hota hai (active profile overwrite **nahi** hota; existing file par HTTP `409` milta hai).
   - Full copy restore karte waqt PDFs/notes ek naye `<name>-files` folder mein jaate hain; purana vault/library unchanged rehta hai.
   - Har restore se pehle **SHA-256 digest, SQLite schema version, aur integrity check** chalta hai. Purane schema ke backup ke liye explicit upgrade confirmation maanga jaata hai.
   - **Privacy tip:** Unencrypted ZIP mein aapke private study records aur excerpts hote hain — ise hamesha private local folder mein rakho, shared/public cloud drive mein nahi.

---

## 7. Quick Troubleshooting

- **`sidecar-not-ready`:** Check karo ki `uv` aur Python 3.12 installed hain aur local port block nahi hai.
- **Backup/Restore `invalid`:** File path local absolute `.zip` / `.db` hona chahiye (Windows par drive letter jaise `C:\...` zaroori hai; UNC/network paths rejected hain).
- **Key save fail (`encryption-unavailable`):** OS keystore / DPAPI available nahi hai — security ke liye app plaintext fallback allow nahi karta.
