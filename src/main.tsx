import { createRoot } from "react-dom/client";
import { App } from "./App";
import { IS_MAC } from "./components/platform";
import "./styles.css";

if (!IS_MAC) document.documentElement.classList.add("flat-cards");

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Could not find the application root element.");
}

createRoot(rootElement).render(<App />);
