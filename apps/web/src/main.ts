import { coreVersion } from "@evo/core";
import { createWebPlatform } from "@evo/platform";

const app = document.querySelector<HTMLElement>("#app");
if (app === null) {
  throw new Error("The application root element is missing");
}

createWebPlatform();
app.innerHTML = `<h1>EVO Simulator</h1><p>Architecture scaffold · core ${coreVersion}</p>`;
