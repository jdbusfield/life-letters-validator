import express from "express";
import session from "express-session";
import { fileURLToPath } from "url";
import { dirname, join } from "path";
import dotenv from "dotenv";
import multer from "multer";

import apiRoutes from "./routes/api.js";
import uploadRoutes from "./routes/upload.js";
import adminRoutes from "./routes/admin.js";
import surveyRoutes from "./routes/surveys.js";
import shopifyWebhookRoutes, { createAutomationAdminRouter } from "./routes/shopify.js";
import { startPersonalizationReminderWorker } from "./lib/personalizationReminders.js";
import { startSurveyEmailWorker } from "./lib/surveyEmail.js";
import { startSubmissionAlertWorker, createSubmissionAlertAdminRouter } from "./lib/submissionAlerts.js";
import { startPhotoRetentionWorker, createRetentionAdminRouter } from "./lib/photoRetention.js";
import {startPdfWorker,createPdfQueueAdminRouter} from './lib/pdfQueue.js';
import {createTrackerRouter,verifyTrackerStorage} from './lib/adminTracker.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env from the project directory
dotenv.config({ path: join(__dirname, ".env") });

const app = express();

// Trust proxy (needed for secure cookies on Render, Railway, etc.)
app.set("trust proxy", 1);
app.use((_req, res, next) => {
  res.set("Referrer-Policy", "no-referrer").set("X-Content-Type-Options", "nosniff");
  next();
});

// Middleware
// Shopify signatures must be verified against the exact bytes, before JSON parsing.
app.use(shopifyWebhookRoutes);
app.use(express.json());
app.use(
  session({
    secret: process.env.SESSION_SECRET || "life-letters-default-secret",
    resave: false,
    saveUninitialized: false,
    cookie: {
      secure: process.env.NODE_ENV === "production",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  })
);

// Static files
app.use(express.static(join(__dirname, "public")));

// Routes
app.use(apiRoutes);
app.use(uploadRoutes);
app.use(adminRoutes);
app.use(createTrackerRouter());
app.use(surveyRoutes);
app.use(createAutomationAdminRouter());
app.use(createSubmissionAlertAdminRouter());
app.use(createRetentionAdminRouter());
app.use(createPdfQueueAdminRouter());

// Multer error handler
app.use((err, _req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res
        .status(413)
        .json({ error: "File too large. Maximum size is 10 MB." });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err) {
    return res.status(400).json({ error: err.message });
  }
  next();
});

const PORT = process.env.PORT || 3456;
const stopWorkers = [];
const httpServer = app.listen(PORT, () => {
  verifyTrackerStorage();
  console.log(
    `\n  Life Letters running at http://localhost:${PORT}\n`
  );
  if(process.env.SEND_OLDER_FIRST_REMINDERS==='20261207')import('./lib/olderOrderReminders.js').then(m=>m.sendOlderFirstReminders()).catch(error=>console.error('Older order reminders stopped',{reason:String(error.message||'unknown').slice(0,160)}));
  if(process.env.SEND_OWNER_REMINDER_TESTS==='20261207')import('./lib/reminderEmailTests.js').then(m=>m.runReminderEmailTests()).catch(error=>console.error('Owner reminder email tests could not complete',{reason:String(error.message||'unknown').slice(0,160)}));
  stopWorkers.push(startPersonalizationReminderWorker(), startSurveyEmailWorker(), startSubmissionAlertWorker(), startPhotoRetentionWorker(),startPdfWorker());
});
process.once("SIGTERM", () => {
  stopWorkers.forEach(stop => stop?.());
  httpServer.close();
});
