from __future__ import annotations

import os
import re
from enum import Enum
from typing import Optional
from datetime import datetime
from uuid import uuid4

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from pymongo import MongoClient
from google import genai
from google.genai import types

from dotenv import load_dotenv
load_dotenv()


# =========================
# Models
# =========================

class Ingredient(BaseModel):
    item: str
    amount: Optional[str] = None
    unit: Optional[str] = None


class Recipe(BaseModel):
    title: str
    ingredients: list[Ingredient]
    steps: list[str]
    notes: Optional[str] = None
    estimated_calories: Optional[float] = Field(default=None)


class NutritionEstimate(BaseModel):
    name: str
    calories: float
    protein: float
    carbs: float
    fat: float
    sugar: float
    fiber: float
    vitC: float
    vitD: float
    iron: float
    calcium: float
    vitA: float
    vitB12: float


class ChatReply(BaseModel):
    message: str
    action: str
    recipe: Optional[Recipe] = None
    recipe_id: Optional[str] = None
    recipe_group_id: Optional[str] = None
    version: Optional[int] = None
    found_recipe: Optional[dict] = None  # For search results - includes full recipe card data


class ChatRequest(BaseModel):
    user_id: str
    message: str


class Route(str, Enum):
    UPLOAD_RECIPE = "upload_recipe"
    NEW_RECIPE = "new_recipe"
    EDIT_RECIPE = "edit_recipe"
    CALORIE_QUESTION = "calorie_question"
    RECIPE_CONTEXT = "recipe_context"
    SEARCH_RECIPE = "search_recipe"
    OTHER = "other"


# =========================
# App / CORS
# =========================

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)



# =========================
# Clients
# =========================

# Use environment variable for API key (fallback to hardcoded for dev)
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "fallback_key_here")
gemini_client = genai.Client(api_key=GEMINI_API_KEY)

# MongoDB connection (use env var or fallback)
MONGODB_URI = os.getenv("MONGODB_URI", "fallback_uri_here")
mongo_client = MongoClient(MONGODB_URI)

# Use "nourishhub" database to match server.js
db = mongo_client["nourishhub"]
recipes_collection = db["recipes"]  # This is the community recipes collection

# Separate collection for AI-generated recipe versions (user-specific)
ai_recipes_collection = db["ai_recipes"]

recipes_collection.create_index([("user_id", 1), ("created_at", -1)])
ai_recipes_collection.create_index([("user_id", 1), ("created_at", -1)])
ai_recipes_collection.create_index([("user_id", 1), ("recipe_group_id", 1), ("version", -1)])


# =========================
# Routing
# =========================

#third nothing burger e
#4th burger de nothing
#commit override the 5th
#6th commit override
#final commit override
#Project finalized

UPLOAD_PATTERNS = [
    r"\bupload recipe\b",
    r"\bsave recipe\b",
    r"\bexport recipe\b",
    r"\bsend recipe\b",
]

EDIT_PATTERNS = [
    r"\bmake it\b",
    r"\bchange it\b",
    r"\bmodify it\b",
    r"\bedit recipe\b",
    r"\brevise recipe\b",
    r"\bmake that\b",
]

NEW_RECIPE_PATTERNS = [
    r"\bgive me a recipe\b",
    r"\bmake me a recipe\b",
    r"\brecipe for\b",
    r"\bhow do i make\b",
    r"\bcan you make a\b",
    r"\bgenerate.+recipe\b",
    r"\bpost.+recipe\b",
    r"\bcreate.+recipe\b",
    r"\bnew recipe\b",
]

CALORIE_PATTERNS = [
    r"\bhow many calories\b",
    r"\bcalorie estimate\b",
    r"\bestimate calories\b",
]

# Pattern for when user sends recipe context from the app
RECIPE_CONTEXT_PATTERNS = [
    r"i'm looking at this recipe:",
    r"i am looking at this recipe:",
    r"here is a recipe:",
    r"help me with this recipe:",
    r"can you help me with tips",
    r"\[recipe context:",  # Follow-up questions with context
]

