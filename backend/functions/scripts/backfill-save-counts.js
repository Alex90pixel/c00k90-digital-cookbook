// One-time script: fills recipes/{id}.saveCount from the favorites that
// existed before the countSaves function. After that, countSaves keeps the
// numbers up to date by itself. Safe to run again: it only recounts.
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
  const counts = new Map();
  const favorites = await db.collection("favorites").get();
  for (const doc of favorites.docs) {
    const ids = doc.data().recipeIds;
    if (!Array.isArray(ids)) continue;
    for (const id of new Set(ids)) {
      if (typeof id === "string") counts.set(id, (counts.get(id) || 0) + 1);
    }
  }
  console.log(`${favorites.size} users with favorites, ` +
    `${counts.size} saved recipes.`);

  let written = 0;
  let missing = 0;
  for (const [id, count] of counts) {
    const ref = db.collection("recipes").doc(id);
    const recipe = await ref.get();
    if (!recipe.exists) {
      missing++;
      continue;
    }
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
