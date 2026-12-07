const functions = require("firebase-functions");
const functionsV1 = require("firebase-functions/v1");
const {
  onDocumentCreated,
  onDocumentWritten,
} = require("firebase-functions/v2/firestore");
const {defineSecret} = require("firebase-functions/params");
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {getFirestore} = require("firebase-admin/firestore");
const cors = require("cors")({origin: true});
const fs = require("fs");
const path = require("path");

// Cheia API Brevo, din Google Cloud Secret Manager.
const brevoApiKey = defineSecret("BREVO_API_KEY");

// Expeditorul trebuie să fie verificat în Brevo (Senders).
// Un subiect simplu, fără emoji, ca Gmail să nu-l pună la Oferte (Promotions).
const WELCOME_SENDER = {name: "C00K90", email: "adrian@antdevlabs.com"};
const WELCOME_SUBJECT = "Your C00K90 account is ready";
const readEmail = (file) =>
  fs.readFileSync(path.join(__dirname, "emails", file), "utf8");
const welcomeHtml = readEmail("welcome.html");
const welcomeText = readEmail("welcome.txt");

initializeApp();

// Unde ajung feedback-ul și raportările trimise din aplicație.
const OWNER_EMAIL = "soraalexandraiulia@gmail.com";
const APP_URL = "https://cookbook.antdevlabs.com";

const ownerHtml = readEmail("owner-notification.html");

// Etichetele din aplicație (ro.ts), cu emoji și culoarea temei „sunny".
const FEEDBACK_TYPES = {
  bug: {emoji: "🐞", label: "Ceva nu merge", accent: "#e55d7e"},
  idea: {emoji: "💡", label: "Idee", accent: "#6e7a2f"},
  other: {emoji: "💬", label: "Altceva", accent: "#526038"},
};
const REPORT_REASONS = {
  "inappropriate-photo": "Fotografie nepotrivită",
  "offensive-text": "Text ofensator",
  "spam": "Spam sau reclamă",
  "other": "Altceva",
};
const REPORT_ACCENT = "#c0392b";