# Pattern for searching existing recipes - checked BEFORE new recipe patterns
SEARCH_RECIPE_PATTERNS = [
    r"\bsearch for\b",
    r"\bsearch.+recipe",
    r"\bfind.+recipe",
    r"\bfind me\b",
    r"\blook for\b",
    r"\blooking for\b",
    r"\bany.+recipes?\b",
    r"\bdo you have\b",
    r"\bshow me.+recipe",
    r"\bwhat recipes\b",
    r"\bwhat.+do you have\b",
    r"\bcan you find\b",
]


def normalize(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


def matches_any(text: str, patterns: list[str]) -> bool:
    return any(re.search(pattern, text) for pattern in patterns)


def route_message(user_message: str, has_last_recipe: bool) -> Route:
    text = normalize(user_message)

    # Check for recipe SEARCH first - user wants to find existing recipes
    # This takes priority over generating new ones
    if matches_any(text, SEARCH_RECIPE_PATTERNS):
        return Route.SEARCH_RECIPE

    # Check for NEW_RECIPE - user wants to generate/post a recipe
    if matches_any(text, NEW_RECIPE_PATTERNS):
        return Route.NEW_RECIPE

    # Check for recipe context (from "Ask Chef AI" button)
    if matches_any(text, RECIPE_CONTEXT_PATTERNS):
        return Route.RECIPE_CONTEXT

    if matches_any(text, UPLOAD_PATTERNS):
        return Route.UPLOAD_RECIPE

    if matches_any(text, CALORIE_PATTERNS):
        return Route.CALORIE_QUESTION

    if matches_any(text, EDIT_PATTERNS):
        return Route.EDIT_RECIPE

    if has_last_recipe:
        vague_edits = {
            "make it cheaper",
            "make it healthier",
            "make it vegetarian",
            "make it vegan",
            "make it dairy free",
            "make it gluten free",
            "make it spicier",
            "double it",
            "halve it",
        }
        if text in vague_edits:
            return Route.EDIT_RECIPE

    return Route.OTHER


# =========================
# Mongo helpers
# =========================

def save_recipe(
    recipe: Recipe,
    user_id: str,
    recipe_group_id: Optional[str] = None,
    version: Optional[int] = None,
) -> tuple[str, str, int]:
    if recipe_group_id is None:
        recipe_group_id = str(uuid4())
    if version is None:
        version = 1

    doc = recipe.model_dump()
    doc["user_id"] = user_id
    doc["recipe_group_id"] = recipe_group_id
    doc["version"] = version
    doc["created_at"] = datetime.utcnow()

    # Save to AI recipes collection (user-specific)
    result = ai_recipes_collection.insert_one(doc)
    return str(result.inserted_id), recipe_group_id, version


def get_latest_recipe(user_id: str) -> tuple[Optional[str], Optional[Recipe], Optional[str], Optional[int]]:
    # Get from AI recipes collection (user-specific)
    docs = ai_recipes_collection.find({"user_id": user_id}).sort("created_at", -1)

    for doc in docs:
        recipe_id = str(doc["_id"])
        recipe_group_id = doc.get("recipe_group_id")
        version = doc.get("version")

        doc.pop("_id", None)
        doc.pop("user_id", None)
        doc.pop("recipe_group_id", None)
        doc.pop("version", None)
        doc.pop("created_at", None)

        try:
            recipe = Recipe(**doc)
            return recipe_id, recipe, recipe_group_id, version
        except Exception:
            continue

    return None, None, None, None


def get_all_recipes_for_search() -> list[dict]:
    """Get all community recipes for the AI to search through."""
    results = []
    for doc in recipes_collection.find().sort("rating", -1).limit(50):
        results.append({
            "_id": str(doc["_id"]),
            "title": doc.get("title"),
            "author": doc.get("author"),
            "description": doc.get("description"),
            "ingredients": doc.get("ingredients"),
            "instructions": doc.get("instructions"),
            "calories": doc.get("calories"),
            "tags": doc.get("tags"),
            "rating": doc.get("rating", 0),
            "image": doc.get("image", "🍽️"),
        })
    return results


def search_recipes_with_llm(user_message: str, recipes: list[dict]) -> Optional[dict]:
    """Use LLM to pick the best matching recipe based on user's request."""
    if not recipes:
        return None
    
    # Build a list of recipes for the LLM to choose from
    recipe_list = []
    for i, r in enumerate(recipes):
        ingredients_str = ", ".join(r.get("ingredients", [])[:5])  # First 5 ingredients
        tags_str = ", ".join(r.get("tags", []))
        recipe_list.append(
            f"{i+1}. \"{r['title']}\" - {r.get('description', 'No description')[:80]} "
            f"[Tags: {tags_str}] [Ingredients: {ingredients_str}]"
        )
    
    recipes_text = "\n".join(recipe_list)
    
    prompt = f"""You are a recipe search assistant. The user is looking for a recipe.

USER REQUEST: {user_message}

AVAILABLE RECIPES:
{recipes_text}

Based on the user's request, which recipe number (1-{len(recipes)}) is the BEST match?
If none of the recipes match what the user is looking for, respond with "0".

Respond with ONLY a single number, nothing else."""

    try:
        response = gemini_client.models.generate_content(
            model="gemini-2.5-flash",
            contents=[prompt],
        )
        
        # Parse the number from response
        result_text = response.text.strip()
        # Extract just the number
        import re
        numbers = re.findall(r'\d+', result_text)
        if numbers:
            choice = int(numbers[0])
            if 1 <= choice <= len(recipes):
                return recipes[choice - 1]
        return None
    except Exception as e:
        print(f"LLM search error: {e}")
        return None


# =========================
# LLM helpers
# =========================

def generate_recipe_with_llm(user_message: str) -> Recipe:
    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            """You are a recipe generator. Create exactly one recipe. Return only structured JSON matching the schema.

IMPORTANT: Each step in the "steps" array should be a NUMBERED instruction, like:
- "1. Preheat the oven to 375°F (190°C)."
- "2. Season the chicken with salt and pepper."
- "3. Heat oil in a skillet over medium-high heat for 2 minutes."

Always include specific times and temperatures. Each step should start with its number followed by a period.""",
            user_message,
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=Recipe,
        ),
    )

    if response.parsed is None:
        raise ValueError(f"No parsed recipe returned. Raw output: {response.text}")

    return response.parsed


