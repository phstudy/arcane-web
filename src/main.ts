import { App } from "./app";
import { connectScreen } from "./screens/connect";
import "./style.css";

const root = document.getElementById("app");
if (root) {
  const app = new App(root);
  app.show(connectScreen(app));
  addEventListener("pagehide", (ev) => {
    if (!ev.persisted) app.dispose(); // a page kept in the back/forward cache comes back as it was
  });
}
