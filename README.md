# 💎 Maya Baby AI — Apni khud ki website

**Created & Developed by Mr OM PRAKASH** · Vaishali, Bihar, India 🇮🇳
*Intelligence • Kindness • Humanity • Respect*

Ye poora project hai jisse aap Maya Baby AI ko **apne naam, apne domain aur apni API key** par launch kar sakte ho.

## Ismein kya hai
| Cheez | Kaise kaam karti hai |
|---|---|
| 🔐 Login / Signup | Email + password (bcrypt), 30 din ka secure cookie. Pehla account **Admin** banta hai |
| 🤖 AI Chat (streaming) | Backend aapki **Anthropic API key** se chalta hai. Key frontend me kabhi nahi jaati |
| 🧠 Instant / Smart / Deep | 3 models (`.env` me badal sakte ho) |
| 💾 Permanent history | MongoDB me, har user ki chats + settings alag. Naye device par login karte hi wapas |
| 🎙️ Voice | Browser ki speech recognition + speech synthesis (Chrome/Edge best) |
| 📄 PDF / 🖼️ Image | PDF browser me padha jaata hai, image AI vision ko jaati hai |
| 🛠️ Admin Dashboard | `/admin.html` — users, requests, kisi ko disable/enable |
| 🛡️ Safety | Rate limit, daily limit per user, helmet headers |

## Local computer par chalane ke steps
1. **Node.js 18+** install karo (nodejs.org).
2. **MongoDB Atlas** (free) me cluster banao → *Connect → Drivers* se URI copy karo. Network Access me apna IP (ya `0.0.0.0/0`) allow karo.
3. **Anthropic API key** lo: console.anthropic.com → API Keys. (Usage paid hota hai — `DAILY_LIMIT` se kharcha control karo.)
4. Is folder me terminal kholo:
   ```bash
   cp .env.example .env      # phir .env ko edit karke apni values daalo
   npm install
   npm start
   ```
5. Browser me kholo: **http://localhost:3000** → *Naya account banayein* (ye aapka Admin account hoga).

## Internet par launch (website live karna)
**Aasan raasta: Render.com ya Railway.app**
1. Is folder ko **GitHub** par push karo (`.env` push mat karna — `.gitignore` me already hai).
2. Render → *New → Web Service* → apna repo chuno.
   - Build command: `npm install`
   - Start command: `npm start`
3. *Environment* me `.env.example` wali saari values daalo, aur `COOKIE_SECURE=true` rakho.
4. Deploy hote hi aapko `https://....onrender.com` link milega.
5. **Apna domain** (jaise `mayababy.in`): domain kharido → Render *Custom Domains* me add karo → DNS me bataya record lagao. HTTPS apne aap milta hai.

(Docker/VPS par chalana ho to `Dockerfile` diya hua hai.)

## Launch se pehle zaroor karo ✅
- [ ] `JWT_SECRET` lamba aur random rakho. `.env` kisi ko mat do, GitHub par mat daalo.
- [ ] `DAILY_LIMIT` sochkar rakho (API ka kharcha aapke account se hota hai).
- [ ] **Privacy Policy** aur **Terms** page banao (users ki chats store hoti hain) — ye zaroori hai.
- [ ] Apna Admin account turant banao (pehla signup Admin hota hai).
- [ ] Kuch dost-rishtedaron se pehle test karwao.

## Jo abhi isme NAHI hai (agla step)
- 🌦️ Live weather, 📰 news, 🗺️ interactive maps (APIs lagani hongi)
- 🎨 Asli AI image generation / 🪄 photo editor (image-API chahiye)
- 🔊 Studio jaisi awaaz (ElevenLabs / OpenAI TTS)
- ✉️ Email verification, password reset, phone OTP login
- 💳 Payments / plans

## Folder
```
server.js            ← backend (auth, AI proxy, MongoDB, admin)
public/index.html    ← aapki website (Maya Baby AI)
public/claude-shim.js← website ko aapke backend se jodta hai
public/admin.html    ← admin dashboard
.env.example         ← settings ka namuna
Dockerfile
```
Voice ki bhasha badalni ho (English): browser console me `localStorage.mb_lang="en-IN"` chalao.