def get_recipe_emoji(title: str) -> str:
    """Get an appropriate emoji based on the recipe title."""
    title_lower = title.lower()
    
    # Meat/Protein
    if any(word in title_lower for word in ["steak", "beef", "ribeye", "sirloin", "filet"]):
        return "🥩"
    if any(word in title_lower for word in ["chicken", "poultry", "hen"]):
        return "🍗"
    if any(word in title_lower for word in ["fish", "salmon", "tuna", "cod", "tilapia"]):
        return "🐟"
    if any(word in title_lower for word in ["shrimp", "prawn", "seafood", "lobster", "crab"]):
        return "🦐"
    if any(word in title_lower for word in ["pork", "bacon", "ham"]):
        return "🥓"
    if any(word in title_lower for word in ["turkey"]):
        return "🦃"
    
    # Dishes
    if any(word in title_lower for word in ["pizza"]):
        return "🍕"
    if any(word in title_lower for word in ["burger", "hamburger"]):
        return "🍔"
    if any(word in title_lower for word in ["taco", "mexican"]):
        return "🌮"
    if any(word in title_lower for word in ["burrito", "wrap"]):
        return "🌯"
    if any(word in title_lower for word in ["sushi", "japanese"]):
        return "🍣"
    if any(word in title_lower for word in ["ramen", "noodle", "pho"]):
        return "🍜"
    if any(word in title_lower for word in ["pasta", "spaghetti", "lasagna", "italian"]):
        return "🍝"
    if any(word in title_lower for word in ["rice", "fried rice", "risotto"]):
        return "🍚"
    if any(word in title_lower for word in ["curry", "indian"]):
        return "🍛"
    if any(word in title_lower for word in ["soup", "stew", "chili"]):
        return "🍲"
    if any(word in title_lower for word in ["salad", "greens"]):
        return "🥗"
    if any(word in title_lower for word in ["sandwich", "sub", "hoagie"]):
        return "🥪"
    if any(word in title_lower for word in ["egg", "omelette", "frittata", "breakfast"]):
        return "🍳"
    
    # Desserts
    if any(word in title_lower for word in ["cake", "cupcake"]):
        return "🎂"
    if any(word in title_lower for word in ["cookie", "cookies"]):
        return "🍪"
    if any(word in title_lower for word in ["pie", "tart"]):
        return "🥧"
    if any(word in title_lower for word in ["ice cream", "gelato"]):
        return "🍨"
    if any(word in title_lower for word in ["chocolate", "brownie"]):
        return "🍫"
    if any(word in title_lower for word in ["donut", "doughnut"]):
        return "🍩"
    
    # Healthy/Vegan
    if any(word in title_lower for word in ["smoothie", "shake"]):
        return "🥤"
    if any(word in title_lower for word in ["avocado", "guacamole"]):
        return "🥑"
    if any(word in title_lower for word in ["vegan", "vegetable", "veggie"]):
        return "🥬"
    if any(word in title_lower for word in ["fruit", "berry", "berries"]):
        return "🍓"
    
    # Drinks
    if any(word in title_lower for word in ["coffee", "latte", "espresso"]):
        return "☕"
    if any(word in title_lower for word in ["tea"]):
        return "🍵"
    
    # Default variety
    import random
    defaults = ["🍽️", "🥘", "🍴", "👨‍🍳", "🧑‍🍳"]
    return random.choice(defaults)


