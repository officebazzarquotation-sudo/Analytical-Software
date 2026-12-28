import { lazy } from "react"
import { Link, Navigate, Route, Routes } from "react-router-dom"
import { Shell } from "@/components/layout/shell"
import { Empty } from "@/components/common"
import { Dashboard } from "@/pages/dashboard/dashboard"
import { useDemo } from "./demo-provider"

const SalesReport = lazy(() => import("@/pages/sales/sales-report").then(module => ({ default: module.SalesReport })))
const Customers = lazy(() => import("@/pages/customers/customers").then(module => ({ default: module.Customers })))
const Products = lazy(() => import("@/pages/products/product-analysis").then(module => ({ default: module.ProductAnalysis })))
const ProductDetail = lazy(() => import("@/pages/products/product-detail").then(module => ({ default: module.ProductDetail })))
const StaffProductRates = lazy(() => import("@/pages/products/staff-product-rates").then(module => ({ default: module.StaffProductRatesPage })))
const CustomerDetail = lazy(() => import("@/pages/customers/customer-detail").then(module => ({ default: module.CustomerDetail })))
const FollowUpDashboard = lazy(() => import("@/pages/follow-ups/follow-up-dashboard").then(module => ({ default: module.FollowUpDashboard })))
const FollowUpReport = lazy(() => import("@/pages/follow-ups/follow-up-report").then(module => ({ default: module.FollowUpReport })))
const ImportData = lazy(() => import("@/pages/imports/import-data").then(module => ({ default: module.ImportData })))
const SettingsPage = lazy(() => import("@/pages/settings/settings").then(module => ({ default: module.SettingsPage })))

function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { authUser } = useDemo()
  if (authUser?.role === "staff") {
    return <>
      <Empty title="Access restricted" detail="Staff accounts have access to Follow-up Dashboard and Follow-up Management only." />
      <Link className="text-link" to="/follow-ups">Open Follow-up Management</Link>
    </>
  }
  return <>{children}</>
}

export function App() {
  const { authUser } = useDemo()
  const isStaff = authUser?.role === "staff"
  return <Routes>
    <Route element={<Shell />}>
      <Route index element={isStaff ? <Navigate to="/follow-ups" replace /> : <Dashboard />} />
      <Route path="sales" element={<OwnerOnly><SalesReport /></OwnerOnly>} />
      <Route path="products" element={<OwnerOnly><Products /></OwnerOnly>} />
      <Route path="products/:id" element={<OwnerOnly><ProductDetail /></OwnerOnly>} />
      <Route path="customers" element={<OwnerOnly><Customers /></OwnerOnly>} />
      <Route path="customers/:id" element={<OwnerOnly><CustomerDetail /></OwnerOnly>} />
      <Route path="follow-up-dashboard" element={<FollowUpDashboard />} />
      <Route path="follow-ups" element={<FollowUpReport />} />
      <Route path="product-rates" element={<StaffProductRates />} />
      <Route path="import" element={<OwnerOnly><ImportData /></OwnerOnly>} />
      <Route path="settings" element={<OwnerOnly><SettingsPage /></OwnerOnly>} />
      <Route path="*" element={<>
        <Empty title="Page not found" detail="This address does not match an available module." />
        <Link className="text-link" to={isStaff ? "/follow-ups" : "/"}>Return to {isStaff ? "follow-ups" : "dashboard"}</Link>
      </>} />
    </Route>
  </Routes>
}