// Funcția asta primește un URL (YouTube sau TikTok) și întoarce
// titlul, autorul și un thumbnail — fără să copieze conținutul video.
exports.getRecipeMetadata = functions.https.onRequest(
    {maxInstances: 3, region: "europe-west1"},
    (req, res) => {
      cors(req, res, async () => {
        const url = req.query.url || (req.body && req.body.url);

        if (!url) {
          return res.status(400).json({error: "Lipsește parametrul 'url'"});
        }

        let oembedUrl;

        if (url.includes("youtube.com") || url.includes("youtu.be")) {
          oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`;
        } else if (url.includes("tiktok.com")) {
          oembedUrl = `https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`;
        } else {
          return res.status(400).json({
            error: "Platformă neacceptată (doar YouTube/TikTok momentan)",
          });
        }

        try {
          const response = await fetch(oembedUrl);

          if (!response.ok) {
            throw new Error(`oEmbed a răspuns cu status ${response.status}`);
          }

          const data = await response.json();

          return res.status(200).json({
            title: data.title || "",
            author: data.author_name || "",
            thumbnail: data.thumbnail_url || "",
            sourceUrl: url,
          });
        } catch (err) {
          console.error("Eroare la preluarea metadatelor:", err);
          return res.status(500).json({
            error: "Nu am putut prelua informațiile de la acest link",
          });
        }
      });
    });

// Trimite un email de bun venit (prin Brevo) când se creează un cont nou.
// Conturile se creează la prima autentificare cu Google.
exports.sendWelcomeEmail = functionsV1
    .region("europe-west1")
    .runWith({secrets: [brevoApiKey], maxInstances: 3})
    .auth.user()
    .onCreate(async (user) => {
      if (!user.email) return;

      // "{{name}}" devine " Prenume" (cu spațiu), ca "Salut{{name}}!" să
      // arate bine și fără nume.
      const firstName = (user.displayName || "").trim().split(/\s+/)[0];
      const fill = (template, name) =>
        template.replaceAll("{{name}}", name ? ` ${name}` : "");

      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": brevoApiKey.value(),
          "content-type": "application/json",
          "accept": "application/json",
        },
        body: JSON.stringify({
          sender: WELCOME_SENDER,
          to: [{email: user.email, name: user.displayName || undefined}],
          subject: WELCOME_SUBJECT,
          htmlContent: fill(welcomeHtml, escapeHtml(firstName)),
          textContent: fill(welcomeText, firstName),
          tags: ["welcome"],
        }),
      });

      if (!response.ok) {
        console.error(
            "Brevo nu a trimis emailul de bun venit:",
            response.status,
            await response.text(),
        );
      }
    });

// Trimite pe email (la OWNER_EMAIL) fiecare feedback nou din aplicație.
// Firestore e în eur3, deci funcția poate rula în europe-west1.
exports.emailFeedback = onDocumentCreated(
    {
      document: "feedback/{feedbackId}",
      region: "europe-west1",
      secrets: [brevoApiKey],
      maxInstances: 3,
    },
    async (event) => {
      const data = event.data && event.data.data();
      if (!data) return;

      const type = FEEDBACK_TYPES[data.type] ||
        {emoji: "💬", label: data.type || "Feedback", accent: "#526038"};
      const user = await describeUser(data.userId);

      await sendOwnerEmail({
        tag: "feedback",
        subject: `${type.emoji} Feedback C00K90: ${type.label}`,
        accent: type.accent,
        badge: `${type.emoji} Feedback nou`,
        title: type.label,
        subtitle:
          `${user.name || "Cineva"} ți-a trimis un mesaj din aplicație.`,
        message: data.text,
        user,
        rows: [
          {label: "De la", user},
          {label: "Tip", value: `${type.emoji} ${type.label}`},
          {label: "Trimis", value: formatDate(data.createdAt)},
        ],
      });
    });

// Trimite pe email (la OWNER_EMAIL) fiecare raportare nouă a unei rețete.
exports.emailReport = onDocumentCreated(
    {
      document: "reports/{reportId}",
      region: "europe-west1",
      secrets: [brevoApiKey],
      maxInstances: 3,
    },
    async (event) => {
      const data = event.data && event.data.data();
      if (!data) return;

      const reason = REPORT_REASONS[data.reason] || data.reason || "—";
      const [reporter, owner] = await Promise.all([
        describeUser(data.reporterId),
        describeUser(data.ownerId),
      ]);

      const recipe = data.recipeName || "Rețetă fără nume";

      await sendOwnerEmail({
        tag: "report",
        subject: `🚩 Raportare C00K90: ${reason} – ${recipe}`,
        accent: REPORT_ACCENT,
        badge: "🚩 Raportare nouă",
        title: recipe,
        subtitle: `Rețetă raportată pentru: ${reason}.`,
        message: data.text,
        user: reporter,
        rows: [
          {label: "Motiv", value: reason},
          {label: "Rețeta", value: recipe, note: `id: ${data.recipeId || "—"}`},
          {label: "Autorul rețetei", user: owner},
          {label: "Raportat de", user: reporter},
          {label: "Trimis", value: formatDate(data.createdAt)},
        ],
      });
    });

// „Salvată de 8 ori": când cineva pune sau scoate o rețetă de la Favorite
// (documentul lui favorites/{userId}), renumărăm rețetele schimbate și
// scriem rezultatul în recipes/{id}.saveCount. Numărăm câți utilizatori au
// rețeta la Favorite (nu adunăm +1/-1), așa că numărul se corectează singur
// și un cont poate adăuga cel mult 1. Autorul își poate pune propria rețetă
// la Favorite, dar asta nu se numără („salvată de alți bucătari").
exports.countSaves = onDocumentWritten(
    {
      document: "favorites/{userId}",
      region: "europe-west1",
      maxInstances: 3,
    },
    async (event) => {
      const idsOf = (snapshot) => {
        const ids = snapshot && snapshot.exists ?
          snapshot.data().recipeIds : [];
        return new Set(Array.isArray(ids) ? ids : []);
      };
      const before = idsOf(event.data && event.data.before);
      const after = idsOf(event.data && event.data.after);
      const changed = [...before, ...after].filter(
          (id) => typeof id === "string" && before.has(id) !== after.has(id),
      );
      await Promise.all([...new Set(changed)].map(recountSaves));
    });

/**
 * Renumără câți utilizatori (în afară de autor) au o rețetă la Favorite
 * și salvează numărul.
 * @param {string} recipeId
 * @return {Promise<void>}
 */
async function recountSaves(recipeId) {
  const db = getFirestore();
  const recipeRef = db.collection("recipes").doc(recipeId);
  const recipe = await recipeRef.get();
  // Rețeta a fost ștearsă între timp: nu avem ce număra.
  if (!recipe.exists) return;

  const [all, author] = await Promise.all([
    db.collection("favorites")
        .where("recipeIds", "array-contains", recipeId)
        .count()
        .get(),
    recipe.get("userId") ?
      db.collection("favorites").doc(recipe.get("userId")).get() :
      null,
  ]);
  const authorIds = author && author.exists ? author.get("recipeIds") : null;
  const savedByAuthor =
    Array.isArray(authorIds) && authorIds.includes(recipeId);
  const saveCount = Math.max(0, all.data().count - (savedByAuthor ? 1 : 0));

  try {
    await recipeRef.update({saveCount});
  } catch (err) {
    if (err.code !== 5) throw err; // 5 = NOT_FOUND: ștearsă chiar acum
  }
}

/**
 * Numele și emailul unui utilizator, pentru emailurile către owner.
 * @param {string} uid
 * @return {Promise<{uid: string, name: string, email: string}>}
 */
async function describeUser(uid) {
  if (!uid) return {uid: "", name: "", email: ""};
  try {
    const user = await getAuth().getUser(uid);
    return {uid, name: user.displayName || "", email: user.email || ""};
  } catch (err) {
    return {uid, name: "", email: ""};
  }
}

/**
 * Un utilizator pe un rând, pentru varianta text a emailului.
 * @param {{uid: string, name: string, email: string}} user
 * @return {string}
 */
function userText(user) {
  if (!user.uid) return "—";
  const email = user.email ? ` <${user.email}>` : "";
  return `${user.name || "Fără nume"}${email} (uid: ${user.uid})`;
}

const FONT = "'DM Sans', Arial, Helvetica, sans-serif";

/**
 * Un rând din tabelul cu detalii (HTML).
 * @param {{label: string, value: (string|undefined), note: (string|undefined),
 *   user: (Object|undefined)}} row
 * @param {boolean} first
 * @return {string}
 */
function detailRowHtml(row, first) {
  let value;
  let note = row.note || "";
  if (row.user) {
    const u = row.user;
    value = escapeHtml(u.name || (u.uid ? "Fără nume" : "—"));
    if (u.email) {
      value += `<br><a href="mailto:${escapeHtml(u.email)}" ` +
        `style="color:#6e7a2f; font-weight:400;">` +
        `${escapeHtml(u.email)}</a>`;
    }
    if (u.uid) note = `uid: ${u.uid}`;
  } else {
    value = escapeHtml(row.value || "—");
  }
  const border = first ? "" : "border-top:1px solid #efe6c3;";
  const noteHtml = note ?
    `<br><span style="font-size:11px; color:#8a8f6e; font-weight:400;">` +
    `${escapeHtml(note)}</span>` : "";
  return `<tr>` +
    `<td valign="top" style="${border} padding:10px 16px 10px 0; ` +
    `width:120px; font-size:13px; color:#8a8f6e;">` +
    `${escapeHtml(row.label)}</td>` +
    `<td valign="top" style="${border} padding:10px 0; font-size:14px; ` +
    `line-height:1.45; color:#2c3320; font-weight:600;">` +
    `${value}${noteHtml}</td></tr>`;
}

/**
 * Un buton „pastilă" (HTML), compatibil cu Gmail și Outlook.
 * @param {string} href
 * @param {string} label
 * @param {boolean} primary
 * @param {string} accent
 * @return {string}
 */
function buttonHtml(href, label, primary, accent) {
  const style = primary ?
    `background-color:${accent}; color:#ffffff; border:2px solid ${accent};` :
    `background-color:#fffcef; color:#526038; border:2px solid #e8ddb0;`;
  return `<a href="${escapeHtml(href)}" style="display:inline-block; ` +
    `${style} border-radius:999px; padding:11px 22px; margin:0 8px 8px 0; ` +
    `font-family:${FONT}; font-size:14px; font-weight:700; ` +
    `text-decoration:none;">${escapeHtml(label)}</a>`;
}

/**
 * Trimite către OWNER_EMAIL, prin Brevo, un email cu feedback sau raportare.
 * @param {{tag: string, subject: string, accent: string, badge: string,
 *   title: string, subtitle: string, message: string,
 *   user: {uid: string, name: string, email: string},
 *   rows: Array<Object>}} email
 * @return {Promise<void>}
 */
async function sendOwnerEmail(email) {
  const {tag, subject, accent, user, rows} = email;
  const message = (email.message || "").trim();
  const firstName = (user.name || "").trim().split(/\s+/)[0];

  const actions = [
    user.email && buttonHtml(
        `mailto:${user.email}?subject=${encodeURIComponent("Re: " + subject)}`,
        `↩ Răspunde${firstName ? " lui " + firstName : ""}`,
        true, accent),
    buttonHtml(APP_URL, "Deschide C00K90", !user.email, accent),
  ].filter(Boolean).join("");

  const values = {
    preheader: escapeHtml(message.slice(0, 120) || email.subtitle),
    accent,
    accentSoft: `${accent}1f`,
    badge: escapeHtml(email.badge),
    title: escapeHtml(email.title),
    subtitle: escapeHtml(email.subtitle),
    message: message ?
      escapeHtml(message) :
      `<span style="color:#8a8f6e; font-style:italic;">Fără text.</span>`,
    rows: rows.map((row, i) => detailRowHtml(row, i === 0)).join(""),
    actions,
    footer: formatDate(Date.now()),
  };
  // Un singur pas de înlocuire: textul utilizatorului nu e interpretat.
  const htmlContent =
    ownerHtml.replace(/{{(\w+)}}/g, (all, key) =>
      key in values ? values[key] : all);

  const textContent = [
    email.badge,
    email.title,
    "",
    message || "(fără text)",
    "",
    ...rows.map((row) => `${row.label}: ` +
      (row.user ? userText(row.user) :
        `${row.value || "—"}${row.note ? ` (${row.note})` : ""}`)),
    "",
    APP_URL,
  ].join("\n");
  const replyTo = user.email ?
    {email: user.email, name: user.name || undefined} : undefined;

  const response = await fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": brevoApiKey.value(),
      "content-type": "application/json",
      "accept": "application/json",
    },
    body: JSON.stringify({
      sender: WELCOME_SENDER,
      to: [{email: OWNER_EMAIL}],
      replyTo,
      subject,
      htmlContent,
      textContent,
      tags: [tag],
    }),
  });

  if (!response.ok) {
    console.error(
        `Brevo nu a trimis emailul (${tag}):`,
        response.status,
        await response.text(),
    );
  }
}

/**
 * Data trimiterii, în ora României.
 * @param {number} millis
 * @return {string}
 */
function formatDate(millis) {
  if (typeof millis !== "number") return "—";
  return new Date(millis).toLocaleString("ro-RO", {
    timeZone: "Europe/Bucharest",
  });
}

/**
 * Escapează un text ca să poată fi pus în HTML.
 * @param {string} text
 * @return {string}
 */
function escapeHtml(text) {
  return text
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll("\"", "&quot;")
      .replaceAll("'", "&#39;");
}
