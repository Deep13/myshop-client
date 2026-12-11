import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.jsx";
import AddSales from "./pages/AddSales.jsx";
import Sales from "./pages/Sales.jsx";
import Login from "./pages/Login.jsx";
import AddPurchase from "./pages/AddPurchase.jsx";
import Purchase from "./pages/Purchase.jsx";
import Inventory from "./pages/Inventory.jsx";
import ItemDetail from "./pages/ItemDetail.jsx";
import WriteOffExpired from "./pages/WriteOffExpired.jsx";
import Customers from "./pages/Customers.jsx";
import CustomerDetail from "./pages/CustomerDetail.jsx";
import Distributors from "./pages/Distributors.jsx";
import DistributorDetail from "./pages/DistributorDetail.jsx";
import Reports from "./pages/Reports.jsx";
import Settings from "./pages/Settings.jsx";
import AdminUsers from "./pages/AdminUsers.jsx";
import LoginLog from "./pages/LoginLog.jsx";
import Loyalty from "./pages/Loyalty.jsx";
import Attendance from "./pages/Attendance.jsx";
import MobileSale from "./pages/MobileSale.jsx";
import MobileInventory from "./pages/MobileInventory.jsx";
import MobileDashboard from "./pages/MobileDashboard.jsx";
import { BrowserRouter, Routes, Route, Navigate, useParams } from "react-router-dom";
import Layout from "./Layout";
import ProtectedRoute from "./ProtectedRoute.jsx";
import { expireIfStale, startSessionWatch } from "./session.js";

// Logins lapse at midnight. Check once before the first render, then keep
// watching so a till left open overnight drops out on its own.
expireIfStale();
startSessionWatch();

/* Item pages live at /inventory/:itemId. A packet's "Cut from" link briefly
   pointed at /items/:itemId, so keep that address working for anything saved. */
function ItemsRedirect() {
  const { itemId } = useParams();
  return <Navigate to={`/inventory/${itemId}`} replace />;
}

/* Detect mobile device */
const isMobile = () => {
  if (typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /Android|iPhone|iPad|iPod|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua)
    || window.innerWidth <= 768;
};

/* Redirect desktop away from /m/*, redirect mobile away from desktop routes */
function MobileGuard({ children }) {
  expireIfStale();
  const isLoggedIn = localStorage.getItem("auth");
  if (!isLoggedIn) return <Navigate to="/login" replace />;
  return children;
}

function AdminMobileGuard({ children }) {
  expireIfStale();
  const isLoggedIn = localStorage.getItem("auth");
  if (!isLoggedIn) return <Navigate to="/login" replace />;
  const user = JSON.parse(localStorage.getItem("user") || "null");
  if (user?.role !== "admin") return <Navigate to="/m/sale" replace />;
  return children;
}

function DesktopRedirect({ children }) {
  if (isMobile() && localStorage.getItem("auth")) {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    // Admins on mobile keep access to every desktop page
    if (user?.role === "admin") return children;
    return <Navigate to="/m/sale" replace />;
  }
  return children;
}

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <Routes>
      <Route path="/login" element={<Login />} />

      {/* Mobile route — no header, no layout */}
      <Route path="/m/sale" element={<MobileGuard><MobileSale /></MobileGuard>} />
      <Route path="/m/inventory" element={<MobileGuard><MobileInventory /></MobileGuard>} />
      <Route path="/m/item/:itemId" element={<MobileGuard><ItemDetail /></MobileGuard>} />
      <Route path="/m/dashboard" element={<AdminMobileGuard><MobileDashboard /></AdminMobileGuard>} />

      {/* Desktop routes — redirect mobile users to /m/sale */}
      <Route element={<ProtectedRoute><DesktopRedirect><Layout /></DesktopRedirect></ProtectedRoute>}>
        <Route path="/"                    element={<App />} />
        <Route path="/sales"               element={<Sales />} />
        <Route path="/addsales"            element={<AddSales />} />
        <Route path="/purchase"            element={<Purchase />} />
        <Route path="/addpurchase"         element={<AddPurchase />} />
        <Route path="/inventory"             element={<Inventory />} />
        <Route path="/inventory/writeoff"    element={<WriteOffExpired />} />
        <Route path="/inventory/:itemId"     element={<ItemDetail />} />
        <Route path="/items/:itemId"         element={<ItemsRedirect />} />
        <Route path="/customers"           element={<Customers />} />
        <Route path="/customers/:name"     element={<CustomerDetail />} />
        <Route path="/distributors"        element={<Distributors />} />
        <Route path="/distributors/:id"    element={<DistributorDetail />} />
        <Route path="/reports"             element={<Reports />} />
        <Route path="/settings"            element={<Settings />} />
        <Route path="/loyalty"             element={<Loyalty />} />
        <Route path="/attendance"          element={<Attendance />} />
        <Route path="/admin/users"         element={<AdminUsers />} />
        <Route path="/admin/login-log"     element={<LoginLog />} />
      </Route>
    </Routes>
  </BrowserRouter>
);
