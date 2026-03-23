<div align="center">

# 🥗 NutriSocial

### *Where Social Meets Smart Nutrition*

[![React](https://img.shields.io/badge/React-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://reactjs.org/)
[![Vite](https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![TailwindCSS](https://img.shields.io/badge/Tailwind-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![MongoDB](https://img.shields.io/badge/MongoDB-47A248?style=for-the-badge&logo=mongodb&logoColor=white)](https://www.mongodb.com/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://python.org/)
[![Google](https://img.shields.io/badge/Google_OAuth-4285F4?style=for-the-badge&logo=google&logoColor=white)](https://console.cloud.google.com/)
[![Gemini](https://img.shields.io/badge/Gemini_AI-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)](https://ai.google.dev/)

---

*An AI-powered social platform that blends community, personalized wellness, and intelligent meal planning into one seamless experience.*

</div>

---

## 📖 About

**NutriSocial** isn't just another social feed; it's a full-stack wellness companion. Users connect through shared content and real-time chat while an AI assistant helps them eat smarter with personalized recipe suggestions, food scanning, and auto-generated weekly meal plans matched to their nutritional goals.

---

## ✨ Features

<table>
<tr>
<td width="50%">

### 🔐 Google Authentication
Secure one-tap sign-in via Google OAuth.
Zero passwords stored — ever.

### 🤖 AI Recipe Bot
Ask the chef anything. Get recipes generated
on the fly based on your macro targets.

### 📅 Weekly Meal Planner
Auto-builds a full 7-day plan with
drag-and-drop meal swapping.

### 📸 Food Scanner
Snap a photo → get instant nutrition
breakdown powered by AI vision.

</td>
<td width="50%">

### 📊 Nutrition Tracker
Log meals, track macros & micronutrients,
and get deficiency alerts in real time.

### 💬 Real-Time Chat
Instant messaging with contextual
recipe discussions baked in.

### 🔊 Text-to-Speech
AI responses read aloud with
natural voice via ElevenLabs.

### 📱 Fully Responsive
Pixel-perfect experience across
desktop, tablet, and mobile.

</td>
</tr>
</table>

---

## 🛠️ Tech Stack

<table>
<tr>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=react" width="48" height="48" alt="React" />
<br><strong>React</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=vite" width="48" height="48" alt="Vite" />
<br><strong>Vite</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=tailwind" width="48" height="48" alt="Tailwind" />
<br><strong>Tailwind</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=nodejs" width="48" height="48" alt="Node.js" />
<br><strong>Node.js</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=express" width="48" height="48" alt="Express" />
<br><strong>Express</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=python" width="48" height="48" alt="Python" />
<br><strong>FastAPI</strong>
</td>
<td align="center" width="96">
<img src="https://skillicons.dev/icons?i=mongodb" width="48" height="48" alt="MongoDB" />
<br><strong>MongoDB</strong>
</td>
</tr>
</table>

| Layer | Technologies |
|:---|:---|
| 🎨 **Frontend** | React · Vite · Tailwind CSS · Recharts |
| ⚙️ **Backend** | Node.js · Express · Python · FastAPI |
| 🗄️ **Database** | MongoDB |
| 🧠 **AI** | Google Gemini API |
| 🔑 **Auth** | Google OAuth 2.0 |
| 🗣️ **TTS** | ElevenLabs API |

---

## 🚀 Getting Started

### Prerequisites

> Make sure you have these installed before proceeding:

| Tool | Version |
|:---|:---|
| 📦 Node.js | `v14+` |
| 🐍 Python | `3.9+` |
| 🍃 MongoDB | Latest |

You'll also need API keys from:
- 🧠 [Google Gemini](https://ai.google.dev/)
- 🗣️ [ElevenLabs](https://elevenlabs.io/)
- 🔑 [Google Cloud Console](https://console.cloud.google.com/) (OAuth)

### ⚡ Quick Start

**1️⃣ Clone the repository**
```bash
git clone <repository-url>
cd social-bytes
```

**2️⃣ Install dependencies**
```bash
npm install
```

**3️⃣ Set up environment variables**
```bash
cp .env.example .env
```

Edit `.env` with your credentials:
```env
# Server
PORT=5000
MONGO_URI=your_mongodb_connection_string

# AI
GEMINI_API_KEY=your_gemini_api_key

# Auth
VITE_GOOGLE_CLIENT_ID=your_google_client_id

# Text-to-Speech
VITE_ELEVENLABS_API_KEY=your_elevenlabs_api_key
VITE_ELEVENLABS_VOICE_ID=your_voice_id

# Python Backend
VITE_PYTHON_BACKEND_URL=http://127.0.0.1:8000
```

**4️⃣ Launch the app**
```bash
npm run dev
```

> 🎉 Open [http://localhost:5000](http://localhost:5000) and start exploring!

---

## 📂 Project Structure

```
social-bytes/
│
├── 🎨 client/                # React frontend
│   └── src/
│       ├── components/       # Reusable UI components
│       ├── assets/           # Images & static files
│       └── ...
│
├── ⚙️ server/                # Express API
│   ├── routes/               # REST endpoints
│   ├── models/               # MongoDB schemas
│   └── ...
│
├── 🐍 python-backend/        # FastAPI AI service
│   ├── /chat                 # Recipe generation endpoint
│   └── /scan                 # Food image analysis endpoint
│
├── 📄 .env                   # Environment variables
└── 📖 README.md              # You are here!
```

---

## 🤝 Contributing

Contributions make the open-source community awesome! Any contributions you make are **greatly appreciated**.

1. 🍴 Fork the project
2. 🌿 Create your feature branch (`git checkout -b feature/AmazingFeature`)
3. 💾 Commit your changes (`git commit -m 'Add AmazingFeature'`)
4. 📤 Push to the branch (`git push origin feature/AmazingFeature`)
5. 🔃 Open a Pull Request

---

## 📄 License

Distributed under the **MIT License**. See `LICENSE` for more information.

---

<div align="center">

*Eat smarter. Connect deeper. Live healthier.*

</div>

<div align="center">
  
I had a messy history of API keys, multiple deployments and environment variables in my early commits. For security and professional clarity, I squashed the history/re-initialized the repo before the final submission to ensure a clean, production-ready codebase.

</div>
