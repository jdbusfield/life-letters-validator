import { Router } from "express";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import supabase from "../lib/supabase.js";
import { regenerateOrderPDF, readOrderPDF } from "../lib/pdfGenerator.js";
import {enqueuePrivatePDF} from '../lib/pdfQueue.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const router = Router();

// Admin auth middleware
function requireAdmin(req, res, next) {
  if (req.session && req.session.isAdmin) {
    return next();
  }
  res.status(401).json({ error: "Unauthorized" });
}

// POST /api/admin/login
router.post("/api/admin/login", (req, res) => {
  const { password } = req.body;
  const adminPassword = process.env.ADMIN_PASSWORD;

  if (!adminPassword) {
    return res.status(503).json({ error: "Admin not configured" });
  }

  if (password === adminPassword) {
    req.session.isAdmin = true;
    res.json({ success: true });
  } else {
    res.status(401).json({ error: "Invalid password" });
  }
});

// POST /api/admin/logout
router.post("/api/admin/logout", (req, res) => {
  req.session.destroy();
  res.json({ success: true });
});

// GET /api/admin/check — check if logged in
router.get("/api/admin/check", (req, res) => {
  res.json({ authenticated: !!(req.session && req.session.isAdmin) });
});

// GET /api/admin/orders — list all orders
router.get("/api/admin/orders", requireAdmin, async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({ error: "Database not configured" });
    }

    const { status, page = 1, limit = 20 } = req.query;
    const offset = (parseInt(page) - 1) * parseInt(limit);

    let query = supabase
      .from("orders")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(offset, offset + parseInt(limit) - 1);

    if (status && status !== "all") {
      query = query.eq("status", status);
    }

    const { data: orders, error, count } = await query;

    if (error) {
      console.error("Orders fetch error:", error);
      return res.status(500).json({ error: "Failed to fetch orders" });
    }

    res.json({ orders, total: count, page: parseInt(page), limit: parseInt(limit) });
  } catch (error) {
    console.error("Admin orders error:", error);
    res.status(500).json({ error: "Failed to fetch orders" });
  }
});

// GET /api/admin/orders/:orderId — get full order detail
router.get("/api/admin/orders/:orderId", requireAdmin, async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({ error: "Database not configured" });
    }

    const { data: order, error: orderError } = await supabase
      .from("orders")
      .select("*")
      .eq("id", req.params.orderId)
      .single();

    if (orderError || !order) {
      return res.status(404).json({ error: "Order not found" });
    }

    const { data: entries, error: entriesError } = await supabase
      .from("letter_entries")
      .select("*")
      .eq("order_id", order.id)
      .order("letter");

    if (entriesError) {
      console.error("Entries fetch error:", entriesError);
      return res.status(500).json({ error: "Failed to fetch order entries" });
    }

    res.json({ order, entries });
  } catch (error) {
    console.error("Admin order detail error:", error);
    res.status(500).json({ error: "Failed to fetch order detail" });
  }
});

// PATCH /api/admin/orders/:orderId/status — update order status
router.patch(
  "/api/admin/orders/:orderId/status",
  requireAdmin,
  async (req, res) => {
    try {
      if (!supabase) {
        return res.status(503).json({ error: "Database not configured" });
      }

      const { status } = req.body;
      const validStatuses = ["submitted", "in_progress", "printed", "shipped"];

      if (!validStatuses.includes(status)) {
        return res.status(400).json({ error: "Invalid status" });
      }

      const { data: existing } = await supabase.from("orders").select("survey_id,personalization_deleted_at").eq("id", req.params.orderId).single();
      if (existing?.personalization_deleted_at) return res.status(410).json({ error: "The personalization files for this set have been removed" });
      if (existing?.survey_id) {
        const { data, error } = await supabase.rpc("set_life_letters_order_status", { p_order_id: req.params.orderId, p_status: status });
        if (error?.code === "22023") return res.status(409).json({ error: "This customer is still editing their cards. Wait for resubmission before preparing this set." });
        if (error) throw error;
        return res.json({ success: true, order: data });
      }

      const { data: order, error } = await supabase
        .from("orders")
        .update({ status, updated_at: new Date().toISOString() })
        .eq("id", req.params.orderId)
        .select()
        .single();

      if (error || !order) {
        return res.status(404).json({ error: "Order not found" });
      }

      res.json({ success: true, order });
    } catch (error) {
      console.error("Status update error:", error);
      res.status(500).json({ error: "Failed to update status" });
    }
  }
);

