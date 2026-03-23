import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import { XAxis, YAxis, Tooltip, ResponsiveContainer, BarChart, Bar, Cell, CartesianGrid } from "recharts";
import { GoogleOAuthProvider, GoogleLogin } from '@react-oauth/google';

// ─── CONFIG ─────────────────────────────────────────────────────────
const CONFIG = {
  GEMINI_API_KEY: import.meta.env.VITE_GEMINI_API_KEY || "YOUR_GEMINI_API_KEY",
  ELEVENLABS_API_KEY: import.meta.env.VITE_ELEVENLABS_API_KEY || "YOUR_ELEVENLABS_API_KEY",
  ELEVENLABS_VOICE_ID: import.meta.env.VITE_ELEVENLABS_VOICE_ID,
  API_URL: import.meta.env.VITE_API_URL || "http://localhost:3001",
  GOOGLE_CLIENT_ID: import.meta.env.VITE_GOOGLE_CLIENT_ID || "YOUR_GOOGLE_CLIENT_ID",
  // Python backend for AI recipe generation (teammate's addition)
  PYTHON_BACKEND_URL: import.meta.env.VITE_PYTHON_BACKEND_URL || "http://127.0.0.1:8000",
};

// ─── MongoDB API helper (talks to our Express backend) ──────────
const api = {
  getRecipes: async () => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/recipes`); return await r.json(); }
    catch (e) { console.log("Backend not running, using local data"); return null; }
  },
  postRecipe: async (recipe) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/recipes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(recipe) }); return await r.json(); }
    catch (e) { return null; }
  },
  rateRecipe: async (id, stars, username) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/recipes/${id}/rate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ stars, username }) }); return await r.json(); }
    catch (e) { return null; }
  },
  getUserRatings: async (username) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/ratings/${username}`); return await r.json(); }
    catch (e) { return {}; }
  },
  addComment: async (id, user, text, stars = null) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/recipes/${id}/comment`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ user, text, stars }) }); return await r.json(); }
    catch (e) { return null; }
  },
  getLogs: async (username) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/logs/${username}`); return await r.json(); }
    catch (e) { return null; }
  },
  postLog: async (log) => {
    try { const r = await fetch(`${CONFIG.API_URL}/api/logs`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(log) }); return await r.json(); }
    catch (e) { return null; }
  },
  deleteLog: async (id) => {
    try { await fetch(`${CONFIG.API_URL}/api/logs/${id}`, { method: "DELETE" }); return true; }
    catch (e) { return false; }
  },
};

