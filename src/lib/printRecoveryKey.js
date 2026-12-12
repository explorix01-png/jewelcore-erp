// Prints the recovery key on a clean sheet (works in the installed app window too: hidden iframe, no pop-up).
const esc = (s) => String(s || "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function printRecoveryKey({ key, email, shopName }) {
  const when = new Date().toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>JewelX recovery key</title>
<style>
  body { font-family: Arial, sans-serif; color: #101828; margin: 40px; }
  h1 { font-family: Georgia, serif; font-size: 26px; margin: 0 0 4px; }
  .sub { color: #667085; font-size: 13px; margin-bottom: 28px; }
  .box { border: 2px dashed #b8913f; border-radius: 10px; padding: 22px; text-align: center; margin: 18px 0 26px; }
  .key { font-family: "Courier New", monospace; font-size: 26px; font-weight: bold; letter-spacing: 2px; }
  table { border-collapse: collapse; font-size: 14px; }
  td { padding: 4px 16px 4px 0; vertical-align: top; }
  td:first-child { color: #667085; }
  ul { font-size: 13.5px; line-height: 1.6; padding-left: 18px; }
</style></head><body>
<h1>JewelX — Account recovery key</h1>
<div class="sub">Keep this sheet somewhere safe and private (for example with your shop documents). Anyone holding it can reset your passwords.</div>
<table>
  <tr><td>Account</td><td><b>${esc(email)}</b></td></tr>
  ${shopName ? `<tr><td>Shop</td><td>${esc(shopName)}</td></tr>` : ""}
  <tr><td>Created</td><td>${esc(when)}</td></tr>
</table>
<div class="box"><div class="key">${esc(key)}</div></div>
<ul>
  <li>Use it on the sign-in page: <b>Forgot password → Use recovery key</b>. It resets your login password and master password.</li>
  <li>After using it you get a new recovery key; this one stops working.</li>
  <li>If this sheet is lost or seen by someone else, create a new key in <b>My account &amp; security</b>.</li>
</ul>
</body></html>`;
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 1500);
  }, 250);
}
