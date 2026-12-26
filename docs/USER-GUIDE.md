# UPSC JARVIS — User Guide (Hinglish)

> Ye guide **sirf wahi cheezein** batati hai jo default branch (`claude/gallant-volta-orla5n` @ `1861981`) par **code mein sach mein maujood hain**. Jo features abhi open PR ya branch par hain, unhe saaf alag se mark kiya gaya hai.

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

---

## 3. AI Key aur Local Model Setup

Saari API keys **Electron `safeStorage`** (Windows DPAPI / OS keystore) ke through encrypted `secrets.json` mein save hoti hain (`apps/desktop/src/main/secret-store.ts`). **Koi plaintext fallback nahi hai** — agar OS encryption available nahi hai toh app key save karne se mana kar deta hai.

**Settings** mein:
- **Local Model (`LocalModelCard`):** Offline/local mode ke liye Ollama jaise local endpoint use kar sakte ho.
- **Study AI (`StudyAiCard`):** Configured AI provider ki key save karke **Test AI** button se verify karo (`POST /settings/test-ai`).
- **Privacy guarantee:** Keys renderer code ya ordinary study DB mein plain text mein save nahi hoti.

---

### Live Interview (aapki apni Gemini key se)

`Interview` screen ke sabse upar **Live interview** panel hai. Yeh by default **OFF** hai.

1. Google AI Studio mein apni Gemini API key khud banao (Google ki terms wahan aap khud accept karte ho).
2. Key ko `Settings` ke Gemini field mein save karo. Key kabhi kisi chat ya file mein mat daalo.
3. `Interview` kholo, notice padho aur **I agree, turn on live interview** dabao.
4. Language, pause aur time chuno, headphones lagao aur **Start with the microphone** dabao.
5. **Stop** dabao, galat suni gayi lines theek karo, phir **Save and score** dabao.

- **Kya kahan jaata hai:** Mic on hone ke baad aapki awaaz aur topics Google ke paas jaate hain. Free key par Google is data ko apne products behtar karne ke liye use kar sakta hai aur log ise sun ya padh sakte hain. Score ke liye sirf save kiya hua question aur answer us AI ke paas jaata hai jo aapne Study AI mein chuna hai.
- **Kab band hota hai:** Stop, offline switch, AI off, screen chhodna, window minimise karna, PC lock, ek minute ki khamoshi ya chuna hua time poora hona.
- **Abhi test nahi hua:** asli Gemini Live ke saath call aur Hinglish quality. Automated tests ek nakli server se chalte hain.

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
