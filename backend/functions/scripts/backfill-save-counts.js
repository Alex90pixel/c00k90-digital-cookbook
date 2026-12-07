// One-time script: fills recipes/{id}.saveCount from the favorites that
// existed before the countSaves function. After that, countSaves keeps the
// numbers up to date by itself. Safe to run again: it only recounts.
// Like countSaves, the author's own save of their recipe doesn't count.
//
// Run it in Google Cloud Shell (it is already signed in to the project):
//   npm install firebase-admin
//   node backfill-save-counts.js
// Add --dry-run to only print the counts.

const {initializeApp} = require("firebase-admin/app");
const {getFirestore} = require("firebase-admin/firestore");

const PROJECT_ID = "a-pinch-of-everything-e7101";
const dryRun = process.argv.includes("--dry-run");

initializeApp({projectId: PROJECT_ID});
const db = getFirestore();

/**
 * Counts the favorites and writes them to the recipes.
 * @return {Promise<void>}
 */
async function main() {
  // recipe id -> the users (favorites document ids) who saved it
  const savers = new Map();
  const favorites = await db.collection("favorites").get();
  for (const doc of favorites.docs) {
    const ids = doc.data().recipeIds;
    if (!Array.isArray(ids)) continue;
    for (const id of new Set(ids)) {
      if (typeof id !== "string") continue;
      if (!savers.has(id)) savers.set(id, new Set());
      savers.get(id).add(doc.id);
    }
  }
  console.log(`${favorites.size} users with favorites, ` +
    `${savers.size} saved recipes.`);

  let written = 0;
  let missing = 0;
  for (const [id, users] of savers) {
    const ref = db.collection("recipes").doc(id);
    const recipe = await ref.get();
    if (!recipe.exists) {
      missing++;
      continue;
    }
    const count = [...users].filter((u) => u !== recipe.get("userId")).length;
    console.log(`${count}x  ${recipe.data().name || id}`);
    if (!dryRun) {
      await ref.update({saveCount: count});
      written++;
    }
  }
  console.log(dryRun ?
    "Dry run: nothing written." :
    `Done: ${written} recipes updated, ${missing} deleted recipes skipped.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
