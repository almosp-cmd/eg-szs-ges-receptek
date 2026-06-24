const Anthropic = require("@anthropic-ai/sdk");

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

// Rate limiting: max 20 AI kérés/nap/felhasználó (in-memory, production-ban Redis ajánlott)
const rateLimitMap = new Map();

function checkRateLimit(userEmail) {
  const today = new Date().toISOString().slice(0, 10);
  const key = `${userEmail}:${today}`;
  const count = rateLimitMap.get(key) || 0;
  if (count >= 20) return false;
  rateLimitMap.set(key, count + 1);
  // Régi bejegyzések törlése (memória takarítás)
  for (const [k] of rateLimitMap) {
    if (!k.endsWith(today)) rateLimitMap.delete(k);
  }
  return true;
}

module.exports = async function handler(req, res) {
  // CORS fejlécek
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Csak POST kérés engedélyezett." });

  const { ingredients, diets, maxTime, surprise, userEmail, isPro } = req.body || {};

  // Pro előfizetés ellenőrzése
  if (!isPro) {
    return res.status(403).json({ error: "Ez a funkció Pro előfizetést igényel." });
  }

  // Rate limit ellenőrzése
  if (!userEmail || !checkRateLimit(userEmail)) {
    return res.status(429).json({ error: "Napi AI limit elérve (20 kérés/nap). Holnap újra próbálhatod." });
  }

  // Prompt összeállítása
  const ingList = Array.isArray(ingredients) && ingredients.length
    ? ingredients.join(", ")
    : "nincs megadva";

  const dietList = Array.isArray(diets) && diets.length
    ? diets.join(", ")
    : "nincs";

  const timeLimit = maxTime || 60;

  const systemPrompt = `Te egy egészséges ételrecepteket ajánló asszisztens vagy. 
Mindig JSON formátumban válaszolj, semmi mást ne írj, csak a JSON-t.
A receptek legyenek egészségesek, alacsony kalóriatartalmúak, és valósak (nem kitaláltak).
Pontosan 3 receptet adj vissza.`;

  const userPrompt = surprise
    ? `Adj 3 meglepő, egészséges receptet! Max elkészítési idő: ${timeLimit} perc. Diéta/allergia: ${dietList}.
Válaszolj CSAK ilyen JSON formátumban:
{
  "receptek": [
    {
      "recipeName": "Recept neve",
      "calories": 350,
      "protein": 28,
      "carbs": 30,
      "fat": 10,
      "time": "25 perc",
      "ingredients": ["hozzávaló 1", "hozzávaló 2"],
      "instructions": ["1. lépés", "2. lépés"],
      "tags": ["gluténmentes"]
    }
  ]
}`
    : `Adott alapanyagok: ${ingList}.
Max elkészítési idő: ${timeLimit} perc.
Diéta/allergia szűrők: ${dietList}.
Készíts 3 egészséges receptet, amelyek főleg ezekből az alapanyagokból készülnek.
Válaszolj CSAK ilyen JSON formátumban:
{
  "receptek": [
    {
      "recipeName": "Recept neve",
      "calories": 350,
      "protein": 28,
      "carbs": 30,
      "fat": 10,
      "time": "25 perc",
      "ingredients": ["hozzávaló 1", "hozzávaló 2"],
      "instructions": ["1. lépés", "2. lépés"],
      "tags": ["gluténmentes"]
    }
  ]
}`;

  try {
    const message = await client.messages.create({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 2000,
      system: systemPrompt,
      messages: [{ role: "user", content: userPrompt }],
    });

    const raw = message.content[0]?.text || "";

    // JSON parse - backtick keretek eltávolítása ha szükséges
    const clean = raw.replace(/```json|```/g, "").trim();
    const parsed = JSON.parse(clean);

    return res.status(200).json({ receptek: parsed.receptek || [] });
  } catch (err) {
    console.error("AI hiba:", err);
    return res.status(500).json({ error: "AI hiba történt. Kérlek próbáld újra." });
  }
};
