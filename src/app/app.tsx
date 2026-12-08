import { lazy } from "react"
import { Link, Route, Routes } from "react-router-dom"
import { Shell } from "@/components/layout/shell"
import { Empty } from "@/components/common"
import { Dashboard } from "@/pages/dashboard/dashboard"

const SalesReport = lazy(() => import("@/pages/sales/sales-report").then(module => ({ default: module.SalesReport })))
const Customers = lazy(() => import("@/pages/customers/customers").then(module => ({ default: module.Customers })))
const Products = lazy(() => import("@/pages/products/product-analysis").then(module => ({ default: module.ProductAnalysis })))
const ProductDetail = lazy(() => import("@/pages/products/product-detail").then(module => ({ default: module.ProductDetail })))
const CustomerDetail = lazy(() => import("@/pages/customers/customer-detail").then(module => ({ default: module.CustomerDetail })))
const FollowUpReport = lazy(() => import("@/pages/follow-ups/follow-up-report").then(module => ({ default: module.FollowUpReport })))
const ImportData = lazy(() => import("@/pages/imports/import-data").then(module => ({ default: module.ImportData })))
const SettingsPage = lazy(() => import("@/pages/settings/settings").then(module => ({ default: module.SettingsPage })))

export function App() {
  return <Routes>
    <Route element={<Shell />}>
      <Route index element={<Dashboard />} />
      <Route path="sales" element={<SalesReport />} />
      <Route path="products" element={<Products />} />
      <Route path="products/:id" element={<ProductDetail />} />
      <Route path="customers" element={<Customers />} />
      <Route path="customers/:id" element={<CustomerDetail />} />
      <Route path="follow-ups" element={<FollowUpReport />} />
      <Route path="import" element={<ImportData />} />
      <Route path="settings" element={<SettingsPage />} />
      <Route path="*" element={<><Empty title="Page not found" detail="This address does not match a demo module." /><Link className="text-link" to="/">Return to dashboard</Link></>} />
    </Route>
  </Routes>
}