// GET /api/admin/export/:orderId — regenerate the print-ready card deck and download
router.get("/api/admin/export/:orderId", requireAdmin, async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({ error: "Database not configured" });
    }

    const {data:savedSet}=await supabase.from('orders').select('*').eq('id',req.params.orderId).single();
    if(savedSet?.survey_id){
      if(!savedSet.pdf_url){
        const job=await enqueuePrivatePDF(savedSet);
        return res.status(202).json({queued:true,state:job.state,message:'PDF queued. Check PDF preparation in admin.'});
      }
      res.set('Content-Type','application/pdf').set('Cache-Control','private, no-store');
      res.set('Content-Disposition',`attachment; filename="life-letters-order-${savedSet.order_number}.pdf"`);
      return res.send(await readOrderPDF(savedSet));
    }
    const pdfUrl = await regenerateOrderPDF(req.params.orderId);
    if (!pdfUrl) {
      return res.status(500).json({ error: "PDF generation failed" });
    }

    const { data: order } = await supabase
      .from("orders")
      .select("order_number,pdf_url,survey_id,survey_revision")
      .eq("id", req.params.orderId)
      .single();

    const filename = `life-letters-order-${order?.order_number || req.params.orderId}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);

    res.send(await readOrderPDF(order));
  } catch (error) {
    console.error("Export error:", error);
    res.status(500).json({ error: error.message || "Failed to export order" });
  }
});

// GET /api/admin/orders/:orderId/pdf — download generated PDF
router.get("/api/admin/orders/:orderId/pdf", requireAdmin, async (req, res) => {
  try {
    if (!supabase) {
      return res.status(503).json({ error: "Database not configured" });
    }

    const { data: order } = await supabase
      .from("orders")
      .select("pdf_url, order_number, survey_id,survey_revision")
      .eq("id", req.params.orderId)
      .single();

    if (!order) {
      return res.status(404).json({ error: "Order not found" });
    }

    if (!order.pdf_url) {
      return res.status(404).json({ error: "PDF not yet generated" });
    }

    const filename = `life-letters-order-${order.order_number}.pdf`;
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", `${req.query.inline === "1" ? "inline" : "attachment"}; filename="${filename}"`);

    res.send(await readOrderPDF(order));
  } catch (error) {
    console.error("PDF download error:", error);
    res.status(500).json({ error: "Failed to get PDF" });
  }
});

// POST /api/admin/orders/:orderId/regenerate-pdf — regenerate the PDF
router.post(
  "/api/admin/orders/:orderId/regenerate-pdf",
  requireAdmin,
  async (req, res) => {
    try {
      const {data:savedSet}=await supabase.from('orders').select('*').eq('id',req.params.orderId).single();
      if(savedSet?.survey_id){
        const job=await enqueuePrivatePDF(savedSet,{force:true});
        return res.status(202).json({queued:true,state:job.state,message:'PDF queued. You may continue working; its status appears in PDF preparation.'});
      }
      const pdfUrl = await regenerateOrderPDF(req.params.orderId);
      if (!pdfUrl) {
        return res.status(500).json({ error: "PDF generation failed" });
      }
      res.json({ success: true, pdfUrl });
    } catch (error) {
      console.error("PDF regenerate error:", error);
      res.status(500).json({ error: error.message || "Failed to regenerate PDF" });
    }
  }
);

// GET /admin — serve admin page
router.get("/admin", (_req, res) => {
  res.sendFile(join(__dirname, "..", "public", "admin.html"));
});
router.get('/admin/tools',(_req,res)=>res.sendFile(join(__dirname,'..','public','admin-tools.html')));

export default router;