def revise_recipe_with_llm(recipe: Recipe, user_message: str) -> Recipe:
    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            "You are a recipe editor. Update the recipe based on the user's request. Return only structured JSON matching the schema.",
            f"Current recipe: {recipe.model_dump_json()}",
            f"User request: {user_message}",
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=Recipe,
        ),
    )

    if response.parsed is None:
        raise ValueError(f"No parsed revised recipe returned. Raw output: {response.text}")

    return response.parsed


def normal_chat_with_llm(user_message: str) -> str:
    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            """You are a helpful food and recipe assistant.

RULES:
- Keep responses SHORT (2-4 sentences max)
- NO markdown formatting (no **, no ##, no bullet points with *)
- Use plain text only
- Be conversational and friendly""",
            user_message,
        ],
    )
    return response.text


def recipe_context_chat_with_llm(user_message: str) -> str:
    """Handle recipe context questions - tips, substitutions, cooking advice."""
    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            """You are a helpful chef assistant. The user is asking about a recipe.

RULES:
- Keep responses SHORT (2-4 sentences max)
- Always include SPECIFIC times (e.g., "microwave 90 seconds" not "warm in microwave")
- Always include SPECIFIC temperatures when relevant
- NO markdown formatting (no **, no ##, no bullet points with *)
- Use plain text only
- Be friendly but concise""",
            user_message,
        ],
    )
    return response.text


def analyze_food_image_with_llm(image_bytes: bytes, mime_type: str = "image/jpeg") -> NutritionEstimate:
    """Analyze a food image and return nutrition estimates."""
    prompt = """
You are a nutrition estimator.
Analyze the uploaded food image and estimate nutrition for ONE serving.

Return only valid JSON matching this schema exactly:
{
  "name": "Food name",
  "calories": 0,
  "protein": 0,
  "carbs": 0,
  "fat": 0,
  "sugar": 0,
  "fiber": 0,
  "vitC": 0,
  "vitD": 0,
  "iron": 0,
  "calcium": 0,
  "vitA": 0,
  "vitB12": 0
}

Rules:
- Numbers only, no units in values
- Use best reasonable estimate from the image
- Return JSON only
"""

    response = gemini_client.models.generate_content(
        model="gemini-2.5-flash",
        contents=[
            types.Part.from_bytes(data=image_bytes, mime_type=mime_type),
            prompt,
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=NutritionEstimate,
        ),
    )

    if response.parsed is None:
        raise ValueError(f"No parsed nutrition returned. Raw output: {response.text}")

    return response.parsed


def upload_recipe(recipe: Recipe) -> str:
    return f"Uploaded recipe: {recipe.title}"


# =========================
# Main bot logic
# =========================

