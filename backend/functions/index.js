const functions = require("firebase-functions");
const functionsV1 = require("firebase-functions/v1");
const {onDocumentCreated} = require("firebase-functions/v2/firestore");
const {defineSecret} = require("firebase-functions/params");
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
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

const FEEDBACK_TYPES = {
  bug: "Ceva nu merge",
  idea: "Idee",
  other: "Altceva",
};
const REPORT_REASONS = {
  "inappropriate-photo": "Fotografie nepotrivită",
  "offensive-text": "Text ofensator",
  "spam": "Spam sau reclamă",
  "other": "Altceva",
};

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

      const type = FEEDBACK_TYPES[data.type] || data.type || "—";
      const user = await describeUser(data.userId);

      await sendOwnerEmail({
        subject: `C00K90 feedback: ${type}`,
        replyTo: user.email,
        tag: "feedback",
        rows: [
          ["Tip", type],
          ["De la", user.label],
          ["Trimis", formatDate(data.createdAt)],
        ],
        text: data.text || "",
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

      await sendOwnerEmail({
        subject: `C00K90 raportare: ${reason} – ${data.recipeName || "rețetă"}`,
        replyTo: reporter.email,
        tag: "report",
        rows: [
          ["Motiv", reason],
          ["Rețeta", `${data.recipeName || "—"} (id: ${data.recipeId || "—"})`],
          ["Autorul rețetei", owner.label],
          ["Raportat de", reporter.label],
          ["Trimis", formatDate(data.createdAt)],
        ],
        text: data.text || "",
      });
    });

/**
 * Numele și emailul unui utilizator, pentru emailurile către owner.
 * @param {string} uid
 * @return {Promise<{label: string, email: (string|undefined)}>}
 */
async function describeUser(uid) {
  if (!uid) return {label: "—", email: undefined};
  try {
    const user = await getAuth().getUser(uid);
    const name = user.displayName || "";
    const email = user.email || undefined;
    const label = [name, email && `<${email}>`].filter(Boolean).join(" ");
    return {label: `${label || "fără nume"} (uid: ${uid})`, email};
  } catch (err) {
    return {label: `uid: ${uid}`, email: undefined};
  }
}

/**
 * Trimite un email simplu către OWNER_EMAIL prin Brevo.
 * @param {{subject: string, replyTo: (string|undefined), tag: string,
 *   rows: Array<Array<string>>, text: string}} message
 * @return {Promise<void>}
 */
async function sendOwnerEmail({subject, replyTo, tag, rows, text}) {
  const htmlRows = rows
      .map(([key, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#666">` +
        `${escapeHtml(key)}</td><td style="padding:4px 0">` +
        `${escapeHtml(String(value))}</td></tr>`)
      .join("");
  const htmlContent =
    `<div style="font-family:sans-serif;font-size:14px">` +
    `<table>${htmlRows}</table>` +
    `<p style="white-space:pre-wrap;border-left:3px solid #ccc;` +
    `padding-left:12px">${escapeHtml(text || "(fără text)")}</p>` +
    `<p><a href="${APP_URL}">Deschide C00K90</a></p></div>`;
  const textContent =
    rows.map(([key, value]) => `${key}: ${value}`).join("\n") +
    `\n\n${text || "(fără text)"}\n\n${APP_URL}`;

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
      replyTo: replyTo ? {email: replyTo} : undefined,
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
