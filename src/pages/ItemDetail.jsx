import React, { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate, useLocation, Link } from "react-router-dom";
import { FiArrowLeft, FiPackage, FiTruck, FiShoppingCart, FiAlertTriangle, FiEdit2, FiCheck, FiRefreshCw, FiX, FiPrinter, FiTrash2, FiPlus } from "react-icons/fi";
import { printLabel, printDualLabel } from "../printLabel.js";
import { C, GLOBAL_CSS, API, Field, asNum, todayISO, fmtINR, fmtDate, fmt2, offerLabel } from "../ui.jsx";
import DateInput from "../comps/DateInput.jsx";
import CategorySelect from "../comps/CategorySelect.jsx";
import PackSizes from "../comps/PackSizes.jsx";
import HsnInput from "../comps/HsnInput.jsx";
import usePageMeta from "../usePageMeta.js";
import toast from "../toast.js";

const today = todayISO();
const user = (() => { try { return JSON.parse(localStorage.getItem("user") || "null"); } catch { return null; } })();
const isAdmin = user?.role === "admin";
const in90  = new Date(new Date().getTime() + 90 * 86400000).toISOString().slice(0, 10);

function InfoRow({ label, value, bold }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "7px 0", borderBottom: "1px solid #f3f4f6", fontSize: 13 }}>
      <span style={{ color: C.textSub }}>{label}</span>
      <span style={{ fontWeight: bold ? 700 : 500, color: C.text }}>{value}</span>
    </div>
  );
}

function SectionCard({ icon, title, children, color, actions }) {
  return (
    <div className="g-card" style={{ marginBottom: 20 }}>
      <div className="g-card-head" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
        <div className="g-card-title">
          <span style={{ color: color || C.brand }}>{icon}</span>
          {title}
        </div>
        {actions}
      </div>
      <div className="g-card-body" style={{ padding: 0 }}>{children}</div>
    </div>
  );
}