def chat_with_bot(user_id: str, user_message: str) -> ChatReply:
    latest_recipe_id, latest_recipe, latest_group_id, latest_version = get_latest_recipe(user_id)
    route = route_message(user_message, has_last_recipe=latest_recipe is not None)

    if route == Route.NEW_RECIPE:
        recipe = generate_recipe_with_llm(user_message)
        recipe_id, recipe_group_id, version = save_recipe(recipe, user_id)
        return ChatReply(
            message=f"I created a recipe for {recipe.title}.",
            action="recipe_created",
            recipe=recipe,
            recipe_id=recipe_id,
            recipe_group_id=recipe_group_id,
            version=version,
        )

    if route == Route.EDIT_RECIPE:
        if latest_recipe is None or latest_group_id is None or latest_version is None:
            return ChatReply(
                message="I do not have a recipe to edit yet. Ask me to create one first.",
                action="no_recipe_to_edit",
            )

        updated_recipe = revise_recipe_with_llm(latest_recipe, user_message)
        recipe_id, recipe_group_id, version = save_recipe(
            updated_recipe,
            user_id,
            recipe_group_id=latest_group_id,
            version=latest_version + 1,
        )
        return ChatReply(
            message=f"I updated the recipe: {updated_recipe.title}.",
            action="recipe_updated",
            recipe=updated_recipe,
            recipe_id=recipe_id,
            recipe_group_id=recipe_group_id,
            version=version,
        )

    if route == Route.UPLOAD_RECIPE:
        if latest_recipe is None:
            return ChatReply(
                message="I do not have a recipe to upload yet.",
                action="no_recipe_to_upload",
            )

        result = upload_recipe(latest_recipe)
        return ChatReply(
            message=result,
            action="recipe_uploaded",
            recipe=latest_recipe,
            recipe_id=latest_recipe_id,
            recipe_group_id=latest_group_id,
            version=latest_version,
        )

    if route == Route.SEARCH_RECIPE:
        # Get all available recipes
        all_recipes = get_all_recipes_for_search()
        
        if not all_recipes:
            return ChatReply(
                message="There aren't any recipes in the community yet. Would you like me to create one for you?",
                action="no_recipes_available",
            )
        
        # Use LLM to find the best matching recipe
        found_recipe = search_recipes_with_llm(user_message, all_recipes)
        
        if found_recipe:
            message = f"I found \"{found_recipe['title']}\" by {found_recipe['author']}!"
            if found_recipe.get('rating', 0) > 0:
                message += f" It has a {found_recipe['rating']} star rating."
            if found_recipe.get('calories', 0) > 0:
                message += f" About {found_recipe['calories']} calories."
            
            message += "\n\nWant to view this recipe or ask me questions about it?"
            
            return ChatReply(
                message=message,
                action="recipe_found",
                found_recipe=found_recipe,
            )
        else:
            return ChatReply(
                message="I couldn't find a recipe matching what you're looking for in our community recipes. Would you like me to create a new recipe for you instead?",
                action="recipe_not_found",
            )

    if route == Route.RECIPE_CONTEXT:
        # User is asking about a recipe they're viewing (from "Ask Chef AI" button)
        reply = recipe_context_chat_with_llm(user_message)
        return ChatReply(message=reply, action="recipe_help")

    if route == Route.CALORIE_QUESTION:
        if latest_recipe is not None:
            return ChatReply(
                message=(
                    f"The current saved recipe is {latest_recipe.title}. "
                    f"Estimated calories: {latest_recipe.estimated_calories}"
                ),
                action="calorie_answer",
                recipe=latest_recipe,
                recipe_id=latest_recipe_id,
                recipe_group_id=latest_group_id,
                version=latest_version,
            )

    reply = normal_chat_with_llm(user_message)
    return ChatReply(message=reply, action="chat")


# =========================
# API routes
# =========================

@app.get("/health")
def health():
    return {"ok": True}


@app.post("/chat")
def chat_api(body: ChatRequest):
    reply = chat_with_bot(body.user_id, body.message)
    return reply.model_dump()


@app.post("/scan")
async def scan_api(file: UploadFile = File(...)):
    """Analyze a food image and return nutrition estimates."""
    try:
        if not file.content_type or not file.content_type.startswith("image/"):
            raise HTTPException(status_code=400, detail="Uploaded file must be an image.")

        image_bytes = await file.read()
        nutrition = analyze_food_image_with_llm(image_bytes, mime_type=file.content_type)

        return {
            "nutrition": nutrition.model_dump()
        }

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Scan failed: {str(e)}")