// ─── Python Backend API (for AI recipe chat) ──────────────────────
const askPythonBackend = async (message, userId) => {
  try {
    const r = await fetch(`${CONFIG.PYTHON_BACKEND_URL}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user_id: userId, message }),
    });
    if (!r.ok) throw new Error(`Backend error: ${r.status}`);
    return await r.json();
  } catch (e) {
    console.error("Python backend error:", e);
    return null;
  }
};

// ─── Python Backend API (for food scanning) ──────────────────────
const scanImageWithBackend = async (file) => {
  const formData = new FormData();
  formData.append("file", file);

  const r = await fetch(`${CONFIG.PYTHON_BACKEND_URL}/scan`, {
    method: "POST",
    body: formData,
  });

  const data = await r.json().catch(() => null);

  if (!r.ok) {
    throw new Error(data?.detail || `Scan backend error: ${r.status}`);
  }

  return data;
};

// ─── COLORS ─────────────────────────────────────────────────────────
const C = {
  bg: "#0a0f0d", surface: "#131a16", surfaceHover: "#1a2420",
  card: "#162019", border: "#243028", borderLight: "#2d4035",
  accent: "#4ade80", accentDim: "#22c55e",
  glow: "rgba(74,222,128,0.15)", glow2: "rgba(74,222,128,0.08)",
  text: "#e8f0eb", muted: "#8ca898", dim: "#5a7a66",
  warn: "#fbbf24", danger: "#f87171", purple: "#a78bfa",
  blue: "#60a5fa", pink: "#f472b6", orange: "#fb923c", cyan: "#22d3ee",
};

// ─── API HELPERS ────────────────────────────────────────────────────
// Queue ensures only 1 Gemini request at a time (free tier limit)
let geminiQueue = Promise.resolve();

const askGemini = (prompt, imgB64 = null) => {
  const request = async () => {
    const parts = [];
    if (imgB64) parts.push({ inlineData: { mimeType: "image/jpeg", data: imgB64.split(",").pop() } });
    parts.push({ text: prompt });

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
          { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contents: [{ parts }] }) }
        );
        if (r.status === 429) {
          console.warn(`Rate limited, retry ${attempt + 1}/3, waiting ${(attempt + 1) * 3}s...`);
          await new Promise(res => setTimeout(res, (attempt + 1) * 3000));
          continue;
        }
        if (!r.ok) {
          const err = await r.json().catch(() => ({}));
          console.error(`Gemini error ${r.status}:`, err);
          return "API error - check console for details.";
        }
        const d = await r.json();
        return d?.candidates?.[0]?.content?.parts?.[0]?.text || "No response.";
      } catch (e) {
        console.error("Gemini fetch error:", e);
        if (attempt < 2) await new Promise(res => setTimeout(res, (attempt + 1) * 3000));
      }
    }
    return "Rate limited. Wait a few seconds and try again.";
  };
  // Chain onto queue so requests run one at a time
  geminiQueue = geminiQueue.then(request, request);
  return geminiQueue;
};

const speakTTS = async (text) => {
  console.log("ElevenLabs API Key:", CONFIG.ELEVENLABS_API_KEY); // ADD THIS LINE
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${CONFIG.ELEVENLABS_VOICE_ID}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "xi-api-key": CONFIG.ELEVENLABS_API_KEY },
    body: JSON.stringify({ text: text.slice(0, 2000), model_id: "eleven_turbo_v2_5", voice_settings: { stability: 0.5, similarity_boost: 0.75 } }),
  });
  const audio = new Audio(URL.createObjectURL(await r.blob()));
  audio.play();
  return audio;
};

// ─── UTILS ──────────────────────────────────────────────────────────
const dayName = (ago) => { const d = new Date(); d.setDate(d.getDate() - ago); return d.toLocaleDateString("en-US", { weekday: "short" }); };
const dateKey = (ago = 0) => { const d = new Date(); d.setDate(d.getDate() - ago); return d.toISOString().split("T")[0]; };

// Strip markdown formatting from AI responses
const stripMarkdown = (text) => {
  if (!text) return text;
  return text
    .replace(/\*\*([^*]+)\*\*/g, '$1')  // **bold** -> bold
    .replace(/\*([^*]+)\*/g, '$1')       // *italic* -> italic
    .replace(/^#{1,6}\s+/gm, '')         // ## headers -> text
    .replace(/^[\*\-]\s+/gm, '• ')       // * bullets -> • bullets
    .replace(/```[\s\S]*?```/g, '')      // remove code blocks
    .replace(/`([^`]+)`/g, '$1')         // `code` -> code
    .trim();
};

// Get appropriate emoji based on recipe title
const getRecipeEmoji = (title) => {
  const t = (title || "").toLowerCase();

  // Meat/Protein
  if (/steak|beef|ribeye|sirloin|filet/.test(t)) return "🥩";
  if (/chicken|poultry/.test(t)) return "🍗";
  if (/fish|salmon|tuna|cod|tilapia/.test(t)) return "🐟";
  if (/shrimp|prawn|seafood|lobster|crab/.test(t)) return "🦐";
  if (/pork|bacon|ham/.test(t)) return "🥓";
  if (/turkey/.test(t)) return "🦃";

  // Dishes
  if (/pizza/.test(t)) return "🍕";
  if (/burger|hamburger/.test(t)) return "🍔";
  if (/taco|mexican/.test(t)) return "🌮";
  if (/burrito|wrap/.test(t)) return "🌯";
  if (/sushi|japanese/.test(t)) return "🍣";
  if (/ramen|noodle|pho/.test(t)) return "🍜";
  if (/pasta|spaghetti|lasagna|italian/.test(t)) return "🍝";
  if (/rice|fried rice|risotto/.test(t)) return "🍚";
  if (/curry|indian/.test(t)) return "🍛";
  if (/soup|stew|chili/.test(t)) return "🍲";
  if (/salad|greens/.test(t)) return "🥗";
  if (/sandwich|sub|hoagie/.test(t)) return "🥪";
  if (/egg|omelette|frittata|breakfast/.test(t)) return "🍳";
  if (/bean|beans/.test(t)) return "🫘";

  // Desserts
  if (/cake|cupcake/.test(t)) return "🎂";
  if (/cookie/.test(t)) return "🍪";
  if (/pie|tart/.test(t)) return "🥧";
  if (/ice cream|gelato/.test(t)) return "🍨";
  if (/chocolate|brownie/.test(t)) return "🍫";
  if (/donut|doughnut/.test(t)) return "🍩";

  // Healthy/Vegan
  if (/smoothie|shake/.test(t)) return "🥤";
  if (/avocado|guacamole/.test(t)) return "🥑";
  if (/vegan|vegetable|veggie/.test(t)) return "🥬";
  if (/fruit|berry|berries/.test(t)) return "🍓";

  // Default variety
  const defaults = ["🍽️", "🥘", "🍴", "👨‍🍳", "🧑‍🍳"];
  return defaults[Math.floor(Math.random() * defaults.length)];
};

// Decode Google JWT token (no library needed — it's just base64)
const decodeJwt = (token) => {
  try {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(window.atob(base64));
  } catch (e) { return null; }
};

// ─── MEAL PLAN HELPERS ──────────────────────────────────────────────
const getStartOfWeek = (date = new Date()) => {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - d.getDay());
  return d;
};

const getWeekDates = () => {
  const start = getStartOfWeek();
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
};

const toDateKey = (date) => new Date(date).toISOString().split("T")[0];

const isTodayOrFuture = (date) => {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d >= today;
};

const sumMacros = (items) => {
  const total = { calories: 0, protein: 0, carbs: 0, fat: 0 };
  items.forEach(item => {
    total.calories += item.calories || 0;
    total.protein += item.protein || 0;
    total.carbs += item.carbs || 0;
    total.fat += item.fat || 0;
  });
  return total;
};

// Generates a weekly meal plan with 3 meals/day from available recipes
const buildWeeklyPlan = (recipes, weeklyRemaining, foodLog) => {
  const weekDates = getWeekDates();
  const futureDates = weekDates.filter(isTodayOrFuture);
  if (!futureDates.length || !recipes.length) return [];

  const mealTypes = ["Breakfast", "Lunch", "Dinner"];
  const plan = [];
  
  // Shuffle recipes for variety
  const shuffled = [...recipes].sort(() => Math.random() - 0.5);
  
  // Track recently used recipes to avoid repetition
  const recentlyUsed = [];
  const maxRecent = Math.min(Math.floor(recipes.length * 0.6), 10); // Don't repeat recent 60% or last 10

  futureDates.forEach((date) => {
    const key = toDateKey(date);

    mealTypes.forEach((mealType) => {
      // Filter out recently used recipes for variety
      let available = shuffled.filter(r => !recentlyUsed.includes(r._id));
      
      // If we've used too many, reset but still try to avoid immediate repeats
      if (available.length === 0) {
        available = shuffled.filter(r => r._id !== recentlyUsed[recentlyUsed.length - 1]);
        if (available.length === 0) available = shuffled;
      }
      
      // Pick randomly from available for more variety
      const randomIndex = Math.floor(Math.random() * available.length);
      const chosen = available[randomIndex];
      if (!chosen) return;

      // Track this recipe as recently used
      recentlyUsed.push(chosen._id);
      if (recentlyUsed.length > maxRecent) recentlyUsed.shift();

      // Estimate macros if not provided (based on calories)
      const cal = chosen.calories || 400;
      const protein = chosen.protein || Math.round(cal * 0.15 / 4); // ~15% calories from protein
      const carbs = chosen.carbs || Math.round(cal * 0.50 / 4);     // ~50% calories from carbs  
      const fat = chosen.fat || Math.round(cal * 0.35 / 9);         // ~35% calories from fat

      plan.push({
        id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        date: key,
        recipeId: chosen._id,
        title: chosen.title,
        image: chosen.image || getRecipeEmoji(chosen.title),
        mealType,
        calories: cal,
        protein,
        carbs,
        fat,
      });
    });
  });

  return plan;
};

// ─── SVG ICONS ──────────────────────────────────────────────────────
const Svg = {
  Camera: () => <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z" /><circle cx="12" cy="13" r="4" /></svg>,
  Chat: () => <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" /></svg>,
  Book: () => <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 016.5 17H20" /><path d="M6.5 2H20v20H6.5A2.5 2.5 0 014 19.5v-15A2.5 2.5 0 016.5 2z" /></svg>,
  User: () => <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2" /><circle cx="12" cy="7" r="4" /></svg>,
  Star: ({ filled }) => <svg width="16" height="16" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" /></svg>,
  Send: () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><line x1="22" y1="2" x2="11" y2="13" /><polygon points="22 2 15 22 11 13 2 9 22 2" /></svg>,
  Vol: () => <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" /><path d="M19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07" /></svg>,
  Plus: () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>,
  Upload: () => <svg width="40" height="40" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" /></svg>,
  Leaf: () => <svg width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M17 8C8 10 5.9 16.17 3.82 21.34l1.89.66.95-2.3c.48.17.98.3 1.34.3C19 20 22 3 22 3c-1 2-8 2.25-13 3.25S2 11.5 2 13.5s1.75 3.75 1.75 3.75" /></svg>,
  Bell: () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9" /><path d="M13.73 21a2 2 0 01-3.46 0" /></svg>,
  X: () => <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>,
  Check: () => <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12" /></svg>,
  Out: () => <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4" /><polyline points="16 17 21 12 16 7" /><line x1="21" y1="12" x2="9" y2="12" /></svg>,
  Warn: () => <svg width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /><line x1="12" y1="9" x2="12" y2="13" /><line x1="12" y1="17" x2="12.01" y2="17" /></svg>,
  Trash: () => <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2" /></svg>,
  Menu: () => <svg width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><line x1="3" y1="12" x2="21" y2="12" /><line x1="3" y1="6" x2="21" y2="6" /><line x1="3" y1="18" x2="21" y2="18" /></svg>,
};

// ─── STYLES ─────────────────────────────────────────────────────────
const st = {
  card: { background: C.card, border: `1px solid ${C.border}`, borderRadius: 20, padding: 28, marginBottom: 20 },
  btn: (v) => ({
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: 8,
    padding: v === "sm" ? "8px 16px" : v === "xs" ? "6px 12px" : "12px 24px",
    borderRadius: 12, border: v === "outline" ? `1px solid ${C.border}` : "none",
    cursor: "pointer", fontSize: v === "sm" || v === "xs" ? 13 : 15,
    fontWeight: 600, fontFamily: "inherit", transition: "all 0.2s",
    background: v === "primary" ? C.accent : v === "danger" ? C.danger : v === "outline" ? "transparent" : C.surface,
    color: v === "primary" || v === "danger" ? C.bg : C.text,
  }),
  inp: { width: "100%", padding: "12px 16px", background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, color: C.text, fontSize: 15, fontFamily: "inherit", outline: "none", boxSizing: "border-box" },
  ta: { width: "100%", padding: "12px 16px", background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, color: C.text, fontSize: 15, fontFamily: "inherit", outline: "none", resize: "vertical", minHeight: 80, boxSizing: "border-box" },
  badge: (c) => ({ display: "inline-block", padding: "4px 10px", borderRadius: 8, fontSize: 11, fontWeight: 600, letterSpacing: "0.5px", textTransform: "uppercase", background: `${c}18`, color: c }),
  nav: (a) => ({ display: "flex", alignItems: "center", gap: 6, padding: "10px 16px", border: "none", borderRadius: 11, cursor: "pointer", fontSize: 14, fontWeight: 500, fontFamily: "inherit", transition: "all 0.25s", background: a ? C.accent : "transparent", color: a ? C.bg : C.muted, boxShadow: a ? `0 2px 12px ${C.glow}` : "none" }),
};

// ─── STAR RATING ────────────────────────────────────────────────────
function Stars({ rating, onRate, interactive, size }) {
  const [hov, setHov] = useState(0);
  return (
    <div style={{ display: "flex", gap: 2, color: C.warn, cursor: interactive ? "pointer" : "default" }}>
      {[1, 2, 3, 4, 5].map(s => (
        <span key={s} onClick={() => interactive && onRate?.(s)}
          onMouseEnter={() => interactive && setHov(s)}
          onMouseLeave={() => interactive && setHov(0)}
          style={{ transform: size === "lg" ? "scale(1.4)" : "scale(1)" }}>
          <Svg.Star filled={(hov || rating) >= s} />
        </span>
      ))}
    </div>
  );
}

// ─── SAMPLE DATA ────────────────────────────────────────────────────
const SAMPLE_RECIPES = [
  { _id: "s1", title: "Avocado Power Bowl", author: "HealthyChef", description: "Nutrient-packed bowl with quinoa, avocado, chickpeas, and tahini drizzle.", ingredients: ["1 cup quinoa", "1 avocado", "1 can chickpeas", "2 tbsp tahini", "Lemon juice"], instructions: "Cook quinoa. Rinse chickpeas. Slice avocado. Assemble and drizzle tahini with lemon.", calories: 520, tags: ["vegan", "high-protein"], rating: 4.5, ratings: [5, 4, 5, 4], comments: [{ user: "FitFoodie", text: "I add sriracha!", time: "2h ago" }], image: "\u{1F951}", createdAt: new Date().toISOString() },
  { _id: "s2", title: "Berry Protein Smoothie", author: "SmoothieQueen", description: "Antioxidant-rich smoothie with berries, Greek yogurt, and protein powder.", ingredients: ["1 cup berries", "1/2 cup Greek yogurt", "1 scoop protein", "1 cup almond milk"], instructions: "Blend all ingredients until smooth.", calories: 310, tags: ["quick", "breakfast"], rating: 4.8, ratings: [5, 5, 5, 4, 5], comments: [{ user: "GymRat", text: "Post-workout staple!", time: "1h ago" }], image: "\u{1FAD0}", createdAt: new Date().toISOString() },
  { _id: "s3", title: "Mediterranean Stuffed Peppers", author: "MedDietFan", description: "Bell peppers stuffed with turkey, brown rice, feta, and sun-dried tomatoes.", ingredients: ["4 bell peppers", "1 lb ground turkey", "1 cup brown rice", "1/2 cup feta"], instructions: "Cook rice. Brown turkey. Mix and stuff peppers. Bake 375F 25 min.", calories: 410, tags: ["mediterranean", "dinner"], rating: 4.3, ratings: [4, 5, 4, 4], comments: [], image: "\u{1FAD1}", createdAt: new Date().toISOString() },
];

const FOODS = [
  { name: "Oatmeal with Berries", calories: 320, protein: 12, carbs: 54, fat: 8, sugar: 18, fiber: 6, vitC: 15, vitD: 0, iron: 3, calcium: 80, vitA: 5, vitB12: 0.2 },
  { name: "Grilled Chicken Salad", calories: 450, protein: 38, carbs: 22, fat: 24, sugar: 6, fiber: 5, vitC: 35, vitD: 0, iron: 2, calcium: 120, vitA: 45, vitB12: 0.3 },
  { name: "Banana", calories: 105, protein: 1.3, carbs: 27, fat: 0.4, sugar: 14, fiber: 3, vitC: 10, vitD: 0, iron: 0.3, calcium: 6, vitA: 1, vitB12: 0 },
  { name: "Salmon with Rice", calories: 580, protein: 42, carbs: 48, fat: 18, sugar: 2, fiber: 1, vitC: 5, vitD: 14, iron: 1, calcium: 25, vitA: 2, vitB12: 4.8 },
  { name: "Greek Yogurt Parfait", calories: 280, protein: 18, carbs: 36, fat: 8, sugar: 22, fiber: 2, vitC: 8, vitD: 1, iron: 0.5, calcium: 200, vitA: 3, vitB12: 1.2 },
  { name: "Turkey Sandwich", calories: 420, protein: 28, carbs: 42, fat: 16, sugar: 8, fiber: 3, vitC: 6, vitD: 0, iron: 2.5, calcium: 150, vitA: 8, vitB12: 1 },
];

function makeSampleWeek() {
  const log = {};
  for (let i = 6; i >= 0; i--) {
    const key = dateKey(i);
    const count = i === 0 ? 2 : 2 + Math.floor(Math.random() * 3);
    log[key] = [];
    for (let m = 0; m < count; m++) {
      const f = FOODS[Math.floor(Math.random() * FOODS.length)];
      const sv = Math.random() > 0.5 ? 1 : Math.round((Math.random() * 1.5 + 0.5) * 10) / 10;
      const entry = { name: f.name, servings: sv, loggedAt: new Date(Date.now() - i * 86400000 + m * 14400000).toISOString() };
      for (const k of ["calories", "protein", "carbs", "fat", "sugar", "fiber", "vitC", "vitD", "iron", "calcium", "vitA", "vitB12"]) {
        entry[k] = k === "calories" ? Math.round(f[k] * sv) : Math.round(f[k] * sv * 10) / 10;
      }
      log[key].push(entry);
    }
  }
  return log;
}

const TIPS = {
  vitC: "citrus fruits, strawberries, bell peppers", vitD: "fatty fish, fortified milk, sunlight",
  iron: "spinach, red meat, lentils", calcium: "dairy, leafy greens, almonds",
  vitA: "sweet potatoes, carrots, spinach", vitB12: "meat, fish, dairy, nutritional yeast",
  protein: "chicken, fish, eggs, beans, yogurt", fiber: "whole grains, beans, berries, veggies",
};

// ═══════════════════════════════════════════════════════════════════
// AUTH MODAL
// ═══════════════════════════════════════════════════════════════════
function AuthModal({ onClose, onAuth }) {
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.7)", backdropFilter: "blur(8px)" }} onClick={onClose}>
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: 36, width: "100%", maxWidth: 420, position: "relative" }} onClick={e => e.stopPropagation()}>
        <button onClick={onClose} style={{ position: "absolute", top: 16, right: 16, background: "transparent", border: "none", color: C.dim, cursor: "pointer" }}><Svg.X /></button>
        <div style={{ textAlign: "center", marginBottom: 28 }}>
          <div style={{ color: C.accent, marginBottom: 8, display: "flex", justifyContent: "center" }}><Svg.Leaf /></div>
          <h2 style={{ fontSize: 24, fontWeight: 700, marginBottom: 4 }}>Welcome to NutriSocial</h2>
          <p style={{ color: C.muted, fontSize: 14 }}>Sign in with Google to track your nutrition</p>
        </div>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 20 }}>
          <GoogleLogin
            onSuccess={(credentialResponse) => {
              const decoded = decodeJwt(credentialResponse.credential);
              if (decoded) {
                onAuth({
                  username: decoded.name || decoded.email?.split('@')[0] || 'User',
                  email: decoded.email,
                  picture: decoded.picture,
                  googleId: decoded.sub,
                  joinedAt: new Date().toISOString(),
                });
              }
            }}
            onError={() => console.error('Google login failed')}
            theme="filled_black"
            size="large"
            text="signin_with"
            shape="pill"
            width="300"
          />
        </div>
        <p style={{ textAlign: "center", fontSize: 12, color: C.dim, margin: 0 }}>No passwords stored. Powered by Google OAuth.</p>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// SERVINGS MODAL