export default function ItemDetail() {
  const { itemId } = useParams();
  const navigate   = useNavigate();
  // Opened from the phone inventory screen (/m/item/:id): one column, Back returns there
  const onPhone    = useLocation().pathname.startsWith("/m/");
  const listPath   = onPhone ? "/m/inventory" : "/inventory";
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [editForm, setEditForm] = useState({});
  const [saving, setSaving]   = useState(false);
  // Inline batch-edit state (only for inventory rows with no purchase_bill_id)
  const [editBatchId, setEditBatchId]     = useState(null);
  const [editBatchNo, setEditBatchNo]     = useState("");
  const [editBatchExp, setEditBatchExp]   = useState("");
  const [editBatchQty, setEditBatchQty]   = useState("");
  const [batchSaving, setBatchSaving]     = useState(false);
  const [addingBatch, setAddingBatch]     = useState(false);
  const [newBatch, setNewBatch]           = useState(null);
  // Item master, used to pick the bulk item a packet is cut from
  const [itemMaster, setItemMaster] = useState([]);
  useEffect(() => {
    (async () => {
      try {
        const r = await fetch(`${API}/get_items_all.php?limit=10000`);
        const j = await r.json();
        if (j.status === "success") setItemMaster(j.data || []);
      } catch { /* picker just stays empty */ }
    })();
  }, []);
  usePageMeta(data ? `${data.item?.name || "Item"} — Detail` : "Item Detail", "Item stock, batches, purchase and sales history");

  const startEdit = () => {
    const it = data.item;
    setEditForm({
      name: it.name || "",
      code: it.code || "",
      hsn: it.hsn || "",
      category: it.category || "",
      mrp: String(it.mrp || ""),
      salePrice: String(it.salePrice || it.sale_price || ""),
      packSize: it.packSize != null ? String(it.packSize) : (it.pack_size != null ? String(it.pack_size) : ""),
      bagSalePrice: it.bagSalePrice != null ? String(it.bagSalePrice) : (it.bag_sale_price != null ? String(it.bag_sale_price) : ""),
      purchasePrice: String(it.purchasePrice || it.purchase_price || ""),
      offerQty:   asNum(it.offer_qty)   > 0 ? String(it.offer_qty)   : "",
      offerPrice: asNum(it.offer_price) > 0 ? String(it.offer_price) : "",
      tax: String(it.tax || it.tax_pct || ""),
      is_primary: it.is_primary != 0,
      isBulk: Number(it.is_bulk) === 1,
    });
    setEditing(true);
  };

  const cancelEdit = () => setEditing(false);

  const saveEdit = async () => {
    if (!editForm.name.trim() || !editForm.code.trim()) return toast.warn("Name and Code are required");
    setSaving(true);
    try {
      const r = await fetch(`${API}/update_item.php`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: Number(itemId),
          name: editForm.name.trim(),
          code: editForm.code.trim(),
          hsn: editForm.hsn.trim(),
          category: (editForm.category || "").trim(),
          mrp: asNum(editForm.mrp),
          salePrice: asNum(editForm.salePrice),
          packSize:     editForm.packSize     ? asNum(editForm.packSize)     : null,
          bagSalePrice: editForm.bagSalePrice ? asNum(editForm.bagSalePrice) : null,
          purchasePrice: asNum(editForm.purchasePrice),
          offerQty:   asNum(editForm.offerQty),
          offerPrice: asNum(editForm.offerPrice),
          tax: asNum(editForm.tax),
          is_primary: editForm.is_primary,
          isBulk: !!editForm.isBulk,
          updatedBy: user?.id || 1,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== "success") throw new Error(j.message || "Update failed");
      // Reload rather than patch locally: changing a bulk item's per-kg price
      // reprices its pack sizes on the server.
      await loadDetail();
      setEditing(false);
    } catch (e) {
      toast.error(e.message || "Failed to update");
    } finally {
      setSaving(false);
    }
  };

  // Bag-pricing helper (only used for Rice items). Same formula as AddPurchase.
  const [pricingHelper, setPricingHelper] = useState({ delivery: "13", kgMarkup: "5", bagMarkup: "50" });
  // MRP convention for rice: per-kg sale price × pack size (kg per bag).
  const computeBagPrices = (purchasePrice, packSize, helper) => {
    const pp = asNum(purchasePrice), ps = asNum(packSize);
    const dl = asNum(helper.delivery), km = asNum(helper.kgMarkup), bm = asNum(helper.bagMarkup);
    if (pp <= 0 || ps <= 0) return null;
    const salePerKg = Math.ceil(((pp + dl) / ps) + km);
    return {
      salePrice:    String(salePerKg),
      bagSalePrice: String(Math.ceil(pp + dl + bm)),
      mrp:          String(salePerKg * ps),
    };
  };
  const applyBagPricing = (next, helper = pricingHelper) => {
    if (!/^Rice\b/i.test(next.category || "")) return next;
    const calc = computeBagPrices(next.purchasePrice, next.packSize, helper);
    if (!calc) return next;
    // Always overwrite sale price + bag price + MRP on price/pack changes so
    // the printed-MRP stays consistent with per-kg × pack-size.
    return { ...next, salePrice: calc.salePrice, bagSalePrice: calc.bagSalePrice, mrp: calc.mrp };
  };

  const ef = (key, val) => setEditForm((p) => {
    const next = { ...p, [key]: val };
    // Recalculate per-kg + per-bag prices when relevant inputs change on a Rice item
    if (["purchasePrice", "packSize", "category"].includes(key)) return applyBagPricing(next);
    return next;
  });

  /* ── Delete item (master) ────────────────────────────────────── */
  const deleteItem = async () => {
    const it = data.item;
    if (!window.confirm(`Delete item "${it.name}"?\n\nThis removes the item from master and all its inventory batches. Historical sales/purchases stay intact.`)) return;
    setSaving(true);
    try {
      let r = await fetch(`${API}/delete_item.php`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId: Number(itemId), deletedBy: user?.id || 1 }),
      });
      let j = await r.json().catch(() => ({}));
      if (j.status === "needs_confirm") {
        if (!window.confirm(`${j.message}\n\nProceed anyway?`)) { setSaving(false); return; }
        r = await fetch(`${API}/delete_item.php`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ itemId: Number(itemId), force: true, deletedBy: user?.id || 1 }),
        });
        j = await r.json().catch(() => ({}));
      }
      if (!r.ok || j.status !== "success") throw new Error(j.message || "Failed");
      toast.success("Item deleted");
      navigate(listPath);
    } catch (e) { toast.error(e.message || "Failed to delete"); }
    finally { setSaving(false); }
  };

  /* ── Edit a single inventory batch ──────────────────────────────
     Stock and expiry can be corrected on any batch: a recount or a mis-read
     expiry date should not mean reopening a months-old purchase bill. The
     batch NUMBER stays owned by the bill on rows that came from one, so the
     inventory row and the bill snapshot cannot drift apart. */
  const startEditBatch = (b) => {
    setEditBatchId(Number(b.id));
    setEditBatchNo(b.batch_no || "");
    setEditBatchExp(b.exp_date || "");
    setEditBatchQty(String(asNum(b.current_qty)));
  };
  const cancelEditBatch = () => {
    setEditBatchId(null); setEditBatchNo(""); setEditBatchExp(""); setEditBatchQty("");
  };
  const saveEditBatch = async () => {
    if (editBatchId == null) return;
    const qtyNum = asNum(editBatchQty);
    if (editBatchQty.trim() !== "" && (!isFinite(qtyNum) || qtyNum < 0)) {
      return toast.error("Stock must be 0 or greater");
    }
    // A six-figure count is a typo here, not a stock level — this is how ten
    // million bottles of Campa Cola once got onto the books.
    if (qtyNum > 100000) return toast.error("That quantity looks mis-typed. Enter 100000 or less.");
    setBatchSaving(true);
    try {
      const r = await fetch(`${API}/update_inventory_batch.php`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inventoryId: editBatchId,
          batch_no: editBatchNo.trim(),
          exp_date: editBatchExp || "",
          current_qty: editBatchQty.trim() === "" ? null : qtyNum,
          updatedBy: user?.id || 0,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== "success") throw new Error(j.message || "Update failed");
      // Patch local data from what the server says it stored, not from the
      // inputs — a bill-linked row keeps the bill's batch number and the box
      // must not go on showing something the database refused.
      setData((prev) => ({
        ...prev,
        batches: prev.batches.map((b) =>
          Number(b.id) === editBatchId
            ? {
                ...b,
                batch_no: j.data?.batch_no ?? editBatchNo.trim(),
                exp_date: editBatchExp || null,
                current_qty: editBatchQty.trim() === "" ? b.current_qty : qtyNum,
              }
            : b
        ),
      }));
      toast.success("Batch updated");
      cancelEditBatch();
    } catch (e) { toast.error(e.message || "Failed to update"); }
    finally { setBatchSaving(false); }
  };

  /* ── Add a batch by hand ────────────────────────────────────────
     For stock that never came through a purchase bill — an opening count, a
     sample, something bought over the counter. Batch number and expiry are
     both optional; prices default to the item master so the usual case is to
     type a quantity and save. add_inventory.php folds the quantity into an
     existing batch when the number and expiry already match. */
  const startAddBatch = () => {
    setEditBatchId(null);
    setNewBatch({
      batch_no: "",
      exp_date: "",
      qty: "",
      purchase_price: String(asNum(item.purchasePrice || item.purchase_price) || ""),
      mrp:            String(asNum(item.mrp) || ""),
      sale_price:     String(asNum(item.salePrice || item.sale_price) || ""),
      tax_pct:        String(asNum(item.tax || item.tax_pct) || 0),
      gst_flag:       1,
    });
    setAddingBatch(true);
  };
  const cancelAddBatch = () => { setAddingBatch(false); setNewBatch(null); };
  const saveNewBatch = async () => {
    const qtyNum = asNum(newBatch.qty);
    if (!(qtyNum > 0)) return toast.error("Enter how many units you are adding");
    if (qtyNum > 100000) return toast.error("That quantity looks mis-typed. Enter 100000 or less.");
    if (newBatch.exp_date && newBatch.exp_date < today
        && !window.confirm("That expiry date has already passed. Add it anyway?")) return;
    setBatchSaving(true);
    try {
      const r = await fetch(`${API}/add_inventory.php`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: Number(itemId),
          batchNo: newBatch.batch_no.trim(),
          expDate: newBatch.exp_date || "",
          qty: qtyNum,
          mrp: asNum(newBatch.mrp),
          purchasePrice: asNum(newBatch.purchase_price),
          salePrice: asNum(newBatch.sale_price),
          taxPct: asNum(newBatch.tax_pct),
          gstFlag: Number(newBatch.gst_flag) === 1 ? 1 : 0,
          userId: user?.id || 0,
        }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== "success") throw new Error(j.message || "Could not add stock");
      toast.success("Stock added");
      cancelAddBatch();
      loadDetail();          // reload rather than patch — the server may have merged into an existing batch
    } catch (e) { toast.error(e.message || "Could not add stock"); }
    finally { setBatchSaving(false); }
  };

  /* ── Delete a single inventory batch ─────────────────────────── */
  const deleteBatch = async (batchId, label) => {
    if (!window.confirm(`Delete batch "${label}"?\n\nThis removes the inventory record. Historical sales/purchases are unaffected.`)) return;
    try {
      const r = await fetch(`${API}/delete_inventory.php`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inventoryId: batchId, deletedBy: user?.id || 1 }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || j.status !== "success") throw new Error(j.message || "Failed");
      // Remove from local state
      setData((prev) => ({ ...prev, batches: prev.batches.filter((b) => Number(b.id) !== Number(batchId)) }));
      toast.success("Batch deleted");
    } catch (e) { toast.error(e.message || "Failed to delete"); }
  };

  const loadDetail = useCallback(async () => {
    try {
      const r = await fetch(`${API}/get_item_detail.php?item_id=${itemId}`);
      const j = await r.json();
      if (j.status === "success") setData(j);
      else toast.error(j.message);
    } catch { toast.error("Failed to load"); }
    finally { setLoading(false); }
  }, [itemId]);
  useEffect(() => { loadDetail(); }, [loadDetail]);

  if (loading) return (
    <div id="g-root" style={{ padding: "40px", textAlign: "center", color: C.textSub }}>
      <style>{GLOBAL_CSS}</style>Loading item details…
    </div>
  );

  if (!data) return null;

  const { item, batches, purchase_history, sales_history, bulk } = data;
  // A bulk item holds stock in kg and its prices are per kg; a pack is cut from one.
  const isBulkItem = Number(item.is_bulk) === 1;
  const isPack     = !!item.bulk_item_id;
  const perKg      = isBulkItem ? " / kg" : "";

  // Aggregate totals
  const totalStock     = batches.reduce((a, b) => a + asNum(b.current_qty), 0);
  const totalPurchased = purchase_history.reduce((a, r) => a + asNum(r.qty), 0);
  const totalSold      = sales_history.reduce((a, r) => a + asNum(r.qty), 0);
  const stockValue     = batches.reduce((a, b) => a + asNum(b.current_qty) * asNum(b.purchase_price), 0);
  const hasExpired     = batches.some((b) => b.exp_date && b.exp_date < today && asNum(b.current_qty) > 0);
  const hasExpiring    = batches.some((b) => b.exp_date && b.exp_date >= today && b.exp_date <= in90 && asNum(b.current_qty) > 0);

  return (
    <div id="g-root" style={{ padding: onPhone ? "12px 10px" : "20px 26px", background: C.bg, minHeight: "100vh" }}>
      <style>{GLOBAL_CSS}</style>

      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", gap: onPhone ? 10 : 14, marginBottom: onPhone ? 14 : 22, flexWrap: onPhone ? "wrap" : "nowrap" }}>
        <button className="g-btn ghost sm" onClick={() => navigate(listPath)}>
          <FiArrowLeft size={14} /> Back
        </button>
        <div style={{ width: 42, height: 42, borderRadius: 11, background: C.brand, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff" }}>
          <FiPackage size={20} />
        </div>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 900, color: C.text }}>{item.name}</h2>
          <p style={{ margin: "2px 0 0", fontSize: 13, color: C.textSub }}>
            Code: <strong>{item.code}</strong>
            {item.hsn && <> · HSN: {item.hsn}</>}
          </p>
        </div>
        {hasExpired  && <span style={{ marginLeft: 8, padding: "3px 10px", borderRadius: 6, background: C.redLight,    color: C.red,    fontWeight: 700, fontSize: 12 }}>⚠ Expired Stock</span>}
        {hasExpiring && <span style={{ marginLeft: 8, padding: "3px 10px", borderRadius: 6, background: C.yellowLight, color: C.yellow, fontWeight: 700, fontSize: 12 }}>⚠ Expiring Soon</span>}
        <div style={{ marginLeft: onPhone ? 0 : "auto", display: "flex", gap: 8, flexWrap: "wrap", width: onPhone ? "100%" : "auto" }}>
          <button className="g-btn ghost sm" onClick={() => {
            const input = window.prompt("How many copies?", "1");
            if (input === null) return;
            const copies = Math.max(1, Math.min(99, parseInt(input, 10) || 1));
            printLabel({ itemName: item.name, salePrice: item.salePrice || item.sale_price, itemCode: item.code, copies });
          }}>
            <FiPrinter size={13} /> Print Label
          </button>
          <button className="g-btn ghost sm" title="Two barcodes on one 50×23mm label, no text — for dual-label stock"
            onClick={() => {
              const input = window.prompt("How many labels (each has 2 barcodes)?", "1");
              if (input === null) return;
              const copies = Math.max(1, Math.min(99, parseInt(input, 10) || 1));
              printDualLabel({ itemCode: item.code, copies });
            }}>
            <FiPrinter size={13} /> Print Dual Label
          </button>
          {/^Rice\b/i.test(item.category || "") && (item.bagSalePrice || item.bag_sale_price) && (item.packSize || item.pack_size) && (
            <button className="g-btn ghost sm" onClick={() => {
              const input = window.prompt("How many copies?", "1");
              if (input === null) return;
              const copies = Math.max(1, Math.min(99, parseInt(input, 10) || 1));
              const ps  = item.packSize || item.pack_size;
              const bsp = item.bagSalePrice || item.bag_sale_price;
              printLabel({ itemName: `${item.name} (${ps}kg bag)`, salePrice: bsp, itemCode: item.code, copies });
            }}>
              <FiPrinter size={13} /> Print Bag Label
            </button>
          )}
          <button className="g-btn danger sm" disabled={saving} onClick={deleteItem} title="Delete this item from master">
            <FiTrash2 size={13} /> Delete Item
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: onPhone ? "minmax(0, 1fr)" : "320px 1fr", gap: onPhone ? 14 : 20, alignItems: "start" }}>

        {/* LEFT — item details + stats */}
        <div>
          {/* Item master details */}
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-head">
              <div className="g-card-title"><FiPackage size={15} style={{ color: C.brand }} /> Item Details</div>
              {!editing ? (
                <button className="g-btn ghost sm" onClick={startEdit}><FiEdit2 size={13} /> Edit</button>
              ) : (
                <div style={{ display: "flex", gap: 6 }}>
                  <button className="g-btn ghost sm" onClick={cancelEdit} disabled={saving}><FiX size={13} /> Cancel</button>
                  <button className="g-btn primary sm" onClick={saveEdit} disabled={saving}>{saving ? <FiRefreshCw size={13} style={{ animation: "spin 1s linear infinite" }} /> : <FiCheck size={13} />} {saving ? "Saving…" : "Save"}</button>
                </div>
              )}
            </div>
            {!editing ? (
              <div style={{ padding: "0 18px 4px" }}>
                <InfoRow label="Name"           value={item.name} bold />
                <InfoRow label="Code"           value={item.code} bold />
                <InfoRow label="Category"       value={item.category || "—"} />
                <InfoRow label="HSN"            value={item.hsn || "—"} />
                {isBulkItem && <InfoRow label="Type" value="Bulk item — stock in kg, sold as packs" bold />}
                <InfoRow label={`MRP${perKg}`}            value={`₹${item.mrp}`} bold />
                <InfoRow label={`Sale Price${perKg}`}     value={`₹${item.salePrice || item.sale_price}`} />
                <InfoRow label={`Purchase Price${perKg}`} value={`₹${item.purchasePrice || item.purchase_price}`} />
                <InfoRow label="Tax %"          value={asNum(item.tax || item.tax_pct) > 0 ? `${item.tax || item.tax_pct}%` : "None"} />
                {offerLabel(item.offer_qty, item.offer_price) && (
                  <InfoRow label="Offer" bold value={
                    <span>
                      {offerLabel(item.offer_qty, item.offer_price)}
                      <span style={{ color: C.textSub, fontWeight: 500 }}>
                        {" "}— ₹{fmt2(asNum(item.offer_price) / asNum(item.offer_qty))} each
                      </span>
                    </span>
                  } />
                )}
                {/^Rice\b/i.test(item.category || "") && (item.packSize || item.pack_size) && (
                  <>
                    <InfoRow label="Pack Size"      value={`${item.packSize || item.pack_size} kg / bag`} />
                    <InfoRow label="Bag Sale Price" value={`₹${item.bagSalePrice || item.bag_sale_price || "—"}`} />
                  </>
                )}
                {(item.bulkItemId || item.bulk_item_id) && (
                  <>
                    <InfoRow label="Cut from" value={
                      <Link to={`/inventory/${item.bulk_item_id}`} style={{ color: C.brand, fontWeight: 700 }}>
                        {bulk?.cut_from?.name || "Bulk item"}
                      </Link>
                    } />
                    <InfoRow label="Pack weight" value={`${asNum(item.pack_weight)} kg per pack`} />
                    <InfoRow label="Packs available" value={`${bulk?.packs_available ?? 0} (from ${fmt2(bulk?.stock_kg ?? 0)} kg)`} bold />
                  </>
                )}
                {isPack && (
                  <div style={{ margin: "8px 0 10px", padding: "8px 10px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8, fontSize: 12, color: C.textSub }}>
                    This pack holds no stock of its own. Its price follows the bulk item's per-kg price:
                    you can change it here, but the next purchase of the bulk item resets it.
                  </div>
                )}
              </div>
            ) : (
              <div style={{ padding: "14px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
                <Field label="Item Name" required>
                  <input className="g-inp" value={editForm.name} onChange={(e) => ef("name", e.target.value)} />
                </Field>
                <Field label="Item Code" required>
                  <input className="g-inp" value={editForm.code} onChange={(e) => ef("code", e.target.value)} />
                </Field>
                <Field label="Category" hint="Picking a category auto-fills HSN and tax">
                  <CategorySelect className="g-inp" value={editForm.category}
                    onChange={(v) => ef("category", v)}
                    onPick={(c) => setEditForm((p) => ({ ...p, category: c.name, hsn: c.hsn || p.hsn, tax: String(c.tax) }))}
                    placeholder="Select category" />
                </Field>
                <Field label="HSN Code">
                  <HsnInput className="g-inp" value={editForm.hsn}
                    onChange={(v) => ef("hsn", v)}
                    onPick={(h) => setEditForm((p) => ({ ...p, hsn: h.hsn, tax: String(h.gst ?? p.tax) }))}
                    placeholder="HSN code" />
                </Field>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                  <Field label={`MRP (₹)${editForm.isBulk ? " / kg" : ""}`}>
                    <input className="g-inp" value={editForm.mrp} onChange={(e) => ef("mrp", e.target.value)} inputMode="decimal" />
                  </Field>
                  <Field label={`Sale Price (₹)${editForm.isBulk ? " / kg" : ""}`}
                    hint={editForm.isBulk ? "Every pack size follows this" : /^Rice\b/i.test(editForm.category || "") ? "Per-kg loose rate" : undefined}>
                    <input className="g-inp" value={editForm.salePrice} onChange={(e) => ef("salePrice", e.target.value)} inputMode="decimal" />
                  </Field>
                  <Field label={`Purchase Price (₹)${editForm.isBulk ? " / kg" : ""}`}>
                    <input className="g-inp" value={editForm.purchasePrice} onChange={(e) => ef("purchasePrice", e.target.value)} inputMode="decimal" />
                  </Field>
                  <Field label="Tax %">
                    <input className="g-inp" value={editForm.tax} onChange={(e) => ef("tax", e.target.value)} inputMode="decimal" />
                  </Field>
                  {/^Rice\b/i.test(editForm.category || "") && (
                    <>
                      <Field label="Pack Size (kg)" hint="Leave blank for normal items">
                        <input className="g-inp" value={editForm.packSize} onChange={(e) => ef("packSize", e.target.value)} inputMode="decimal" placeholder="e.g. 26" />
                      </Field>
                      <Field label="Bag Sale Price (₹)" hint="Auto-calc on price/pack change; editable">
                        <input className="g-inp" value={editForm.bagSalePrice} onChange={(e) => ef("bagSalePrice", e.target.value)} inputMode="decimal" placeholder="0.00" />
                      </Field>
                    </>
                  )}
                </div>

                {/* Quantity offer — "buy N for ₹X" at the till. Not for bulk items:
                    those are stocked in kg and never sold at the counter. */}
                {!editForm.isBulk && (
                  <div style={{ padding: "10px 12px", background: "#f8fafc", border: "1px solid #e2e8f0", borderRadius: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, color: C.text, marginBottom: 8 }}>
                      Quantity offer <span style={{ fontWeight: 500, color: C.textSub }}>— leave blank for none</span>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                      <Field label="Buy how many" hint="2 or more">
                        <input className="g-inp" value={editForm.offerQty} onChange={(e) => ef("offerQty", e.target.value)} inputMode="numeric" placeholder="e.g. 2" />
                      </Field>
                      <Field label="For price (₹)" hint="Total for that many">
                        <input className="g-inp" value={editForm.offerPrice} onChange={(e) => ef("offerPrice", e.target.value)} inputMode="decimal" placeholder="e.g. 699" />
                      </Field>
                    </div>
                    {asNum(editForm.offerQty) >= 2 && asNum(editForm.offerPrice) > 0 && (
                      <div style={{ marginTop: 6, fontSize: 11.5, color: C.textSub }}>
                        ₹{fmt2(asNum(editForm.offerPrice) / asNum(editForm.offerQty))} each — customer saves
                        ₹{fmt2(Math.max(0, asNum(editForm.offerQty) * asNum(editForm.salePrice) - asNum(editForm.offerPrice)))}
                        {" "}against {editForm.offerQty} × ₹{fmt2(asNum(editForm.salePrice))}.
                        Odd pieces beyond the offer sell at the sale price.
                      </div>
                    )}
                  </div>
                )}

                {/* Bulk switch. A pack (cut from another bulk item) can't be one,
                    and Rice bag items are priced per bag by their own formula. */}
                {!isPack && !(/^Rice\b/i.test(editForm.category || "") && asNum(editForm.packSize) > 0) && (
                  <label style={{ display: "flex", gap: 10, alignItems: "flex-start", padding: "10px 12px", borderRadius: 8, cursor: "pointer",
                                  background: editForm.isBulk ? "#eff6ff" : "#f8fafc", border: `1px solid ${editForm.isBulk ? "#bfdbfe" : "#e2e8f0"}` }}>
                    <input type="checkbox" checked={!!editForm.isBulk} onChange={(e) => ef("isBulk", e.target.checked)}
                      style={{ marginTop: 2, width: 16, height: 16, cursor: "pointer" }} />
                    <span style={{ fontSize: 12.5, color: C.text }}>
                      <b>Bulk item</b> — bought and stocked in kg, sold as pack sizes
                      <span style={{ display: "block", color: C.textSub, marginTop: 2 }}>
                        Its prices are per kg and every pack size follows them. A bulk item is not sold
                        at the till — add its pack sizes after saving.
                      </span>
                    </span>
                  </label>
                )}

                {/^Rice\b/i.test(editForm.category || "") && asNum(editForm.packSize) > 0 && (
                  <div style={{ padding: "10px 12px", background: "#f1f5f9", borderRadius: 8, fontSize: 12 }}>
                    <div style={{ fontWeight: 700, color: C.textSub, marginBottom: 6 }}>Pricing helper (Rice)</div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                      <Field label="Delivery (₹/bag)">
                        <input className="g-inp" value={pricingHelper.delivery} inputMode="decimal"
                          onChange={(e) => { const h = { ...pricingHelper, delivery: e.target.value }; setPricingHelper(h); setEditForm((p) => applyBagPricing(p, h)); }} />
                      </Field>
                      <Field label="Per-kg markup (₹)">
                        <input className="g-inp" value={pricingHelper.kgMarkup} inputMode="decimal"
                          onChange={(e) => { const h = { ...pricingHelper, kgMarkup: e.target.value }; setPricingHelper(h); setEditForm((p) => applyBagPricing(p, h)); }} />
                      </Field>
                      <Field label="Per-bag markup (₹)">
                        <input className="g-inp" value={pricingHelper.bagMarkup} inputMode="decimal"
                          onChange={(e) => { const h = { ...pricingHelper, bagMarkup: e.target.value }; setPricingHelper(h); setEditForm((p) => applyBagPricing(p, h)); }} />
                      </Field>
                    </div>
                    <div style={{ marginTop: 6, color: C.textSub, fontSize: 11 }}>
                      sale/kg = ⌈(purchase + delivery) / pack + kg-markup⌉ · bag = ⌈purchase + delivery + bag-markup⌉
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Stock summary */}
          <div className="g-card" style={{ marginBottom: 20 }}>
            <div className="g-card-head"><div className="g-card-title">Stock Summary</div></div>
            <div style={{ padding: 18 }}>
              <div className="g-grid-2" style={{ gap: 12 }}>
                {[
                  { l: "Current Stock", v: totalStock,              c: totalStock > 0 ? C.green : C.red,   bold: true },
                  { l: "Stock Value",   v: fmtINR(stockValue),      c: C.brand,   bold: true },
                  { l: "Total Bought",  v: totalPurchased,           c: C.text,    bold: false },
                  { l: "Total Sold",    v: totalSold,                c: C.text,    bold: false },
                  { l: "Batches",       v: batches.length,           c: C.text,    bold: false },
                  { l: "Sales Bills",   v: sales_history.length,     c: C.text,    bold: false },
                ].map(({ l, v, c, bold }) => (
                  <div key={l} style={{ background: "#f8fafc", borderRadius: 8, padding: "10px 12px", border: "1.5px solid #e5e7eb" }}>
                    <div style={{ fontSize: 11, color: C.textSub, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 4 }}>{l}</div>
                    <div style={{ fontSize: 17, fontWeight: bold ? 900 : 700, color: c }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* RIGHT — pack sizes (bulk items), batches, purchase history, sales history */}
        <div>

          {isBulkItem && (
            <PackSizes bulk={item} packs={bulk?.packs || []} stockKg={asNum(bulk?.stock_kg)}
              itemMaster={itemMaster} onChanged={loadDetail} />
          )}

          {/* Batches */}
          <SectionCard icon={<FiPackage size={15} />} title={`Inventory Batches (${batches.length})${isBulkItem ? " — stock in kg" : ""}`}
            actions={!isPack && !addingBatch && (
              <button className="g-btn primary sm" onClick={startAddBatch}
                title="Add stock that did not come in on a purchase bill">
                <FiPlus size={13} /> Add Batch
              </button>
            )}>

            {/* Add a batch by hand. Batch number and expiry are optional — loose
                goods and over-the-counter buys often have neither. */}
            {addingBatch && newBatch && (
              <div style={{ padding: "14px 18px", borderBottom: `1.5px solid ${C.border}`, background: "#f0f9ff" }}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "flex-end" }}>
                  <Field label="Batch No (optional)">
                    <input className="g-inp sm" style={{ width: 140 }} autoFocus
                      value={newBatch.batch_no} placeholder="—"
                      onChange={(e) => setNewBatch((n) => ({ ...n, batch_no: e.target.value }))} />
                  </Field>
                  <Field label="Expiry (optional)">
                    <div style={{ width: 140 }}>
                      <DateInput className="g-inp sm" value={newBatch.exp_date}
                        onChange={(e) => setNewBatch((n) => ({ ...n, exp_date: e.target.value }))} />
                    </div>
                  </Field>
                  <Field label={isBulkItem ? "Stock (kg)" : "Stock"}>
                    <input className="g-inp sm" type="number" min="0" step="any" style={{ width: 90, textAlign: "right" }}
                      value={newBatch.qty} placeholder="0"
                      onChange={(e) => setNewBatch((n) => ({ ...n, qty: e.target.value }))} />
                  </Field>
                  <Field label={isBulkItem ? "PTR / kg" : "PTR"}>
                    <input className="g-inp sm" type="number" min="0" step="any" style={{ width: 90, textAlign: "right" }}
                      value={newBatch.purchase_price}
                      onChange={(e) => setNewBatch((n) => ({ ...n, purchase_price: e.target.value }))} />
                  </Field>
                  <Field label="MRP">
                    <input className="g-inp sm" type="number" min="0" step="any" style={{ width: 90, textAlign: "right" }}
                      value={newBatch.mrp}
                      onChange={(e) => setNewBatch((n) => ({ ...n, mrp: e.target.value }))} />
                  </Field>
                  <Field label="Sale ₹">
                    <input className="g-inp sm" type="number" min="0" step="any" style={{ width: 90, textAlign: "right" }}
                      value={newBatch.sale_price}
                      onChange={(e) => setNewBatch((n) => ({ ...n, sale_price: e.target.value }))} />
                  </Field>
                  <Field label="Tax %">
                    <input className="g-inp sm" type="number" min="0" step="any" style={{ width: 70, textAlign: "right" }}
                      value={newBatch.tax_pct}
                      onChange={(e) => setNewBatch((n) => ({ ...n, tax_pct: e.target.value }))} />
                  </Field>
                  <Field label="Type">
                    <select className="g-inp sm" style={{ width: 100 }} value={newBatch.gst_flag}
                      onChange={(e) => setNewBatch((n) => ({ ...n, gst_flag: Number(e.target.value) }))}>
                      <option value={1}>GST</option>
                      <option value={0}>NON-GST</option>
                    </select>
                  </Field>
                  <div style={{ display: "flex", gap: 8 }}>
                    <button className="g-btn primary sm" disabled={batchSaving} onClick={saveNewBatch}>
                      {batchSaving ? "Saving…" : "Add Stock"}
                    </button>
                    <button className="g-btn ghost sm" disabled={batchSaving} onClick={cancelAddBatch}>Cancel</button>
                  </div>
                </div>
                <div style={{ fontSize: 11, color: C.textSub, marginTop: 8 }}>
                  Prices are prefilled from the item. If a batch with this same number and expiry already exists, the quantity is added to it.
                </div>
              </div>
            )}

            {batches.length === 0 && addingBatch ? null : batches.length === 0 ? (
              <div style={{ padding: "20px 18px", color: C.textSub, fontSize: 13 }}>
                {isPack
                  ? <>This pack holds no stock of its own — it is cut from{" "}
                      <Link to={`/inventory/${item.bulk_item_id}`} style={{ color: C.brand, fontWeight: 700 }}>{bulk?.cut_from?.name || "its bulk item"}</Link>.
                      Buy that item, in kg, to restock.</>
                  : "No inventory batches. Enter a purchase bill, or use Add Batch for stock that never came in on one."}
              </div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="g-table">
                  <thead>
                    <tr>
                      <th>Batch No</th>
                      <th>Expiry</th>
                      <th style={{ textAlign: "right" }}>Stock</th>
                      <th style={{ textAlign: "right" }}>PTR</th>
                      <th style={{ textAlign: "right" }}>MRP</th>
                      <th style={{ textAlign: "right" }}>Sale ₹</th>
                      <th>Type</th>
                      <th>Purchase Bill</th>
                      <th>Distributor</th>
                      {isAdmin && <th>Last Updated</th>}
                      <th style={{ width: 72 }}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {batches.map((b, i) => {
                      const isExp    = b.exp_date && b.exp_date < today;
                      const isExpNear = b.exp_date && b.exp_date >= today && b.exp_date <= in90;
                      const qty      = asNum(b.current_qty);
                      const isEditing = editBatchId === Number(b.id);
                      const canEdit  = !b.purchase_bill_id;
                      return (
                        <tr key={i} style={{ background: isEditing ? "#eff6ff" : isExp ? "#fff5f5" : isExpNear ? "#fffbeb" : undefined }}>
                          <td style={{ fontWeight: 600 }}>
                            {isEditing
                              ? <input className="g-inp sm" value={editBatchNo} onChange={(e) => setEditBatchNo(e.target.value)}
                                  placeholder="Batch no" style={{ width: 130 }} autoFocus
                                  disabled={!canEdit}
                                  title={canEdit ? "" : "This batch number comes from purchase bill " + (b.purchase_bill_no || "") + " — edit the bill to change it"} />
                              : (b.batch_no || "—")}
                          </td>
                          <td style={{ color: isExp ? C.red : isExpNear ? C.yellow : C.text, fontWeight: isExp || isExpNear ? 700 : 400, fontSize: 13 }}>
                            {isEditing
                              ? <div style={{ width: 130 }}><DateInput className="g-inp sm" value={editBatchExp} onChange={(e) => setEditBatchExp(e.target.value)} /></div>
                              : <>
                                  {b.exp_date ? fmtDate(b.exp_date) : "—"}
                                  {isExp    && <div style={{ fontSize: 10, color: C.red,    fontWeight: 700 }}>EXPIRED</div>}
                                  {isExpNear && !isExp && <div style={{ fontSize: 10, color: C.yellow, fontWeight: 700 }}>EXPIRING</div>}
                                </>}
                          </td>
                          <td style={{ textAlign: "right", fontWeight: 800, color: qty <= 0 ? C.red : qty < 10 ? C.orange : C.green }}>
                            {isEditing
                              ? <input className="g-inp sm" type="number" min="0" step="any" value={editBatchQty}
                                  onChange={(e) => setEditBatchQty(e.target.value)}
                                  style={{ width: 80, textAlign: "right" }} />
                              : qty}
                          </td>
                          <td style={{ textAlign: "right" }}>₹{fmt2(b.purchase_price)}</td>
                          <td style={{ textAlign: "right" }}>₹{fmt2(b.mrp)}</td>
                          <td style={{ textAlign: "right" }}>₹{fmt2(b.sale_price)}</td>
                          <td>
                            <span style={{ padding: "2px 8px", borderRadius: 5, fontSize: 11, fontWeight: 700,
                              background: b.gst_flag == 1 ? C.brandLighter : "#f3f4f6",
                              color: b.gst_flag == 1 ? C.brand : "#374151" }}>
                              {b.gst_flag == 1 ? "GST" : "NON-GST"}
                            </span>
                          </td>
                          <td style={{ fontSize: 12 }}>
                            {b.purchase_bill_no
                              ? <span style={{ color: C.brand, cursor: "pointer", textDecoration: "underline" }} onClick={() => navigate(`/addpurchase?purchaseId=${b.purchase_bill_id}`)}>{b.purchase_bill_no}</span>
                              : "—"}
                            {b.purchase_bill_date && <div style={{ fontSize: 11, color: C.textSub }}>{fmtDate(b.purchase_bill_date)}</div>}
                          </td>
                          <td style={{ fontSize: 12, color: C.textSub }}>
                            {b.distributor_id
                              ? <Link to={`/distributors/${b.distributor_id}`} style={{ color: C.brand, textDecoration: "none", fontWeight: 600 }}>{b.distributor_name}</Link>
                              : (b.distributor_name || "—")}
                          </td>
                          {isAdmin && (
                            <td style={{ fontSize: 12, color: C.textSub }}>
                              {b.updated_by_name
                                ? <>{b.updated_by_name}{b.updated_at && <div style={{ fontSize: 11, color: C.textLight }}>{fmtDate(b.updated_at)}</div>}</>
                                : "—"}
                            </td>
                          )}
                          <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                            {isEditing ? (
                              <>
                                <button title="Save" disabled={batchSaving} onClick={saveEditBatch}
                                  style={{ background: "none", border: "none", cursor: batchSaving ? "wait" : "pointer", color: C.green, padding: 4, borderRadius: 4, display: "inline-flex" }}>
                                  <FiCheck size={14} />
                                </button>
                                <button title="Cancel" disabled={batchSaving} onClick={cancelEditBatch}
                                  style={{ background: "none", border: "none", cursor: batchSaving ? "wait" : "pointer", color: C.textSub, padding: 4, borderRadius: 4, display: "inline-flex" }}>
                                  <FiX size={14} />
                                </button>
                              </>
                            ) : (
                              <>
                                <button title={canEdit
                                    ? "Edit batch number, expiry and stock"
                                    : "Edit expiry and stock (batch number is set by the purchase bill)"}
                                  onClick={() => startEditBatch(b)}
                                  style={{ background: "none", border: "none", cursor: "pointer", color: C.brand, padding: 4, borderRadius: 4, display: "inline-flex" }}>
                                  <FiEdit2 size={14} />
                                </button>
                                <button title="Delete this batch"
                                  onClick={() => deleteBatch(b.id, `${b.batch_no || "no batch"} · ${b.exp_date ? fmtDate(b.exp_date) : "no exp"}`)}
                                  style={{ background: "none", border: "none", cursor: "pointer", color: C.red, padding: 4, borderRadius: 4, display: "inline-flex" }}>
                                  <FiTrash2 size={14} />
                                </button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* Purchase History */}
          <SectionCard icon={<FiTruck size={15} />} title={`Purchase History (${purchase_history.length} bills)`} color={C.orange}>
            {purchase_history.length === 0 ? (
              <div style={{ padding: "20px 18px", color: C.textSub, fontSize: 13 }}>No purchase history found.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="g-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Bill No</th>
                      <th>Distributor</th>
                      <th>Batch</th>
                      <th>Expiry</th>
                      <th style={{ textAlign: "right" }}>Qty</th>
                      <th style={{ textAlign: "right" }}>PTR</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th>Type</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchase_history.map((r, i) => (
                      <tr key={i}>
                        <td style={{ fontSize: 12 }}>{fmtDate(r.bill_date)}</td>
                        <td>
                          <span style={{ color: C.brand, cursor: "pointer", fontWeight: 600 }} onClick={() => navigate(`/addpurchase?purchaseId=${r.bill_id}`)}>
                            {r.bill_no}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, color: C.textSub }}>
                          {r.distributor_id
                            ? <Link to={`/distributors/${r.distributor_id}`} style={{ color: C.brand, textDecoration: "none", fontWeight: 600 }}>{r.distributor_name}</Link>
                            : (r.distributor_name || "—")}
                        </td>
                        <td style={{ fontSize: 12 }}>{r.batch_no || "—"}</td>
                        <td style={{ fontSize: 12, color: r.exp_date && r.exp_date < today ? C.red : C.text }}>{r.exp_date ? fmtDate(r.exp_date) : "—"}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>{r.qty}</td>
                        <td style={{ textAlign: "right" }}>₹{fmt2(r.purchase_price)}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>₹{fmt2(r.amount)}</td>
                        <td>
                          <span style={{ padding: "2px 7px", borderRadius: 5, fontSize: 11, fontWeight: 700,
                            background: r.gst_flag == 1 ? C.brandLighter : "#f3f4f6",
                            color: r.gst_flag == 1 ? C.brand : "#374151" }}>
                            {r.gst_flag == 1 ? "GST" : "NON-GST"}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>

          {/* Sales History */}
          <SectionCard icon={<FiShoppingCart size={15} />} title={`Sales History (${sales_history.length} bills)`} color={C.green}>
            {sales_history.length === 0 ? (
              <div style={{ padding: "20px 18px", color: C.textSub, fontSize: 13 }}>No sales history found.</div>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <table className="g-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Invoice No</th>
                      <th>Customer</th>
                      <th>Batch</th>
                      <th style={{ textAlign: "right" }}>Qty</th>
                      <th style={{ textAlign: "right" }}>Sale ₹</th>
                      <th style={{ textAlign: "right" }}>Amount</th>
                      <th>GST</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sales_history.map((r, i) => (
                      <tr key={i}>
                        <td style={{ fontSize: 12 }}>{fmtDate(r.invoice_date)}</td>
                        <td>
                          <Link to={`/addsales?id=${r.invoice_id || r.id}`} style={{ color: C.green, fontWeight: 600, textDecoration: "none" }}>
                            {r.invoice_no}
                          </Link>
                        </td>
                        <td style={{ fontSize: 12, color: C.textSub }}>{r.customer_name || "Cash"}</td>
                        <td style={{ fontSize: 12 }}>{r.batch_no || "—"}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>{r.qty}</td>
                        <td style={{ textAlign: "right" }}>₹{fmt2(r.price)}</td>
                        <td style={{ textAlign: "right", fontWeight: 700 }}>₹{fmt2(r.amount)}</td>
                        <td>
                          {r.gst_flag != null ? (
                            <span style={{ padding: "2px 7px", borderRadius: 5, fontSize: 11, fontWeight: 700,
                              background: r.gst_flag == 1 ? C.brandLighter : "#f3f4f6",
                              color: r.gst_flag == 1 ? C.brand : "#374151" }}>
                              {r.gst_flag == 1 ? "GST" : "NON-GST"}
                            </span>
                          ) : <span style={{ color: C.textLight, fontSize: 12 }}>—</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
