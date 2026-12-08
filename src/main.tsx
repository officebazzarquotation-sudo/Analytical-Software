import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import "@fontsource-variable/inter"
import "@/styles.css"
import { DemoProvider } from "@/app/demo-provider"
import { App } from "@/app/app"

createRoot(document.getElementById("root")!).render(
  <StrictMode><BrowserRouter><DemoProvider><App /></DemoProvider></BrowserRouter></StrictMode>,
)