// ═══════════════════════════════════════════════════════════════════
function ServingsModal({ data, onLog, onClose }) {
  const [sv, setSv] = useState(1);
  if (!data) return null;
  const s = (v) => Math.round(v * sv * 10) / 10;
  const sc = { name: data.name };
  for (const k of ["calories", "protein", "carbs", "fat", "sugar", "fiber", "vitC", "vitD", "iron", "calcium", "vitA", "vitB12"]) {
    sc[k] = k === "calories" ? Math.round(data[k] * sv) : s(data[k]);
  }
  const grid = [
    { l: "Calories", v: sc.calories, u: "kcal", c: C.accent }, { l: "Protein", v: sc.protein, u: "g", c: C.blue },
    { l: "Carbs", v: sc.carbs, u: "g", c: C.warn }, { l: "Fat", v: sc.fat, u: "g", c: C.pink },
    { l: "Sugar", v: sc.sugar, u: "g", c: C.orange }, { l: "Fiber", v: sc.fiber, u: "g", c: C.cyan },
  ];
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.7)", backdropFilter: "blur(8px)" }} onClick={onClose}>
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: 32, width: "100%", maxWidth: 480, position: "relative", maxHeight: "90vh", overflowY: "auto" }} onClick={e => e.stopPropagation()}>
        <button onClick={onClose} style={{ position: "absolute", top: 16, right: 16, background: "transparent", border: "none", color: C.dim, cursor: "pointer" }}><Svg.X /></button>
        <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>Log This Meal</h3>
        <p style={{ color: C.muted, fontSize: 14, marginBottom: 24 }}>{data.name}</p>
        <div style={{ marginBottom: 28 }}>
          <label style={{ fontSize: 13, color: C.muted, fontWeight: 600, display: "block", marginBottom: 12 }}>How many servings?</label>
          <div style={{ display: "flex", alignItems: "center", gap: 16, justifyContent: "center" }}>
            <button style={{ ...st.btn("outline"), padding: "10px 16px", fontSize: 20, fontWeight: 700, lineHeight: 1 }} onClick={() => setSv(Math.max(0.25, +(sv - 0.25).toFixed(2)))}>-</button>
            <span style={{ fontSize: 36, fontWeight: 700, color: C.accent, minWidth: 70, textAlign: "center" }}>{sv}</span>
            <button style={{ ...st.btn("outline"), padding: "10px 16px", fontSize: 20, fontWeight: 700, lineHeight: 1 }} onClick={() => setSv(+(sv + 0.25).toFixed(2))}>+</button>
          </div>
          <input type="range" min="0.25" max="5" step="0.25" value={sv} onChange={e => setSv(parseFloat(e.target.value))} style={{ width: "100%", marginTop: 16, accentColor: C.accent }} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, marginBottom: 24 }}>
          {grid.map(m => (
            <div key={m.l} style={{ background: C.surface, borderRadius: 14, padding: "14px 12px", textAlign: "center", border: `1px solid ${C.border}` }}>
              <div style={{ fontSize: 22, fontWeight: 700, color: m.c }}>{m.v}</div>
              <div style={{ fontSize: 10, color: C.dim, textTransform: "uppercase", letterSpacing: 1, marginTop: 2 }}>{m.u}</div>
              <div style={{ fontSize: 12, color: C.muted, marginTop: 4 }}>{m.l}</div>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 12 }}>
          <button style={{ ...st.btn("primary"), flex: 1 }} onClick={() => onLog({ ...sc, servings: sv, loggedAt: new Date().toISOString() })}><Svg.Check /> Log {sv} serving{sv !== 1 ? "s" : ""}</button>
          <button style={st.btn("outline")} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// TRACK RECIPE MODAL (for logging recipes as meals)
// ═══════════════════════════════════════════════════════════════════
function TrackRecipeModal({ recipe, onLog, onClose }) {
  const [portions, setPortions] = useState(1);
  if (!recipe) return null;
  
  // Use recipe calories as base, estimate other macros if not available
  const baseCalories = recipe.calories || 400; // Default estimate
  const baseMacros = {
    name: recipe.title,
    calories: baseCalories,
    protein: recipe.protein || Math.round(baseCalories * 0.1 / 4), // ~10% of calories from protein
    carbs: recipe.carbs || Math.round(baseCalories * 0.5 / 4),     // ~50% of calories from carbs
    fat: recipe.fat || Math.round(baseCalories * 0.35 / 9),        // ~35% of calories from fat
    sugar: recipe.sugar || 8,
    fiber: recipe.fiber || 4,
    vitC: recipe.vitC || 10,
    vitD: recipe.vitD || 2,
    iron: recipe.iron || 3,
    calcium: recipe.calcium || 100,
    vitA: recipe.vitA || 10,
    vitB12: recipe.vitB12 || 1,
  };
  
  const scaled = { name: baseMacros.name };
  for (const k of ["calories", "protein", "carbs", "fat", "sugar", "fiber", "vitC", "vitD", "iron", "calcium", "vitA", "vitB12"]) {
    scaled[k] = k === "calories" ? Math.round(baseMacros[k] * portions) : Math.round(baseMacros[k] * portions * 10) / 10;
  }
  
  const grid = [
    { l: "Calories", v: scaled.calories, u: "kcal", c: C.accent }, { l: "Protein", v: scaled.protein, u: "g", c: C.blue },
    { l: "Carbs", v: scaled.carbs, u: "g", c: C.warn }, { l: "Fat", v: scaled.fat, u: "g", c: C.pink },
  ];
  
  return (
    <div style={{ position: "fixed", inset: 0, zIndex: 200, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.7)", backdropFilter: "blur(8px)" }} onClick={onClose}>
      <div style={{ background: C.card, border: `1px solid ${C.border}`, borderRadius: 24, padding: 32, width: "100%", maxWidth: 480, position: "relative", maxHeight: "90vh", overflowY: "auto" }} onClick={e => e.stopPropagation()}>
        <button onClick={onClose} style={{ position: "absolute", top: 16, right: 16, background: "transparent", border: "none", color: C.dim, cursor: "pointer" }}><Svg.X /></button>
        <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 20 }}>
          <span style={{ fontSize: 36 }}>{recipe.image || "🍽️"}</span>
          <div>
            <h3 style={{ fontSize: 20, fontWeight: 700, marginBottom: 4 }}>Track This Recipe</h3>
            <p style={{ color: C.muted, fontSize: 14, margin: 0 }}>{recipe.title}</p>
          </div>
        </div>
        <div style={{ marginBottom: 28 }}>
          <label style={{ fontSize: 13, color: C.muted, fontWeight: 600, display: "block", marginBottom: 12 }}>How many portions did you eat?</label>
          <div style={{ display: "flex", alignItems: "center", gap: 16, justifyContent: "center" }}>
            <button style={{ ...st.btn("outline"), padding: "10px 16px", fontSize: 20, fontWeight: 700, lineHeight: 1 }} onClick={() => setPortions(Math.max(0.25, +(portions - 0.25).toFixed(2)))}>-</button>
            <span style={{ fontSize: 36, fontWeight: 700, color: C.accent, minWidth: 70, textAlign: "center" }}>{portions}</span>
            <button style={{ ...st.btn("outline"), padding: "10px 16px", fontSize: 20, fontWeight: 700, lineHeight: 1 }} onClick={() => setPortions(+(portions + 0.25).toFixed(2))}>+</button>
          </div>
          <input type="range" min="0.25" max="5" step="0.25" value={portions} onChange={e => setPortions(parseFloat(e.target.value))} style={{ width: "100%", marginTop: 16, accentColor: C.accent }} />
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 10, marginBottom: 24 }}>
          {grid.map(m => (
            <div key={m.l} style={{ background: C.surface, borderRadius: 14, padding: "14px 12px", textAlign: "center", border: `1px solid ${C.border}` }}>
              <div style={{ fontSize: 20, fontWeight: 700, color: m.c }}>{m.v}</div>
              <div style={{ fontSize: 10, color: C.dim, textTransform: "uppercase", letterSpacing: 1, marginTop: 2 }}>{m.u}</div>
              <div style={{ fontSize: 11, color: C.muted, marginTop: 4 }}>{m.l}</div>
            </div>
          ))}
        </div>
        {!recipe.calories && (
          <p style={{ fontSize: 12, color: C.warn, marginBottom: 16, textAlign: "center" }}>
            ⚠️ Nutrition values are estimated. This recipe doesn't have exact calorie data.
          </p>
        )}
        <div style={{ display: "flex", gap: 12 }}>
          <button style={{ ...st.btn("primary"), flex: 1 }} onClick={() => onLog({ ...scaled, servings: portions, loggedAt: new Date().toISOString() })}><Svg.Check /> Log {portions} portion{portions !== 1 ? "s" : ""}</button>
          <button style={st.btn("outline")} onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// MAIN APP
