(() => {
  async function load() {
    const status = document.getElementById("orderAutomationStatus");
    const list = document.getElementById("orderAutomationJobs");
    try {
      const response = await fetch("/api/admin/automation");
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not check the order connection");
      status.textContent = result.enabled && !result.missing.length
        ? "Paid-order automation is enabled. Email status means accepted by the email provider; check delivery or bounces in its dashboard."
        : `Automatic order emails are not active yet.${result.missing.length ? ` Setup needed: ${result.missing.join(", ")}.` : " Ready to enable after a test."}`;
      list.replaceChildren();
      const labels = { pending: "Email queued", sending: "Sending email", sent: "Email sent to provider", needs_review: "Needs attention" };
      for (const job of result.jobs) {
        const row = document.createElement("p");
        row.textContent = `${job.order_reference}${job.test_order ? " (test)" : ""} · ${job.customer_email || "No email address"} · ${labels[job.status] || job.status}${job.error_code ? ` · ${job.error_code.replaceAll("_", " ")}` : ""}`;
        if (job.customer_email && job.status === "sent" && !job.test_order) {
          const button = document.createElement("button");
          button.type = "button";
          button.textContent = "Resend form email";
          button.addEventListener("click", async () => {
            if (!confirm(`Resend ${job.order_reference}’s personalization form email to ${job.customer_email}? This keeps the existing private links.`)) return;
            button.disabled = true;
            button.textContent = "Sending…";
            try {
              const response = await fetch(`/api/admin/automation/${job.id}/resend`, {
                method:"POST", headers:{"Content-Type":"application/json"},
                body:JSON.stringify({expectedEmail:job.customer_email})
              });
              const result = await response.json();
              if (!response.ok) throw Error(result.error || "Could not resend email");
              button.textContent = "Resent — accepted by email provider";
              row.append(document.createTextNode(` · Resent to ${result.to} at ${new Date(result.sentAt).toLocaleString()}`));
            } catch (error) {
              button.disabled = false;
              button.textContent = "Retry form email";
              status.textContent = error.message;
            }
          });
          row.append(document.createTextNode(" "), button);
        }
        list.append(row);
      }
      if (!result.jobs.length) list.textContent = "No automatic order emails yet. Manual personalization forms remain in the list above.";
    } catch (error) { status.textContent = error.message; }
  }
  document.addEventListener("DOMContentLoaded", () => {
    window.loadOrderAutomation = load;
    if (document.getElementById("dashboard").style.display !== "none") load();
  });
})();
