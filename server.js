// server.js — Express/MongoDB backend for recipes & food logs
// 
// This runs alongside the Python backend (backend.py) which handles AI chat.
// 
// SETUP:
//   1. Install: npm install express mongoose dotenv
//   2. Set MONGODB_URI in .env (or use default)
//   3. Run: node server.js (runs on port 3001 by default)
//
// ALSO RUN THE PYTHON BACKEND:
//   1. Install: pip install fastapi uvicorn pymongo google-genai pydantic
//   2. Set GEMINI_API_KEY in environment (optional)
//   3. Run: uvicorn backend:app --reload --port 8000
//
// The frontend (App.jsx) connects to:
//   - This server (port 3001) for recipes/food logs
//   - Python backend (port 8000) for AI recipe chat

import express from 'express';
import mongoose from 'mongoose';
import dotenv from 'dotenv';

dotenv.config();

const app = express();

// ─── Manual CORS (no cors package needed) ───────────────────────
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '10mb' }));

// ─── MongoDB Connection ─────────────────────────────────────────
const MONGO_URI = process.env.MONGODB_URI || 'mongodb+srv://bode04_db_user:<db_password>@socialbytes.xubd7q8.mongodb.net/nourishhub?appName=socialbytes';

mongoose.connect(MONGO_URI)
  .then(() => console.log('Connected to MongoDB Atlas!'))
  .catch(err => console.error('MongoDB connection error:', err));

// ─── Recipe Schema ──────────────────────────────────────────────
const recipeSchema = new mongoose.Schema({
  title: { type: String, required: true },
  author: { type: String, default: 'Anonymous' },
  description: String,
  ingredients: [String],
  instructions: String,
  calories: { type: Number, default: 0 },
  tags: [String],
  rating: { type: Number, default: 0 },
  ratings: [Number], // Legacy: kept for backward compatibility
  userRatings: [{     // New: tracks who rated what
    username: String,
    stars: Number
  }],
  comments: [{
    user: String,
    text: String,
    time: String,
    stars: { type: Number, default: null },
    createdAt: { type: Date, default: Date.now }
  }],
  image: { type: String, default: '🍽️' },
  createdAt: { type: Date, default: Date.now }
});

const Recipe = mongoose.model('Recipe', recipeSchema);

// ─── Food Log Schema ────────────────────────────────────────────
const foodLogSchema = new mongoose.Schema({
  username: { type: String, required: true },
  date: { type: String, required: true }, // "2026-03-07"
  name: String,
  calories: Number,
  protein: Number,
  carbs: Number,
  fat: Number,
  sugar: Number,
  fiber: Number,
  vitC: Number,
  vitD: Number,
  iron: Number,
  calcium: Number,
  vitA: Number,
  vitB12: Number,
  servings: Number,
  loggedAt: { type: Date, default: Date.now }
});

const FoodLog = mongoose.model('FoodLog', foodLogSchema);

// ═══════════════════════════════════════════════════════════════
// RECIPE ROUTES
// ═══════════════════════════════════════════════════════════════

// Get all recipes
app.get('/api/recipes', async (req, res) => {
  try {
    const recipes = await Recipe.find().sort({ createdAt: -1 }).limit(50);
    res.json(recipes);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Create a recipe
app.post('/api/recipes', async (req, res) => {
  try {
    const recipe = new Recipe(req.body);
    await recipe.save();
    res.status(201).json(recipe);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Rate a recipe (add, update, or remove rating)
app.post('/api/recipes/:id/rate', async (req, res) => {
  try {
    const { stars, username } = req.body;
    if (!username) return res.status(400).json({ error: 'Username required' });
    
    const recipe = await Recipe.findById(req.params.id);
    if (!recipe) return res.status(404).json({ error: 'Not found' });
    
    // Initialize userRatings if it doesn't exist
    if (!recipe.userRatings) recipe.userRatings = [];
    
    // Find existing rating by this user
    const existingIdx = recipe.userRatings.findIndex(r => r.username === username);
    
    if (stars === 0) {
      // Remove rating
      if (existingIdx > -1) {
        recipe.userRatings.splice(existingIdx, 1);
      }
    } else if (existingIdx > -1) {
      // Update existing rating
      recipe.userRatings[existingIdx].stars = stars;
    } else {
      // Add new rating
      recipe.userRatings.push({ username, stars });
    }
    
    // Recalculate average rating from userRatings
    if (recipe.userRatings.length > 0) {
      const sum = recipe.userRatings.reduce((a, r) => a + r.stars, 0);
      recipe.rating = Math.round((sum / recipe.userRatings.length) * 10) / 10;
    } else {
      recipe.rating = 0;
    }
    
    // Also update legacy ratings array for compatibility
    recipe.ratings = recipe.userRatings.map(r => r.stars);
    
    await recipe.save();
    res.json(recipe);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Add comment to recipe
app.post('/api/recipes/:id/comment', async (req, res) => {
  try {
    const { user, text, stars } = req.body;
    const recipe = await Recipe.findById(req.params.id);
    if (!recipe) return res.status(404).json({ error: 'Not found' });
    recipe.comments.push({ user, text, time: 'Just now', stars: stars || null });
    await recipe.save();
    res.json(recipe);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Get all ratings by a user (returns { recipeId: stars })
app.get('/api/ratings/:username', async (req, res) => {
  try {
    const recipes = await Recipe.find({ 'userRatings.username': req.params.username });
    const userRatings = {};
    recipes.forEach(recipe => {
      const userRating = recipe.userRatings.find(r => r.username === req.params.username);
      if (userRating) {
        userRatings[recipe._id] = userRating.stars;
      }
    });
    res.json(userRatings);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Delete a recipe
app.delete('/api/recipes/:id', async (req, res) => {
  try {
    const { username } = req.body;
    const recipe = await Recipe.findById(req.params.id);
    
    if (!recipe) return res.status(404).json({ error: 'Not found' });
    if (recipe.author !== username) return res.status(403).json({ error: 'Unauthorized to delete this recipe' });

    await Recipe.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ═══════════════════════════════════════════════════════════════
// FOOD LOG ROUTES
// ═══════════════════════════════════════════════════════════════

// Get food logs for a user (past 7 days)
app.get('/api/logs/:username', async (req, res) => {
  try {
    const sevenDaysAgo = new Date();
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
    const logs = await FoodLog.find({
      username: req.params.username,
      loggedAt: { $gte: sevenDaysAgo }
    }).sort({ loggedAt: -1 });
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add a food log entry
app.post('/api/logs', async (req, res) => {
  try {
    const log = new FoodLog(req.body);
    await log.save();
    res.status(201).json(log);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete a food log entry
app.delete('/api/logs/:id', async (req, res) => {
  try {
    await FoodLog.findByIdAndDelete(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ─── Start Server ───────────────────────────────────────────────
const PORT = process.env.PORT || 3002;
app.listen(PORT, () => {
  console.log(`NourishHub API running on http://localhost:${PORT}`);
  console.log('Routes:');
  console.log('  GET    /api/recipes');
  console.log('  POST   /api/recipes');
  console.log('  POST   /api/recipes/:id/rate');
  console.log('  POST   /api/recipes/:id/comment');
  console.log('  GET    /api/logs/:username');
  console.log('  POST   /api/logs');
  console.log('  DELETE /api/logs/:id');
});