// ═══════════════════════════════════════════════════════════════════
export default function NourishHub() {
  const [tab, setTabRaw] = useState("scan");
  const [scrollPositions, setScrollPositions] = useState({ scan: 0, chat: 0, recipes: 0, profile: 0 });
  
  // Custom setTab that saves scroll position before switching
  const setTab = (newTab) => {
    if (newTab === tab) return;
    // Save current scroll position
    setScrollPositions(prev => ({ ...prev, [tab]: window.scrollY }));
    setTabRaw(newTab);
  };
  
  // Restore scroll position when tab changes
  useEffect(() => {
    // Small delay to ensure content is rendered, then instant scroll
    const timer = setTimeout(() => {
      window.scrollTo({ top: scrollPositions[tab] || 0, behavior: 'instant' });
    }, 10);
    return () => clearTimeout(timer);
  }, [tab]);

  const [user, setUser] = useState(() => {
    // Load user from localStorage on initial render
    try {
      const saved = localStorage.getItem('NutriSocial_user');
      return saved ? JSON.parse(saved) : null;
    } catch { return null; }
  });
  const [showAuth, setShowAuth] = useState(false);
  const [recipes, setRecipes] = useState([]);
  const [foodLog, setFoodLog] = useState({});

  // Persist user to localStorage when it changes
  useEffect(() => {
    if (user) {
      localStorage.setItem('NutriSocial_user', JSON.stringify(user));
    } else {
      localStorage.removeItem('NutriSocial_user');
    }
  }, [user]);

  // Mobile menu state
  const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

  // Scan state
  const [scanFile, setScanFile] = useState(null);
  const [scanImg, setScanImg] = useState(null);
  const [scanTxt, setScanTxt] = useState("");
  const [scanNut, setScanNut] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [showSv, setShowSv] = useState(false);
  const fileRef = useRef(null);
  const camRef = useRef(null);

  // Chat state
  const [msgs, setMsgs] = useState([{ role: "assistant", text: "Hey! I'm your NutriSocial AI assistant. Ask me about recipes, substitutions, meal planning, or nutrition!" }]);
  const [chatIn, setChatIn] = useState("");
  const [chatBusy, setChatBusy] = useState(false);
  const [speaking, setSpeaking] = useState(null);
  const chatEnd = useRef(null);

  // Recipe state
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: "", desc: "", ing: "", inst: "", cal: "", tags: "" });
  const [selR, setSelR] = useState(null);
  const [comment, setComment] = useState("");
  const [userRating, setUserRating] = useState(0); // Track user's rating for current recipe
  const [userRatings, setUserRatings] = useState({}); // Track all recipes user has rated: { recipeId: stars }
  const [recipeSort, setRecipeSort] = useState("recent"); // "recent" or "popular"
  const [hideAiRecipes, setHideAiRecipes] = useState(false);
  const [showTrackModal, setShowTrackModal] = useState(false); // Track recipe modal
  const [showAlerts, setShowAlerts] = useState(false); // Toggle between nutrition stats and alerts
  const [selectedDay, setSelectedDay] = useState(null); // Selected day for nutrition stats (null = today)

  // Meal plan state - load from localStorage
  const [mealPlan, setMealPlan] = useState(() => {
    try {
      const saved = localStorage.getItem('NutriSocial_mealPlan');
      if (saved) {
        const parsed = JSON.parse(saved);
        // Filter out past dates
        const validPlan = parsed.filter(m => {
          const mealDate = new Date(m.date + "T12:00:00");
          const weekStart = getStartOfWeek();
          return mealDate >= weekStart;
        });
        return validPlan;
      }
    } catch (e) { console.log("Could not load meal plan"); }
    return [];
  });
  const [selectedPlanDay, setSelectedPlanDay] = useState(() => toDateKey(new Date()));
  const [showAddMeal, setShowAddMeal] = useState(false);
  const [newMealRecipeId, setNewMealRecipeId] = useState("");
  const [newMealType, setNewMealType] = useState("Dinner");
  const [draggedMeal, setDraggedMeal] = useState(null);

  // Save meal plan to localStorage whenever it changes
  useEffect(() => {
    localStorage.setItem('NutriSocial_mealPlan', JSON.stringify(mealPlan));
  }, [mealPlan]);

  const needAuth = () => { if (user) return true; setShowAuth(true); return false; };

  // ── Load recipes from backend on mount
  useEffect(() => {
    api.getRecipes().then(data => {
      if (data && data.length > 0) setRecipes(data);
    });
  }, []);

  // Fetch user's ratings when they log in
  useEffect(() => {
    if (user?.username) {
      api.getUserRatings(user.username).then(ratings => {
        if (ratings && typeof ratings === 'object') {
          setUserRatings(ratings);
        }
      });
    } else {
      setUserRatings({}); // Clear ratings when logged out
    }
  }, [user]);

  // Fetch user's food logs when they log in
  useEffect(() => {
    if (user?.username) {
      api.getLogs(user.username).then(logs => {
        if (logs && Array.isArray(logs)) {
          // Group logs by date
          const logsByDate = {};
          logs.forEach(log => {
            const date = log.date || dateKey(0);
            if (!logsByDate[date]) logsByDate[date] = [];
            logsByDate[date].push(log);
          });
          setFoodLog(logsByDate);
        }
      });
    } else {
      setFoodLog({}); // Clear logs when logged out
    }
  }, [user]);

  // Handle mobile detection
  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // ── Filtered and sorted recipes
  const filteredRecipes = useMemo(() => {
    let result = [...recipes];

    // Filter out AI recipes if checkbox is checked
    if (hideAiRecipes) {
      result = result.filter(r => !r.tags?.includes("ai-generated"));
    }

    // Sort by recent or popular
    if (recipeSort === "popular") {
      result.sort((a, b) => (b.rating || 0) - (a.rating || 0));
    } else {
      result.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    }

    return result;
  }, [recipes, recipeSort, hideAiRecipes]);

  // ── Daily totals
  const todayK = dateKey(0);
  const selectedDayKey = selectedDay || todayK;
  const selectedDayLogs = useMemo(() => foodLog[selectedDayKey] || [], [foodLog, selectedDayKey]);
  const todayL = useMemo(() => foodLog[todayK] || [], [foodLog, todayK]);
  const totals = useMemo(() => {
    const t = { calories: 0, protein: 0, carbs: 0, fat: 0, sugar: 0, fiber: 0, vitC: 0, vitD: 0, iron: 0, calcium: 0, vitA: 0, vitB12: 0 };
    selectedDayLogs.forEach(m => { for (const k in t) t[k] += (m[k] || 0); });
    for (const k in t) t[k] = Math.round(t[k] * 10) / 10;
    return t;
  }, [selectedDayLogs]);

  const weekD = useMemo(() => {
    const d = [];
    for (let i = 6; i >= 0; i--) { 
      const k = dateKey(i); 
      const dayLabel = i === 0 ? "Today" : dayName(i);
      d.push({ day: dayLabel, calories: Math.round((foodLog[k] || []).reduce((s, m) => s + (m.calories || 0), 0)), date: k }); 
    }
    return d;
  }, [foodLog]);

  // ── Deficiency alerts (useMemo, not useEffect, to avoid render loop)
  const alerts = useMemo(() => {
    const goals = { vitC: 90, vitD: 15, iron: 18, calcium: 1000, vitA: 70, vitB12: 2.4, protein: 50, fiber: 25 };
    const names = { vitC: "Vitamin C", vitD: "Vitamin D", iron: "Iron", calcium: "Calcium", vitA: "Vitamin A", vitB12: "Vitamin B12", protein: "Protein", fiber: "Fiber" };
    const a = [];
    for (const [k, g] of Object.entries(goals)) {
      const pct = ((totals[k] || 0) / g) * 100;
      if (pct < 30) a.push({ type: "critical", nut: names[k], msg: `Very low ${names[k]} today (${Math.round(pct)}% of daily goal).`, tip: TIPS[k] });
      else if (pct < 60) a.push({ type: "warning", nut: names[k], msg: `${names[k]} below target (${Math.round(pct)}%).`, tip: TIPS[k] });
    }
    return a;
  }, [totals]);

  // ── Meal plan computed values
  const weekDates = useMemo(() => getWeekDates(), []);
  const weeklyGoals = { calories: 14000, protein: 700, carbs: 1925, fat: 546 };
  
  const weeklyConsumed = useMemo(() => {
    const weekKeys = weekDates.map(d => toDateKey(d));
    const weekMeals = weekKeys.flatMap(k => foodLog[k] || []);
    return sumMacros(weekMeals);
  }, [foodLog, weekDates]);

  const weeklyRemaining = useMemo(() => ({
    calories: weeklyGoals.calories - weeklyConsumed.calories,
    protein: weeklyGoals.protein - weeklyConsumed.protein,
    carbs: weeklyGoals.carbs - weeklyConsumed.carbs,
    fat: weeklyGoals.fat - weeklyConsumed.fat,
  }), [weeklyConsumed]);

  // Meal plan functions
  const generateMealPlan = () => {
    const plan = buildWeeklyPlan(recipes, weeklyRemaining, foodLog);
    setMealPlan(plan);
    // Set selected day to first future date
    const futureDates = weekDates.filter(isTodayOrFuture);
    if (futureDates.length > 0) setSelectedPlanDay(toDateKey(futureDates[0]));
  };

  const removePlannedMeal = (id) => {
    setMealPlan(prev => prev.filter(item => item.id !== id));
  };

  const addPlannedMeal = () => {
    if (!selectedPlanDay || !newMealRecipeId) return;
    const recipe = recipes.find(r => r._id === newMealRecipeId);
    if (!recipe) return;

    // Estimate macros if not provided
    const cal = recipe.calories || 400;
    const protein = recipe.protein || Math.round(cal * 0.15 / 4);
    const carbs = recipe.carbs || Math.round(cal * 0.50 / 4);
    const fat = recipe.fat || Math.round(cal * 0.35 / 9);

    const newItem = {
      id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      date: selectedPlanDay,
      recipeId: recipe._id,
      title: recipe.title,
      image: recipe.image || getRecipeEmoji(recipe.title),
      mealType: newMealType,
      calories: cal,
      protein,
      carbs,
      fat,
    };

    setMealPlan(prev => [...prev, newItem]);
    setShowAddMeal(false);
    setNewMealRecipeId("");
    setNewMealType("Dinner");
  };

  const openRecipeFromPlan = (recipeId) => {
    const recipe = recipes.find(r => r._id === recipeId);
    if (recipe) {
      setSelR(recipe);
      setTab("recipes");
    }
  };

  // Drag and drop handlers for meal swapping
  const handleDragStart = (meal) => {
    setDraggedMeal(meal);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
  };

  const handleDrop = (targetMeal) => {
    if (!draggedMeal || draggedMeal.id === targetMeal.id) {
      setDraggedMeal(null);
      return;
    }

    // Swap the meal types between dragged and target
    setMealPlan(prev => prev.map(m => {
      if (m.id === draggedMeal.id) {
        return { ...m, mealType: targetMeal.mealType, date: targetMeal.date };
      }
      if (m.id === targetMeal.id) {
        return { ...m, mealType: draggedMeal.mealType, date: draggedMeal.date };
      }
      return m;
    }));
    
    setDraggedMeal(null);
  };

  const handleDragEnd = () => {
    setDraggedMeal(null);
  };

  // ── Scan handlers
  const pickImg = e => {
    const f = e.target.files?.[0];
    if (!f) return;
    setScanFile(f);
    const r = new FileReader();
    r.onload = ev => {
      setScanImg(ev.target.result);
      setScanTxt("");
      setScanNut(null);
    };
    r.readAsDataURL(f);
  };

  const clearScan = () => {
    setScanImg(null);
    setScanFile(null);
    setScanTxt("");
    setScanNut(null);
  };

  const analyze = async () => {
    if (!scanFile) return;
    setScanning(true);
    setScanTxt("");
    setScanNut(null);

    try {
      const data = await scanImageWithBackend(scanFile);
      if (data?.nutrition) {
        setScanNut(data.nutrition);
      } else {
        setScanTxt("Unexpected scan response. Please try again.");
      }
    } catch (e) {
      setScanTxt(e.message || "Could not analyze image.");
    }
    setScanning(false);
  };

  const logMeal = d => {
    setFoodLog(p => ({ ...p, [todayK]: [...(p[todayK] || []), d] }));
    if (user) api.postLog({ ...d, username: user.username, date: todayK });
    setShowSv(false);
    setShowTrackModal(false);
    clearScan();
    setTab("profile");
  };
  const delLog = (i) => {
    const meal = todayL[i];
    setFoodLog(p => ({ ...p, [todayK]: (p[todayK] || []).filter((_, j) => j !== i) }));
    if (meal?._id) api.deleteLog(meal._id);
  };

  // ── Chat handlers
  const sendMsg = async () => {
    if (!chatIn.trim() || chatBusy) return;
    const m = chatIn.trim(); setChatIn(""); setMsgs(p => [...p, { role: "user", text: m }]); setChatBusy(true);
    const userId = user?.username || user?.email || "guest_user";

    // Check if we have recipe context from "Ask Chef AI" button or found recipe
    const recipeContextMsg = msgs.find(msg => msg.recipeContext);
    const foundRecipeMsg = msgs.find(msg => msg.foundRecipe);
    const recipeContext = recipeContextMsg?.recipeContext;
    const foundRecipe = foundRecipeMsg?.foundRecipe;

    // Build the message with recipe context if available
    let messageToSend = m;
    if (recipeContext) {
      messageToSend = `[Recipe context: "${recipeContext.title}" - Ingredients: ${recipeContext.ingredients} - Instructions: ${recipeContext.instructions}]

User question: ${m}`;
    } else if (foundRecipe) {
      messageToSend = `[Recipe context: "${foundRecipe.title}" - Ingredients: ${foundRecipe.ingredients?.join(", ") || "N/A"} - Instructions: ${foundRecipe.instructions || "N/A"}]

User question: ${m}`;
    }

    try {
      // Try Python backend first for recipe-related requests
      const backendResponse = await askPythonBackend(messageToSend, userId);

      if (backendResponse && backendResponse.message) {
        // Build message object with potential found recipe
        const msgObj = {
          role: "assistant",
          text: stripMarkdown(backendResponse.message)
        };

        // If a recipe was found via search, attach it to the message
        if (backendResponse.found_recipe) {
          msgObj.foundRecipe = backendResponse.found_recipe;
        }

        // If backend returned a generated recipe, add it to recipes list AND attach to message
        if (backendResponse.recipe) {
          const recipeCard = {
            _id: backendResponse.recipe_id || `r_${Date.now()}`,
            title: backendResponse.recipe.title,
            author: user?.username || "AI Chef",
            description: backendResponse.recipe.notes || "AI-generated recipe",
            ingredients: backendResponse.recipe.ingredients?.map(x => [x.amount, x.unit, x.item].filter(Boolean).join(" ")) || [],
            instructions: (backendResponse.recipe.steps || []).join("\n"),
            calories: backendResponse.recipe.estimated_calories || 0,
            tags: ["ai-generated"],
            rating: 0, ratings: [], comments: [],
            image: getRecipeEmoji(backendResponse.recipe.title),
            createdAt: new Date().toISOString(),
          };
          setRecipes(prev => {
            const exists = prev.some(r => r._id === recipeCard._id);
            return exists ? prev : [recipeCard, ...prev];
          });
          // Also save to MongoDB backend
          api.postRecipe(recipeCard);

          // Attach to message so View Recipe button appears
          msgObj.foundRecipe = recipeCard;
        }

        setMsgs(p => [...p, msgObj]);
      } else {
        // Fallback to direct Gemini if Python backend unavailable
        const activeRecipe = recipeContext || foundRecipe;
        const baseRules = "Keep response to 2-3 sentences max. Include specific times/temps. NO markdown (no **, ##, or * bullets). Plain text only.";
        const prompt = activeRecipe
          ? `You are NutriSocial AI chef assistant helping with "${activeRecipe.title}". ${baseRules}\n\nUser: ${m}`
          : `You are NutriSocial AI, a friendly nutrition/cooking assistant. ${baseRules}\n\nUser: ${m}`;
        const r = await askGemini(prompt);
        setMsgs(p => [...p, { role: "assistant", text: stripMarkdown(r) }]);
      }
    } catch (e) {
      // Fallback to Gemini on any error
      try {
        const baseRules = "Keep response to 2-3 sentences max. Include specific times/temps. NO markdown (no **, ##, or * bullets). Plain text only.";
        const prompt = recipeContext
          ? `You are NutriSocial AI chef assistant helping with "${recipeContext.title}". ${baseRules}\n\nUser: ${m}`
          : `You are NutriSocial AI, a friendly nutrition/cooking assistant. ${baseRules}\n\nUser: ${m}`;
        const r = await askGemini(prompt);
        setMsgs(p => [...p, { role: "assistant", text: stripMarkdown(r) }]);
      } catch (e2) {
        setMsgs(p => [...p, { role: "assistant", text: "Something went wrong! Make sure either the Python backend or Gemini API is available." }]);
      }
    }
    setChatBusy(false);
  };
  const speak = async (t, id) => { setSpeaking(id); try { const a = await speakTTS(t); a.onended = () => setSpeaking(null); } catch (e) { setSpeaking(null); } };
  useEffect(() => { chatEnd.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  // ── Recipe handlers
  const postRecipe = async () => {
    if (!needAuth()) return;
    const recipeData = { title: form.title, author: user.username, description: form.desc, ingredients: form.ing.split("\n").filter(Boolean), instructions: form.inst, calories: parseInt(form.cal) || 0, tags: form.tags.split(",").map(t => t.trim()).filter(Boolean), rating: 0, ratings: [], comments: [], image: ["\u{1F37D}\u{FE0F}", "\u{1F957}", "\u{1F372}", "\u{1F958}", "\u{1F35B}"][Math.floor(Math.random() * 5)], createdAt: new Date().toISOString() };
    const saved = await api.postRecipe(recipeData);
    const r = saved?._id ? saved : { ...recipeData, _id: "r_" + Date.now() };
    setRecipes(p => [r, ...p]); setShowForm(false); setForm({ title: "", desc: "", ing: "", inst: "", cal: "", tags: "" });
  };
  const rate = (id, stars) => {
    if (!needAuth()) return; // Require login to rate
    
    const previousRating = userRatings[id];
    
    // If clicking the same star, remove the rating
    if (previousRating === stars) {
      setUserRating(0);
      setUserRatings(prev => {
        const updated = { ...prev };
        delete updated[id];
        return updated;
      });
      // Remove user's rating from the recipe
      const upd = r => {
        if (r._id !== id) return r;
        const nr = [...(r.ratings || [])];
        const idx = nr.lastIndexOf(previousRating); // Remove the last occurrence of their rating
        if (idx > -1) nr.splice(idx, 1);
        return { ...r, ratings: nr, rating: nr.length > 0 ? Math.round(nr.reduce((a, b) => a + b, 0) / nr.length * 10) / 10 : 0 };
      };
      setRecipes(p => p.map(upd)); if (selR?._id === id) setSelR(p => upd(p));
      api.rateRecipe(id, 0, user.username);
      return;
    }
    
    // If user already rated, update their rating
    if (previousRating) {
      setUserRating(stars);
      setUserRatings(prev => ({ ...prev, [id]: stars }));
      // Replace old rating with new one
      const upd = r => {
        if (r._id !== id) return r;
        const nr = [...(r.ratings || [])];
        const idx = nr.lastIndexOf(previousRating);
        if (idx > -1) nr[idx] = stars; // Replace old rating
        else nr.push(stars); // Fallback: add if not found
        return { ...r, ratings: nr, rating: Math.round(nr.reduce((a, b) => a + b, 0) / nr.length * 10) / 10 };
      };
      setRecipes(p => p.map(upd)); if (selR?._id === id) setSelR(p => upd(p));
      api.rateRecipe(id, stars, user.username);
      return;
    }
    
    // New rating
    setUserRating(stars);
    setUserRatings(prev => ({ ...prev, [id]: stars }));
    const upd = r => { if (r._id !== id) return r; const nr = [...(r.ratings || []), stars]; return { ...r, ratings: nr, rating: Math.round(nr.reduce((a, b) => a + b, 0) / nr.length * 10) / 10 }; };
    setRecipes(p => p.map(upd)); if (selR?._id === id) setSelR(p => upd(p));
    api.rateRecipe(id, stars, user.username);
  };
  const addCmt = (id) => {
    if (!needAuth() || !comment.trim()) return;
    const ratingToAttach = userRatings[id] || (userRating > 0 ? userRating : null);
    const c = { user: user.username, text: comment.trim(), time: "Just now", stars: ratingToAttach };
    const upd = r => r._id === id ? { ...r, comments: [...(r.comments || []), c] } : r;
    setRecipes(p => p.map(upd)); if (selR?._id === id) setSelR(p => ({ ...p, comments: [...(p.comments || []), c] })); setComment("");
    api.addComment(id, user.username, c.text, c.stars);
  };

  // Take recipe to Chef AI chat
  const askChefAboutRecipe = (recipe) => {
    // Store recipe context for follow-up questions
    const recipeContext = {
      title: recipe.title,
      ingredients: recipe.ingredients?.join(", ") || "N/A",
      instructions: recipe.instructions || "N/A",
      calories: recipe.calories || "Unknown"
    };

    // Clear chat history and start fresh with AI greeting
    const greeting = `I see you have questions about "${recipe.title}"! 🍳

I can help you with:
• Substitutions - swap ingredients for dietary needs or what you have on hand
• Preparation tips - techniques to make this dish even better
• Scaling - adjust portions up or down
• Nutrition info - calories, macros, healthier alternatives

What would you like to know?`;

    setMsgs([
      { role: "assistant", text: greeting, recipeContext } // Store context for follow-ups
    ]);
    setSelR(null);
    setUserRating(0);
    setTab("chat");
  };

  const delRecipe = async (id) => {
    if (!window.confirm("Are you sure you want to delete this recipe?")) return;
    setRecipes(p => p.filter(r => r._id !== id));
    if (selR?._id === id) setSelR(null);
    await api.deleteRecipe(id, user?.username);
  };
  //override push
  //nothing burger pt 2

  const critN = alerts.filter(a => a.type === "critical").length;

  // ═══════════════════════════════════════════════════════════════
  // RENDER: SCAN
  // ═══════════════════════════════════════════════════════════════
  const renderScan = () => (
    <div>
      <div style={{ textAlign: "center", marginBottom: isMobile ? 20 : 32 }}>
        <h2 style={{ fontSize: isMobile ? 22 : 28, fontWeight: 700, marginBottom: 8 }}>Food Scanner</h2>
        <p style={{ color: C.muted, fontSize: isMobile ? 13 : 15, maxWidth: 500, margin: "0 auto" }}>Snap a photo of your meal. AI estimates calories and nutrition, then log it.</p>
      </div>
      {!scanImg ? (
        <div style={{ ...st.card, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", minHeight: isMobile ? 220 : 280, cursor: "pointer", borderStyle: "dashed", borderWidth: 2, borderColor: C.borderLight, background: C.glow2 }} onClick={() => fileRef.current?.click()}>
          <Svg.Upload />
          <p style={{ color: C.muted, marginTop: 16, fontSize: isMobile ? 14 : 16, fontWeight: 500 }}>Click to upload a food photo</p>
          <p style={{ color: C.dim, fontSize: 13, marginTop: 4 }}>JPG, PNG or use camera</p>
          <input ref={fileRef} type="file" accept="image/*" onChange={pickImg} style={{ display: "none" }} />
          <div style={{ display: "flex", gap: 12, marginTop: 24 }}>
            <button style={st.btn("primary")} onClick={e => { e.stopPropagation(); fileRef.current?.click(); }}>Upload</button>
            <button style={st.btn("outline")} onClick={e => { e.stopPropagation(); camRef.current?.click(); }}><Svg.Camera /> Camera</button>
            <input ref={camRef} type="file" accept="image/*" capture="environment" onChange={pickImg} style={{ display: "none" }} />
          </div>
        </div>
      ) : (
        <div>
          <div style={{ ...st.card, textAlign: "center" }}>
            <img src={scanImg} alt="Food" style={{ maxWidth: "100%", maxHeight: 350, borderRadius: 16, objectFit: "cover", boxShadow: "0 8px 32px rgba(0,0,0,0.4)" }} />
            <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 20 }}>
              <button style={st.btn("primary")} onClick={analyze} disabled={scanning}>{scanning ? "Analyzing..." : "Analyze Calories"}</button>
              <button style={st.btn("outline")} onClick={clearScan}>Clear</button>
            </div>
          </div>

          {scanning && <div style={{ ...st.card, textAlign: "center" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 12 }}><div style={{ width: 24, height: 24, border: `3px solid ${C.border}`, borderTopColor: C.accent, borderRadius: "50%", animation: "spin 1s linear infinite" }} /><span style={{ color: C.muted }}>Analyzing image...</span></div></div>}

          {scanTxt && !scanNut && (
            <div style={{ ...st.card }}>
              <div style={{ color: C.danger, whiteSpace: "pre-wrap" }}>{scanTxt}</div>
            </div>
          )}

          {scanNut && (
            <div style={{ ...st.card, position: "relative" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start", marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
                <span style={st.badge(C.accent)}>Estimated Macros</span>
                <span style={{ fontSize: 12, color: C.dim, fontStyle: "italic" }}>Tap any value to edit</span>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2, 1fr)", gap: 12, marginBottom: 20 }}>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 50 }}>Name:</strong>
                  <input
                    type="text"
                    value={scanNut.name}
                    onChange={e => setScanNut({ ...scanNut, name: e.target.value })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none" }}
                  />
                </div>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 60 }}>Calories:</strong>
                  <input
                    type="number"
                    value={scanNut.calories}
                    onChange={e => setScanNut({ ...scanNut, calories: parseFloat(e.target.value) || 0 })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none", maxWidth: 80 }}
                  />
                </div>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 55 }}>Protein:</strong>
                  <input
                    type="number"
                    value={scanNut.protein}
                    onChange={e => setScanNut({ ...scanNut, protein: parseFloat(e.target.value) || 0 })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none", maxWidth: 60 }}
                  />
                  <span style={{ color: C.muted }}>g</span>
                </div>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 45 }}>Carbs:</strong>
                  <input
                    type="number"
                    value={scanNut.carbs}
                    onChange={e => setScanNut({ ...scanNut, carbs: parseFloat(e.target.value) || 0 })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none", maxWidth: 60 }}
                  />
                  <span style={{ color: C.muted }}>g</span>
                </div>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 30 }}>Fat:</strong>
                  <input
                    type="number"
                    value={scanNut.fat}
                    onChange={e => setScanNut({ ...scanNut, fat: parseFloat(e.target.value) || 0 })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none", maxWidth: 60 }}
                  />
                  <span style={{ color: C.muted }}>g</span>
                </div>
                <div style={{ background: C.surface, padding: 12, borderRadius: 12, display: "flex", alignItems: "center", gap: 8 }}>
                  <strong style={{ minWidth: 40 }}>Fiber:</strong>
                  <input
                    type="number"
                    value={scanNut.fiber}
                    onChange={e => setScanNut({ ...scanNut, fiber: parseFloat(e.target.value) || 0 })}
                    style={{ flex: 1, background: C.card, border: `1px solid ${C.border}`, borderRadius: 8, padding: "6px 10px", color: C.text, fontSize: 14, outline: "none", maxWidth: 60 }}
                  />
                  <span style={{ color: C.muted }}>g</span>
                </div>
              </div>

              <div style={{ borderTop: `1px solid ${C.border}`, paddingTop: 20, display: "flex", gap: 12 }}>
                <button style={{ ...st.btn("primary"), flex: 1 }} onClick={() => { if (!needAuth()) return; setShowSv(true); }}><Svg.Check /> Log This Meal</button>
                <button style={st.btn("outline")} onClick={clearScan}>Dismiss</button>
              </div>
            </div>
          )}
        </div>
      )}
      <style>{`@keyframes spin{to{transform:rotate(360deg)}}`}</style>
    </div>
  );

  // ═══════════════════════════════════════════════════════════════
  // RENDER: CHAT
  // ═══════════════════════════════════════════════════════════════

  // Helper to view a found recipe
  const viewFoundRecipe = (foundRecipe) => {
    // Find the recipe in our recipes list or use the found recipe data directly
    const existingRecipe = recipes.find(r => r._id === foundRecipe._id);
    if (existingRecipe) {
      setSelR(existingRecipe);
    } else {
      setSelR(foundRecipe);
    }
    setTab("recipes");
  };
  // nothing  burger
  const renderChat = () => (
    <div style={{ display: "flex", flexDirection: "column", height: isMobile ? "calc(100vh - 160px)" : "calc(100vh - 200px)" }}>
      <div style={{ textAlign: "center", marginBottom: isMobile ? 12 : 20 }}>
        <h2 style={{ fontSize: isMobile ? 22 : 28, fontWeight: 700, marginBottom: 8 }}>AI Chef Assistant</h2>
        <p style={{ color: C.muted, fontSize: isMobile ? 13 : 15 }}>{isMobile ? "Recipes, meal plans & nutrition" : "Recipes, substitutions, meal plans, nutrition - with voice!"}</p>
      </div>
      <div style={{ flex: 1, overflowY: "auto", padding: isMobile ? 4 : 8, display: "flex", flexDirection: "column", gap: isMobile ? 12 : 16 }}>
        {msgs.map((m, i) => (
          <div key={i} style={{ display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start" }}>
            <div style={{ maxWidth: isMobile ? "90%" : "80%" }}>
              <div style={{ padding: isMobile ? "12px 14px" : "14px 18px", borderRadius: m.role === "user" ? "20px 20px 6px 20px" : "20px 20px 20px 6px", background: m.role === "user" ? C.accent : C.card, color: m.role === "user" ? C.bg : C.text, border: m.role === "user" ? "none" : `1px solid ${C.border}`, fontSize: isMobile ? 14 : 15, lineHeight: 1.6, whiteSpace: "pre-wrap", position: "relative", paddingRight: m.role === "assistant" ? (isMobile ? 36 : 40) : undefined }}>
                {m.text}
                {m.role === "assistant" && (
                  <button 
                    onClick={() => speak(m.text, i)} 
                    style={{ 
                      position: "absolute", 
                      top: 8, 
                      right: 8, 
                      background: speaking === i ? `${C.accent}20` : "transparent", 
                      border: "none", 
                      cursor: "pointer", 
                      color: speaking === i ? C.accent : C.dim, 
                      padding: 6, 
                      borderRadius: 8,
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center"
                    }}
                    title="Read aloud"
                  >
                    <Svg.Vol />
                  </button>
                )}
              </div>
              {/* Show View Recipe button if this message has a found recipe */}
              {m.foundRecipe && (
                <div style={{ marginTop: 10, padding: isMobile ? "10px 12px" : "12px 16px", background: C.surface, borderRadius: 12, border: `1px solid ${C.border}`, display: "flex", alignItems: "center", gap: isMobile ? 8 : 12 }}>
                  <div style={{ fontSize: isMobile ? 28 : 32 }}>{m.foundRecipe.image || "🍽️"}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 2 }}>{m.foundRecipe.title}</div>
                    <div style={{ fontSize: 12, color: C.dim }}>by {m.foundRecipe.author} {m.foundRecipe.rating > 0 && `• ${m.foundRecipe.rating}★`}</div>
                  </div>
                  <button
                    style={{ ...st.btn("primary"), fontSize: 13, padding: "8px 14px" }}
                    onClick={() => viewFoundRecipe(m.foundRecipe)}
                  >
                    View Recipe
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        {chatBusy && <div style={{ padding: "14px 18px", borderRadius: "20px 20px 20px 6px", background: C.card, border: `1px solid ${C.border}`, color: C.muted, alignSelf: "flex-start" }}><span style={{ animation: "pulse 1.5s infinite" }}>Thinking...</span></div>}
        <div ref={chatEnd} />
      </div>
      <div style={{ display: "flex", gap: 10, padding: "16px 0 0", borderTop: `1px solid ${C.border}`, marginTop: 8 }}>
        <input value={chatIn} onChange={e => setChatIn(e.target.value)} onKeyDown={e => e.key === "Enter" && !e.shiftKey && sendMsg()} placeholder="Ask about recipes, nutrition..." style={{ ...st.inp, flex: 1 }} />
        <button style={st.btn("primary")} onClick={sendMsg} disabled={chatBusy}><Svg.Send /></button>
      </div>
      <style>{`@keyframes pulse{0%,100%{opacity:1}50%{opacity:.4}}`}</style>
    </div>
  );

  // ═══════════════════════════════════════════════════════════════
  // RENDER: RECIPES
  // ═══════════════════════════════════════════════════════════════
  const renderRecipes = () => (
    <div>
      <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", justifyContent: "space-between", alignItems: isMobile ? "flex-start" : "center", marginBottom: 20, gap: 12 }}>
        <div><h2 style={{ fontSize: isMobile ? 22 : 28, fontWeight: 700, marginBottom: 4 }}>Community Recipes</h2><p style={{ color: C.muted, fontSize: isMobile ? 13 : 15 }}>Share, rate, and discover healthy recipes</p></div>
        <button style={{ ...st.btn("primary"), fontSize: isMobile ? 13 : 14 }} onClick={() => { if (!needAuth()) return; setShowForm(!showForm); }}><Svg.Plus /> Post Recipe</button>
      </div>
      {showForm && (
        <div style={{ ...st.card, marginBottom: 24, border: `1px solid ${C.accentDim}40` }}>
          <h3 style={{ fontSize: 18, fontWeight: 600, marginBottom: 20, color: C.accent }}>Share a New Recipe</h3>
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 14 }}>
              <input style={st.inp} placeholder="Recipe title *" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} />
              <input style={st.inp} placeholder="Calories" type="number" value={form.cal} onChange={e => setForm({ ...form, cal: e.target.value })} />
            </div>
            <input style={st.inp} placeholder="Short description" value={form.desc} onChange={e => setForm({ ...form, desc: e.target.value })} />
            <textarea style={st.ta} placeholder="Ingredients (one per line)" value={form.ing} onChange={e => setForm({ ...form, ing: e.target.value })} />
            <textarea style={st.ta} placeholder="Instructions (one per line)" value={form.inst} onChange={e => setForm({ ...form, inst: e.target.value })} />
            <input style={st.inp} placeholder="Tags (comma separated)" value={form.tags} onChange={e => setForm({ ...form, tags: e.target.value })} />
            <div style={{ display: "flex", gap: 12 }}>
              <button style={{ ...st.btn("primary"), opacity: form.title ? 1 : 0.5 }} onClick={postRecipe} disabled={!form.title}>Publish</button>
              <button style={st.btn("outline")} onClick={() => setShowForm(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
      {selR ? (
        <div>
          <div style={{ display: "flex", gap: 8, marginBottom: 20, flexWrap: "wrap" }}>
            <button style={{ ...st.btn("outline"), fontSize: 13, padding: isMobile ? "8px 12px" : "12px 24px" }} onClick={() => { setSelR(null); setUserRating(0); }}>← Back</button>
            <button style={{ ...st.btn("primary"), fontSize: 13, padding: isMobile ? "8px 12px" : "12px 24px" }} onClick={() => askChefAboutRecipe(selR)}><Svg.Chat /> {isMobile ? "Chef" : "Ask Chef AI"}</button>
            <button style={{ ...st.btn("primary"), fontSize: 13, padding: isMobile ? "8px 12px" : "12px 24px", background: C.blue }} onClick={() => { if (!needAuth()) return; setShowTrackModal(true); }}><Svg.Plus /> Track</button>
          </div>
          <div style={st.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "start" }}>
              <div>
                <div style={{ fontSize: 48, marginBottom: 12 }}>{selR.image}</div>
                <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 8 }}>
                  <h2 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{selR.title}</h2>
                  {user && user.username === selR.author && (
                    <button style={{ ...st.btn("xs"), background: `${C.danger}20`, color: C.danger, border: "none" }} onClick={() => delRecipe(selR._id)}><Svg.Trash /> Delete</button>
                  )}
                </div>
                <p style={{ color: C.muted, fontSize: 14, marginBottom: 8 }}>by {selR.author}</p>
              </div>
              {selR.calories > 0 && <div style={{ background: C.glow, borderRadius: 16, padding: "12px 20px", textAlign: "center" }}><div style={{ fontSize: 28, fontWeight: 700, color: C.accent }}>{selR.calories}</div><div style={{ fontSize: 12, color: C.muted }}>cal</div></div>}
            </div>
            <p style={{ color: C.muted, lineHeight: 1.6, marginBottom: 20 }}>{selR.description}</p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 20 }}>{selR.tags?.map(t => <span key={t} style={st.badge(C.accent)}>{t}</span>)}</div>
            <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 20, marginBottom: 24 }}>
              <div><h4 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12, color: C.accent }}>Ingredients</h4>{selR.ingredients?.map((x, i) => <div key={i} style={{ padding: "8px 0", borderBottom: `1px solid ${C.border}`, fontSize: 14 }}>{x}</div>)}</div>
              <div>
                <h4 style={{ fontSize: 15, fontWeight: 600, marginBottom: 12, color: C.accent }}>Instructions</h4>
                <div style={{ fontSize: 14, lineHeight: 1.8, color: C.muted }}>
                  {selR.instructions?.split(/(?=\d+\.\s)/).filter(Boolean).map((step, i) => (
                    <p key={i} style={{ marginBottom: 12 }}>{step.trim()}</p>
                  ))}
                </div>
              </div>
            </div>
            <div style={{ padding: isMobile ? 16 : 20, background: C.surface, borderRadius: 14, marginBottom: 20, display: "flex", alignItems: "center", gap: isMobile ? 12 : 20, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, color: C.muted, fontWeight: 500 }}>Rate:</span>
              <Stars rating={userRatings[selR._id] || userRating || selR.rating} interactive onRate={s => rate(selR._id, s)} size="lg" />
              <span style={{ fontSize: 14, color: C.dim }}>({selR.ratings?.length || 0})</span>
              {userRatings[selR._id] ? (
                <span style={{ fontSize: 12, color: C.accent, fontWeight: 500 }}>{isMobile ? `You: ${userRatings[selR._id]}★` : `You rated: ${userRatings[selR._id]}★`} {!isMobile && <span style={{ color: C.dim, fontWeight: 400 }}>(click to change or remove)</span>}</span>
              ) : userRating > 0 ? (
                <span style={{ fontSize: 12, color: C.accent, fontWeight: 500 }}>Your rating: {userRating}★</span>
              ) : null}
            </div>
            <div>
              <h4 style={{ fontSize: 15, fontWeight: 600, marginBottom: 16 }}>Comments ({selR.comments?.length || 0})</h4>
              {selR.comments?.map((c, i) => (
                <div key={i} style={{ padding: "12px 16px", background: C.surface, borderRadius: 12, marginBottom: 10, border: `1px solid ${C.border}` }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <span style={{ fontWeight: 600, fontSize: 14, color: C.accent }}>{c.user}</span>
                      {c.stars && <div style={{ display: "flex", alignItems: "center", gap: 4 }}><Stars rating={c.stars} /><span style={{ fontSize: 11, color: C.warn }}>{c.stars}★</span></div>}
                    </div>
                    <span style={{ fontSize: 12, color: C.dim }}>{c.time}</span>
                  </div>
                  <p style={{ fontSize: 14, color: C.muted, margin: 0 }}>{c.text}</p>
                </div>
              ))}
              {(userRatings[selR._id] || userRating > 0) && <p style={{ fontSize: 12, color: C.accent, marginBottom: 8 }}>Your {userRatings[selR._id] || userRating}★ rating will be shown with your comment</p>}
              <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
                <input style={{ ...st.inp, flex: 1 }} placeholder={user ? "Add a comment..." : "Log in to comment..."} value={comment} onChange={e => setComment(e.target.value)} onKeyDown={e => e.key === "Enter" && addCmt(selR._id)} disabled={!user} />
                <button style={{ ...st.btn("primary"), opacity: user ? 1 : 0.5 }} onClick={() => addCmt(selR._id)} disabled={!user}>Post</button>
              </div>
              {!user && <p style={{ fontSize: 12, color: C.dim, marginTop: 8, cursor: "pointer" }} onClick={() => setShowAuth(true)}>Log in to comment</p>}
            </div>
          </div>
        </div>
      ) : (
        <div>
          {/* Sorting tabs and filter */}
          <div style={{ display: "flex", flexDirection: isMobile ? "column" : "row", justifyContent: "space-between", alignItems: isMobile ? "stretch" : "center", marginBottom: 20, gap: 12 }}>
            <div style={{ display: "flex", gap: 4, background: C.surface, borderRadius: 12, padding: 4, border: `1px solid ${C.border}` }}>
              <button
                style={{
                  padding: isMobile ? "8px 12px" : "8px 16px",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                  fontSize: isMobile ? 12 : 13,
                  fontWeight: 500,
                  fontFamily: "inherit",
                  background: recipeSort === "recent" ? C.accent : "transparent",
                  color: recipeSort === "recent" ? C.bg : C.muted,
                  transition: "all 0.2s",
                  flex: isMobile ? 1 : "none"
                }}
                onClick={() => setRecipeSort("recent")}
              >
                Recent
              </button>
              <button
                style={{
                  padding: isMobile ? "8px 12px" : "8px 16px",
                  borderRadius: 8,
                  border: "none",
                  cursor: "pointer",
                  fontSize: isMobile ? 12 : 13,
                  fontWeight: 500,
                  fontFamily: "inherit",
                  background: recipeSort === "popular" ? C.accent : "transparent",
                  color: recipeSort === "popular" ? C.bg : C.muted,
                  transition: "all 0.2s",
                  flex: isMobile ? 1 : "none"
                }}
                onClick={() => setRecipeSort("popular")}
              >
                Popular
              </button>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: C.muted }}>
              <input
                type="checkbox"
                checked={hideAiRecipes}
                onChange={e => setHideAiRecipes(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: C.accent, cursor: "pointer" }}
              />
              Hide AI-generated
            </label>
          </div>

          <div style={{ display: "grid", gap: 16 }}>
            {filteredRecipes.length === 0 ? (
              <div style={{ ...st.card, textAlign: "center", padding: "40px 20px" }}>
                <p style={{ color: C.muted, fontSize: 15 }}>No recipes found</p>
                <p style={{ color: C.dim, fontSize: 13, marginTop: 8 }}>
                  {hideAiRecipes ? "Try unchecking 'Hide AI-generated' to see more recipes" : "Be the first to post a recipe!"}
                </p>
              </div>
            ) : (
              filteredRecipes.map(r => (
                <div key={r._id} style={{ ...st.card, cursor: "pointer", transition: "all 0.25s", display: "grid", gridTemplateColumns: isMobile ? "auto 1fr" : "auto 1fr auto", gap: isMobile ? 12 : 20, alignItems: "center" }} onClick={() => { setSelR(r); setUserRating(userRatings[r._id] || 0); }} onMouseEnter={e => { e.currentTarget.style.borderColor = C.accentDim; e.currentTarget.style.background = C.surfaceHover; }} onMouseLeave={e => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.background = C.card; }}>
                  <div style={{ fontSize: isMobile ? 36 : 44 }}>{r.image}</div>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: isMobile ? 16 : 18, fontWeight: 600, marginBottom: 4 }}>{r.title}</h3>
                    {!isMobile && <p style={{ fontSize: 13, color: C.muted, marginBottom: 8, lineHeight: 1.5 }}>{r.description?.slice(0, 120)}...</p>}
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <Stars rating={r.rating} />
                      <span style={{ fontSize: 12, color: C.dim }}>{r.rating > 0 ? r.rating.toFixed(1) : "No ratings"}</span>
                      {r.calories > 0 && <span style={{ ...st.badge(C.accent), fontSize: 10 }}>{r.calories} cal</span>}
                      {isMobile && <span style={{ fontSize: 11, color: C.dim }}>by {r.author}</span>}
                    </div>
                  </div>
                  {!isMobile && <div style={{ textAlign: "right" }}><div style={{ fontSize: 12, color: C.dim, marginBottom: 4 }}>by {r.author}</div><div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>{r.tags?.slice(0, 3).map(t => <span key={t} style={{ ...st.badge(t === "ai-generated" ? C.cyan : C.purple), fontSize: 10 }}>{t === "ai-generated" ? "AI Generated" : t}</span>)}</div></div>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );

  // ═══════════════════════════════════════════════════════════════
  // RENDER: PROFILE
  // ═══════════════════════════════════════════════════════════════
  const renderProfile = () => {
    if (!user) return (
      <div style={{ textAlign: "center", paddingTop: 80 }}>
        <div style={{ fontSize: 64, marginBottom: 20 }}>&#x1F512;</div>
        <h2 style={{ fontSize: 28, fontWeight: 700, marginBottom: 12 }}>Sign in to view your profile</h2>
        <p style={{ color: C.muted, fontSize: 15, marginBottom: 28, maxWidth: 400, margin: "0 auto 28px" }}>Track nutrition, view calorie history, and get deficiency alerts.</p>
        <div style={{ display: "flex", justifyContent: "center" }}>
          <GoogleLogin
            onSuccess={(credentialResponse) => {
              const decoded = decodeJwt(credentialResponse.credential);
              if (decoded) {
                setUser({ username: decoded.name || decoded.email?.split('@')[0], email: decoded.email, picture: decoded.picture, googleId: decoded.sub, joinedAt: new Date().toISOString() });
                setShowAuth(false);
              }
            }}
            onError={() => console.error('Google login failed')}
            theme="filled_black"
            size="large"
            text="signin_with"
            shape="pill"
          />
        </div>
      </div>
    );

    const goals = { calories: 2000, protein: 50, carbs: 275, fat: 78, sugar: 50, fiber: 25 };
    const macros = [
      { k: "calories", l: "Calories", u: "kcal", c: C.accent, ico: "\u{1F525}" },
      { k: "protein", l: "Protein", u: "g", c: C.blue, ico: "\u{1F4AA}" },
      { k: "carbs", l: "Carbs", u: "g", c: C.warn, ico: "\u26A1" },
      { k: "fat", l: "Fat", u: "g", c: C.pink, ico: "\u{1F951}" },
      { k: "sugar", l: "Sugar", u: "g", c: C.orange, ico: "\u{1F36C}" },
      { k: "fiber", l: "Fiber", u: "g", c: C.cyan, ico: "\u{1F33E}" },
    ];
    const crits = alerts.filter(a => a.type === "critical");
    const warns = alerts.filter(a => a.type === "warning");

    return (
      <div>
        {/* Profile Header */}
        <div style={{ ...st.card, display: "flex", flexDirection: isMobile ? "column" : "row", alignItems: isMobile ? "flex-start" : "center", justifyContent: "space-between", gap: isMobile ? 16 : 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
            {user.picture ?
              <img src={user.picture} style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover" }} alt={user.username} referrerPolicy="no-referrer" /> :
              <div style={{ width: 64, height: 64, borderRadius: "50%", background: `linear-gradient(135deg,${C.accent},${C.accentDim})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28, fontWeight: 700, color: C.bg }}>{user.username[0].toUpperCase()}</div>
            }
            <div><h2 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>{user.username}</h2><p style={{ color: C.muted, fontSize: 13 }}>{user.email}</p></div>
          </div>
          <button style={{ ...st.btn("outline"), color: C.danger, borderColor: `${C.danger}40` }} onClick={() => { setUser(null); setTab("scan"); }}><Svg.Out /> Log Out</button>
        </div>

        {/* Main two-column layout */}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 20, alignItems: "start" }}>
          {/* Left Column: Weekly Calories + Today's Food Log */}
          <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
            {/* Weekly Calories */}
            <div style={st.card}>
              <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 4 }}>Weekly Calories</h3>
              <p style={{ color: C.dim, fontSize: 13, marginBottom: 20 }}>Past 7 days • Click a day to view stats</p>
              <div style={{ height: 280 }} onClick={(e) => {
                // Get click position relative to chart
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX - rect.left;
                const chartWidth = rect.width - 60; // Account for Y-axis width
                const barIndex = Math.floor((x - 45) / (chartWidth / 7)); // 45 is approx Y-axis offset
                if (barIndex >= 0 && barIndex < 7) {
                  const clickedDay = weekD[barIndex];
                  if (clickedDay) {
                    setSelectedDay(clickedDay.date === todayK ? null : clickedDay.date);
                  }
                }
              }}>
                <style>{`.recharts-bar-rectangle { cursor: pointer !important; }`}</style>
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={weekD} barCategoryGap="25%">
                    <CartesianGrid strokeDasharray="3 3" stroke={C.border} vertical={false} />
                    <XAxis dataKey="day" stroke={C.dim} fontSize={13} tickLine={false} axisLine={false} />
                    <YAxis stroke={C.dim} fontSize={12} tickLine={false} axisLine={false} width={45} />
                    <Tooltip contentStyle={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 12, fontSize: 13 }} labelStyle={{ color: C.text }} itemStyle={{ color: C.accent }} cursor={{ fill: C.glow2, cursor: "pointer" }} />
                    <Bar dataKey="calories" radius={[8, 8, 0, 0]}>
                      {weekD.map((e, i) => (
                        <Cell key={i} fill={e.date === selectedDayKey ? C.accent : `${C.accent}50`} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Today's Food Log */}
            <div style={st.card}>
              <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 16 }}>Today's Food Log</h3>
              {todayL.length === 0 ? (
                <div style={{ textAlign: "center", padding: "32px 0", color: C.dim }}><p style={{ fontSize: 15, marginBottom: 12 }}>No meals logged today</p><button style={st.btn("primary")} onClick={() => setTab("scan")}>Scan Your First Meal</button></div>
              ) : (
                <div style={{ display: "grid", gap: 10 }}>
                  {todayL.map((meal, i) => (
                    <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "14px 16px", background: C.surface, borderRadius: 14, border: `1px solid ${C.border}` }}>
                      <div style={{ flex: 1 }}><div style={{ fontWeight: 600, fontSize: 15, marginBottom: 4 }}>{meal.name}</div><div style={{ fontSize: 12, color: C.dim }}>{meal.servings} serving{meal.servings !== 1 ? "s" : ""} - {new Date(meal.loggedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</div></div>
                      <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
                        <div style={{ textAlign: "right" }}><div style={{ fontSize: 18, fontWeight: 700, color: C.accent }}>{meal.calories}</div><div style={{ fontSize: 10, color: C.dim }}>kcal</div></div>
                        <div style={{ display: "flex", gap: 10 }}>
                          {[{ k: "protein", c: C.blue }, { k: "carbs", c: C.warn }, { k: "fat", c: C.pink }].map(({ k, c }) => (<div key={k} style={{ textAlign: "center" }}><div style={{ fontSize: 13, fontWeight: 600, color: c }}>{Math.round(meal[k])}g</div><div style={{ fontSize: 9, color: C.dim }}>{k[0].toUpperCase()}</div></div>))}
                        </div>
                        <button onClick={e => { e.stopPropagation(); delLog(i); }} style={{ background: "transparent", border: "none", cursor: "pointer", color: C.dim, padding: 4 }}><Svg.Trash /></button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Today's Nutrition / Deficiency Alerts Toggle */}
          <div style={st.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4, flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <h3 style={{ fontSize: 17, fontWeight: 600 }}>
                  {showAlerts ? "Nutrition Alerts" : (selectedDay ? new Date(selectedDay + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }) : "Today's Nutrition")}
                </h3>
                {selectedDay && !showAlerts && (
                  <button 
                    onClick={() => setSelectedDay(null)} 
                    style={{ background: `${C.accent}20`, border: "none", borderRadius: 6, padding: "4px 8px", fontSize: 11, color: C.accent, cursor: "pointer", fontFamily: "inherit" }}
                  >
                    ← Today
                  </button>
                )}
              </div>
              {(crits.length > 0 || warns.length > 0) && !selectedDay && (
                <button
                  onClick={() => setShowAlerts(!showAlerts)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 6,
                    padding: "6px 12px",
                    borderRadius: 8,
                    border: `1px solid ${showAlerts ? C.accent : (crits.length > 0 ? C.danger : C.warn)}40`,
                    background: showAlerts ? `${C.accent}15` : (crits.length > 0 ? `${C.danger}15` : `${C.warn}15`),
                    color: showAlerts ? C.accent : (crits.length > 0 ? C.danger : C.warn),
                    cursor: "pointer",
                    fontSize: 12,
                    fontWeight: 500,
                    fontFamily: "inherit"
                  }}
                >
                  {showAlerts ? (
                    <>📊 View Stats</>
                  ) : (
                    <><Svg.Bell /> {alerts.length} Alert{alerts.length !== 1 ? "s" : ""}</>
                  )}
                </button>
              )}
            </div>
            <p style={{ color: C.dim, fontSize: 13, marginBottom: 20 }}>
              {showAlerts && !selectedDay ? `${alerts.length} nutrition alert${alerts.length !== 1 ? "s" : ""} today` : `${selectedDayLogs.length} meal${selectedDayLogs.length !== 1 ? "s" : ""} logged`}
            </p>
            
            {showAlerts && !selectedDay ? (
              /* Deficiency Alerts View */
              <div style={{ display: "grid", gap: 10 }}>
                {crits.map((n, i) => (
                  <div key={`c${i}`} style={{ padding: "14px 16px", borderRadius: 14, background: `${C.danger}10`, border: `1px solid ${C.danger}25`, display: "flex", alignItems: "start", gap: 12 }}>
                    <div style={{ color: C.danger, marginTop: 2, flexShrink: 0 }}><Svg.Warn /></div>
                    <div><div style={{ fontWeight: 600, fontSize: 14, color: C.danger, marginBottom: 4 }}>{n.nut} - Very Low</div><div style={{ fontSize: 13, color: C.muted, lineHeight: 1.5 }}>{n.msg}</div><div style={{ fontSize: 12, color: C.dim, marginTop: 6 }}>Try: {n.tip}</div></div>
                  </div>
                ))}
                {warns.map((n, i) => (
                  <div key={`w${i}`} style={{ padding: "14px 16px", borderRadius: 14, background: `${C.warn}08`, border: `1px solid ${C.warn}20`, display: "flex", alignItems: "start", gap: 12 }}>
                    <div style={{ color: C.warn, marginTop: 2, flexShrink: 0 }}><Svg.Bell /></div>
                    <div><div style={{ fontWeight: 600, fontSize: 14, color: C.warn, marginBottom: 4 }}>{n.nut} - Below Target</div><div style={{ fontSize: 13, color: C.muted, lineHeight: 1.5 }}>{n.msg}</div><div style={{ fontSize: 12, color: C.dim, marginTop: 6 }}>Try: {n.tip}</div></div>
                  </div>
                ))}
                {alerts.length === 0 && (
                  <div style={{ textAlign: "center", padding: "32px 0", color: C.dim }}>
                    <div style={{ fontSize: 32, marginBottom: 12 }}>✅</div>
                    <p style={{ fontSize: 15 }}>No nutrition alerts!</p>
                    <p style={{ fontSize: 13, marginTop: 4 }}>You're meeting your daily targets.</p>
                  </div>
                )}
              </div>
            ) : (
              /* Today's Nutrition Stats View */
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(2,1fr)", gap: 14 }}>
                {macros.map(m => {
                  const val = totals[m.k] || 0;
                  const pct = Math.min((val / goals[m.k]) * 100, 100);
                  return (
                    <div key={m.k} style={{ background: C.surface, borderRadius: 16, padding: "18px 16px", border: `1px solid ${C.border}` }}>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}><span style={{ fontSize: 20 }}>{m.ico}</span><span style={{ fontSize: 11, color: C.dim }}>{Math.round(pct)}%</span></div>
                      <div style={{ fontSize: 26, fontWeight: 700, color: m.c, marginBottom: 2 }}>{Math.round(val)}</div>
                      <div style={{ fontSize: 12, color: C.muted, marginBottom: 10 }}>{m.l} <span style={{ color: C.dim }}>/ {goals[m.k]}{m.u}</span></div>
                      <div style={{ height: 6, borderRadius: 3, background: `${m.c}15`, overflow: "hidden" }}><div style={{ height: "100%", borderRadius: 3, background: m.c, width: `${pct}%`, transition: "width 0.5s" }} /></div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Meal Plan Section */}
        <div style={st.card}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 20 }}>
            <div>
              <h3 style={{ fontSize: 17, fontWeight: 600, marginBottom: 4 }}>Weekly Meal Plan</h3>
              <p style={{ color: C.dim, fontSize: 13 }}>Plan your meals • Drag to swap positions</p>
            </div>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <button style={st.btn("primary")} onClick={generateMealPlan}>
                <Svg.Plus /> Generate Plan
              </button>
              {mealPlan.length > 0 && (
                <button style={st.btn("outline")} onClick={() => setShowAddMeal(!showAddMeal)}>
                  <Svg.Plus /> Add Meal
                </button>
              )}
            </div>
          </div>

          {/* Day Tabs */}
          <div style={{ display: "flex", gap: 6, overflowX: "auto", paddingBottom: 8, marginBottom: 16 }}>
            {weekDates.map((date) => {
              const key = toDateKey(date);
              const isActive = selectedPlanDay === key;
              const isToday = key === todayK;
              
              return (
                <button
                  key={key}
                  onClick={() => setSelectedPlanDay(key)}
                  style={{
                    border: `1px solid ${isActive ? C.accent : C.border}`,
                    background: isActive ? `${C.accent}15` : C.surface,
                    color: isActive ? C.accent : C.text,
                    borderRadius: 12,
                    padding: "10px 14px",
                    cursor: "pointer",
                    minWidth: 85,
                    textAlign: "center",
                    fontFamily: "inherit",
                    flexShrink: 0,
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700 }}>
                    {isToday ? "Today" : date.toLocaleDateString("en-US", { weekday: "short" })}
                  </div>
                  <div style={{ fontSize: 11, color: isActive ? C.accent : C.dim }}>
                    {date.toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Add Meal Form */}
          {showAddMeal && selectedPlanDay && (
            <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 16, marginBottom: 16 }}>
              <h4 style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>
                Add meal to {new Date(selectedPlanDay + "T12:00:00").toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}
              </h4>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 150px auto", gap: 12, alignItems: "center" }}>
                <select value={newMealRecipeId} onChange={e => setNewMealRecipeId(e.target.value)} style={st.inp}>
                  <option value="">Select a recipe...</option>
                  {recipes.map(r => <option key={r._id} value={r._id}>{r.title}</option>)}
                </select>
                <select value={newMealType} onChange={e => setNewMealType(e.target.value)} style={st.inp}>
                  <option value="Breakfast">Breakfast</option>
                  <option value="Lunch">Lunch</option>
                  <option value="Dinner">Dinner</option>
                  <option value="Snack">Snack</option>
                </select>
                <button style={st.btn("primary")} onClick={addPlannedMeal}>Add</button>
              </div>
            </div>
          )}

          {/* Meal Plan Content */}
          {mealPlan.length === 0 ? (
            <div style={{ textAlign: "center", padding: "40px 20px", borderRadius: 14, border: `1px dashed ${C.borderLight}`, background: C.surface, color: C.dim }}>
              <div style={{ fontSize: 32, marginBottom: 12 }}>📅</div>
              <p style={{ fontSize: 15, marginBottom: 8 }}>No meal plan yet</p>
              <p style={{ fontSize: 13 }}>Click <strong>Generate Plan</strong> to create 3 meals/day from your recipes</p>
            </div>
          ) : (
            <div>
              {/* Meals by Type */}
              {["Breakfast", "Lunch", "Dinner", "Snack"].map(mealType => {
                const meals = mealPlan.filter(p => p.date === selectedPlanDay && p.mealType === mealType);
                if (meals.length === 0) return null;
                
                return (
                  <div key={mealType} style={{ marginBottom: 16 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, color: C.muted, marginBottom: 8, textTransform: "uppercase", letterSpacing: 1 }}>
                      {mealType}
                    </div>
                    <div style={{ display: "grid", gap: 10 }}>
                      {meals.map(meal => (
                        <div 
                          key={meal.id} 
                          draggable
                          onDragStart={() => handleDragStart(meal)}
                          onDragOver={handleDragOver}
                          onDrop={() => handleDrop(meal)}
                          onDragEnd={handleDragEnd}
                          style={{ 
                            padding: 14, 
                            borderRadius: 14, 
                            background: draggedMeal?.id === meal.id ? `${C.accent}20` : `${C.accent}08`, 
                            border: `1px solid ${draggedMeal?.id === meal.id ? C.accent : `${C.accent}20`}`, 
                            display: "flex", 
                            justifyContent: "space-between", 
                            alignItems: "center", 
                            gap: 12, 
                            flexWrap: "wrap",
                            cursor: "grab",
                            opacity: draggedMeal?.id === meal.id ? 0.7 : 1,
                            transition: "all 0.15s ease",
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 10, color: C.dim, cursor: "grab" }}>
                            <span style={{ fontSize: 14 }}>⋮⋮</span>
                          </div>
                          <div style={{ flex: 1, minWidth: 200 }}>
                            <button onClick={() => openRecipeFromPlan(meal.recipeId)} style={{ background: "transparent", border: "none", padding: 0, margin: 0, color: C.accent, fontSize: 15, fontWeight: 700, cursor: "pointer", textAlign: "left", fontFamily: "inherit" }}>
                              {meal.image} {meal.title}
                            </button>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 8 }}>
                              <span style={{ background: `${C.accent}15`, color: C.accent, padding: "3px 8px", borderRadius: 6, fontSize: 11, fontWeight: 600 }}>{meal.calories} cal</span>
                              <span style={{ background: `${C.blue}15`, color: C.blue, padding: "3px 8px", borderRadius: 6, fontSize: 11, fontWeight: 600 }}>{meal.protein}g protein</span>
                              <span style={{ background: `${C.warn}15`, color: C.warn, padding: "3px 8px", borderRadius: 6, fontSize: 11, fontWeight: 600 }}>{meal.carbs}g carbs</span>
                              <span style={{ background: `${C.pink}15`, color: C.pink, padding: "3px 8px", borderRadius: 6, fontSize: 11, fontWeight: 600 }}>{meal.fat}g fat</span>
                            </div>
                          </div>
                          <button onClick={() => removePlannedMeal(meal.id)} style={{ ...st.btn("outline"), color: C.danger, borderColor: `${C.danger}40`, padding: "6px 12px", fontSize: 12 }}>
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}

              {/* Day Summary */}
              {(() => {
                const dayMeals = mealPlan.filter(p => p.date === selectedPlanDay);
                const dayTotal = sumMacros(dayMeals);
                if (dayMeals.length === 0) return (
                  <div style={{ textAlign: "center", padding: "24px", color: C.dim, fontSize: 13 }}>
                    No meals planned for this day
                  </div>
                );
                return (
                  <div style={{ background: C.surface, border: `1px solid ${C.border}`, borderRadius: 14, padding: 14, display: "flex", justifyContent: "space-around", flexWrap: "wrap", gap: 12 }}>
                    <div style={{ textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 700, color: C.accent }}>{Math.round(dayTotal.calories)}</div><div style={{ fontSize: 10, color: C.dim }}>CALORIES</div></div>
                    <div style={{ textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 700, color: C.blue }}>{Math.round(dayTotal.protein)}g</div><div style={{ fontSize: 10, color: C.dim }}>PROTEIN</div></div>
                    <div style={{ textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 700, color: C.warn }}>{Math.round(dayTotal.carbs)}g</div><div style={{ fontSize: 10, color: C.dim }}>CARBS</div></div>
                    <div style={{ textAlign: "center" }}><div style={{ fontSize: 18, fontWeight: 700, color: C.pink }}>{Math.round(dayTotal.fat)}g</div><div style={{ fontSize: 10, color: C.dim }}>FAT</div></div>
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    );
  };

  // ═══════════════════════════════════════════════════════════════
  // MAIN LAYOUT
  // ═══════════════════════════════════════════════════════════════
  return (
    <GoogleOAuthProvider clientId={CONFIG.GOOGLE_CLIENT_ID}>
      <div style={{ minHeight: "100vh", background: `linear-gradient(180deg,${C.bg} 0%,#060b08 100%)`, color: C.text, fontFamily: "'Outfit','DM Sans',sans-serif", position: "relative", overflow: "hidden", width: "100%" }}>
        <style>{`
        *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
        html, body { width: 100%; margin: 0; padding: 0; }
        #root { max-width: none !important; width: 100% !important; margin: 0 !important; padding: 0 !important; text-align: left !important; }
      `}</style>
        <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap" rel="stylesheet" />
        <div style={{ position: "fixed", top: "-30%", right: "-20%", width: "60vw", height: "60vw", borderRadius: "50%", background: `radial-gradient(circle,${C.glow} 0%,transparent 70%)`, pointerEvents: "none", zIndex: 0 }} />

        {showAuth && <AuthModal onClose={() => setShowAuth(false)} onAuth={u => { setUser(u); setShowAuth(false); }} />}
        {showSv && scanNut && <ServingsModal data={scanNut} onLog={logMeal} onClose={() => setShowSv(false)} />}
        {showTrackModal && selR && <TrackRecipeModal recipe={selR} onLog={logMeal} onClose={() => setShowTrackModal(false)} />}

        <header style={{ position: "sticky", top: 0, zIndex: 50, backdropFilter: "blur(20px)", background: "rgba(10,15,13,0.85)", borderBottom: `1px solid ${C.border}` }}>
          <div style={{ margin: "0 auto", padding: isMobile ? "12px 16px" : "16px 24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: isMobile ? 8 : 10, color: C.accent, fontWeight: 700, fontSize: isMobile ? 18 : 22, letterSpacing: "-0.5px" }}><Svg.Leaf /><div>NutriSocial{!isMobile && <div style={{ fontSize: 11, color: C.dim, fontWeight: 400, letterSpacing: "1.5px", textTransform: "uppercase", marginTop: 2 }}>Health for Social Good</div>}</div></div>
            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              {!isMobile && (
                <nav style={{ display: "flex", gap: 4, background: C.surface, borderRadius: 14, padding: 4, border: `1px solid ${C.border}` }}>
                  <button style={st.nav(tab === "scan")} onClick={() => setTab("scan")}><Svg.Camera /> Scan</button>
                  <button style={st.nav(tab === "chat")} onClick={() => setTab("chat")}><Svg.Chat /> Chef AI</button>
                  <button style={st.nav(tab === "recipes")} onClick={() => setTab("recipes")}><Svg.Book /> Recipes</button>
                  <button style={{ ...st.nav(tab === "profile"), position: "relative" }} onClick={() => setTab("profile")}><Svg.User /> Profile{user && critN > 0 && <span style={{ position: "absolute", top: 4, right: 4, width: 8, height: 8, borderRadius: "50%", background: C.danger }} />}</button>
                </nav>
              )}
              {user ? (
                user.picture ?
                  <img src={user.picture} style={{ width: 36, height: 36, borderRadius: "50%", objectFit: "cover", cursor: "pointer" }} alt="" referrerPolicy="no-referrer" onClick={() => setTab("profile")} /> :
                  <div style={{ width: 36, height: 36, borderRadius: "50%", background: `linear-gradient(135deg,${C.accent},${C.accentDim})`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, fontWeight: 700, color: C.bg, cursor: "pointer" }} onClick={() => setTab("profile")}>{user.username[0].toUpperCase()}</div>
              ) : (
                <button style={{ ...st.btn("sm"), background: "transparent", color: C.accent, border: `1px solid ${C.accent}40` }} onClick={() => setShowAuth(true)}>Log In</button>
              )}
            </div>
          </div>
        </header>

        <main style={{ margin: "0 auto", padding: isMobile ? "20px 16px 80px" : "32px 24px 100px", position: "relative", zIndex: 1, maxWidth: "1200px" }}>
          {tab === "scan" && renderScan()}
          {tab === "chat" && renderChat()}
          {tab === "recipes" && renderRecipes()}
          {tab === "profile" && renderProfile()}
        </main>

        {/* Mobile Bottom Navigation */}
        {isMobile && (
          <nav style={{
            position: "fixed",
            bottom: 0,
            left: 0,
            right: 0,
            background: "rgba(10,15,13,0.95)",
            backdropFilter: "blur(20px)",
            borderTop: `1px solid ${C.border}`,
            display: "flex",
            justifyContent: "space-around",
            padding: "8px 0 12px",
            zIndex: 100
          }}>
            <button onClick={() => setTab("scan")} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "transparent", border: "none", color: tab === "scan" ? C.accent : C.dim, cursor: "pointer", padding: "4px 12px", fontFamily: "inherit" }}>
              <Svg.Camera />
              <span style={{ fontSize: 10, fontWeight: 500 }}>Scan</span>
            </button>
            <button onClick={() => setTab("chat")} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "transparent", border: "none", color: tab === "chat" ? C.accent : C.dim, cursor: "pointer", padding: "4px 12px", fontFamily: "inherit" }}>
              <Svg.Chat />
              <span style={{ fontSize: 10, fontWeight: 500 }}>Chef AI</span>
            </button>
            <button onClick={() => setTab("recipes")} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "transparent", border: "none", color: tab === "recipes" ? C.accent : C.dim, cursor: "pointer", padding: "4px 12px", fontFamily: "inherit" }}>
              <Svg.Book />
              <span style={{ fontSize: 10, fontWeight: 500 }}>Recipes</span>
            </button>
            <button onClick={() => setTab("profile")} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, background: "transparent", border: "none", color: tab === "profile" ? C.accent : C.dim, cursor: "pointer", padding: "4px 12px", fontFamily: "inherit", position: "relative" }}>
              <Svg.User />
              <span style={{ fontSize: 10, fontWeight: 500 }}>Profile</span>
              {user && critN > 0 && <span style={{ position: "absolute", top: 0, right: 8, width: 8, height: 8, borderRadius: "50%", background: C.danger }} />}
            </button>
          </nav>
        )}

        {!CONFIG.GEMINI_API_KEY || CONFIG.GEMINI_API_KEY === "YOUR_GEMINI_API_KEY" ? <div style={{ position: "fixed", bottom: isMobile ? 70 : 20, left: "50%", transform: "translateX(-50%)", background: C.card, border: `1px solid ${C.warn}40`, borderRadius: 14, padding: "12px 24px", fontSize: 13, color: C.warn, zIndex: 100, maxWidth: 500, textAlign: "center", backdropFilter: "blur(10px)" }}>Demo Mode - Add API keys to .env file (VITE_GEMINI_API_KEY, etc.)</div> : null}
      </div>
    </GoogleOAuthProvider>
  );
}
